// Service worker: the only place that can call chrome.tabs.captureVisibleTab,
// and the place we route all backend network calls through (page CSP can block
// content-script fetches; the worker is not subject to the page's CSP).

const BACKEND = "http://localhost:8000";

// Crop a full-tab screenshot (data URL) to a rect, accounting for devicePixelRatio.
async function cropDataUrl(dataUrl, rect, dpr) {
  const resp = await fetch(dataUrl);
  const blob = await resp.blob();
  const bitmap = await createImageBitmap(blob);

  const sx = Math.round(rect.x * dpr);
  const sy = Math.round(rect.y * dpr);
  const sw = Math.round(rect.width * dpr);
  const sh = Math.round(rect.height * dpr);

  const canvas = new OffscreenCanvas(sw, sh);
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
  const outBlob = await canvas.convertToBlob({ type: "image/png" });
  return await blobToDataUrl(outBlob);
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

async function ocrImage(dataUrl) {
  const r = await fetch(`${BACKEND}/ocr_json`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ image_b64: dataUrl }),
  });
  if (!r.ok) {
    const text = await r.text().catch(() => "");
    throw new Error(`backend ${r.status}: ${text}`);
  }
  return await r.json();
}

// Clicking the toolbar icon toggles Furiganify on/off for the active tab.
chrome.action.onClicked.addListener((tab) => {
  if (tab.id == null) return;
  chrome.tabs.sendMessage(tab.id, { type: "ACTIVATE" }, () => {
    void chrome.runtime.lastError; // ignore tabs with no content script
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "FREQ_LIST") {
        const r = await fetch(`${BACKEND}/freq`);
        sendResponse({ ok: true, result: await r.json() });
        return;
      }
      if (msg.type === "FREQ_SET") {
        const r = await fetch(`${BACKEND}/freq`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: msg.name }),
        });
        sendResponse({ ok: true, result: await r.json() });
        return;
      }
      if (msg.type === "OCR_MULTI") {
        // Content already has clean pixels for each canvas (toDataURL succeeded).
        const results = [];
        for (const dataUrl of msg.images) {
          results.push(await ocrImage(dataUrl));
        }
        sendResponse({ ok: true, results });
        return;
      }
      if (msg.type === "CAPTURE_MULTI") {
        // One screenshot of the visible tab, cropped+OCR'd per canvas rect.
        const shot = await chrome.tabs.captureVisibleTab(sender.tab.windowId, {
          format: "png",
        });
        const results = [];
        for (const rect of msg.rects) {
          const cropped = await cropDataUrl(shot, rect, msg.dpr);
          results.push(await ocrImage(cropped));
        }
        sendResponse({ ok: true, results });
        return;
      }
      sendResponse({ ok: false, error: "unknown message type" });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
    }
  })();
  return true; // keep the message channel open for the async response
});
