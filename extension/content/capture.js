// Capture layer: get clean page pixels for the current manga canvas and OCR them.
// Tries reading the canvas directly (sharp, full-res); falls back to a tab
// screenshot crop if the canvas is CORS-tainted. All backend/network and the
// screenshot itself happen in the background worker.

window.Furiganify = window.Furiganify || {};

(function () {
  function sendMessage(msg) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(msg, (resp) => {
        const err = chrome.runtime.lastError;
        if (err) return reject(new Error(err.message));
        resolve(resp);
      });
    });
  }

  // Pick the <canvas> with the largest area actually visible in the viewport.
  // GigaViewer preloads adjacent pages on off-screen canvases; intersecting with
  // the viewport ignores those and tracks the page you're actually reading.
  function findCanvas() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    let best = null;
    let bestVisible = 0;
    for (const c of document.querySelectorAll("canvas")) {
      const r = c.getBoundingClientRect();
      if (r.width <= 50 || r.height <= 50) continue;
      const ix = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const iy = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const visible = ix * iy;
      if (visible > bestVisible) {
        best = c;
        bestVisible = visible;
      }
    }
    return best;
  }

  // All canvases meaningfully visible in the viewport — handles a two-page
  // spread (each page is its own canvas) by returning both, not just the best.
  function findCanvases() {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const items = [];
    for (const c of document.querySelectorAll("canvas")) {
      const r = c.getBoundingClientRect();
      if (r.width <= 50 || r.height <= 50) continue;
      const ix = Math.max(0, Math.min(r.right, vw) - Math.max(r.left, 0));
      const iy = Math.max(0, Math.min(r.bottom, vh) - Math.max(r.top, 0));
      const visible = ix * iy;
      if (visible > 0) items.push({ canvas: c, rect: r, visible });
    }
    if (!items.length) return [];
    // Keep canvases at least ~30% as visible as the most-visible one; this drops
    // tiny/off-screen preloaded pages but keeps both halves of a spread.
    const maxVis = Math.max(...items.map((o) => o.visible));
    return items
      .filter((o) => o.visible >= maxVis * 0.3)
      .sort((a, b) => a.rect.left - b.rect.left);
  }

  async function ocrCurrentPage() {
    const items = findCanvases();
    if (!items.length) throw new Error("No manga canvas found on this page.");
    const dpr = window.devicePixelRatio || 1;

    // Fast path: read each canvas directly. If any is CORS-tainted, fall back to
    // a single screenshot cropped per canvas (consistent for the whole spread).
    let dataUrls = [];
    let tainted = false;
    for (const it of items) {
      try {
        dataUrls.push(it.canvas.toDataURL("image/png"));
      } catch (e) {
        tainted = true;
        break;
      }
    }

    let resp;
    if (!tainted) {
      resp = await sendMessage({ type: "OCR_MULTI", images: dataUrls });
    } else {
      const rects = items.map((it) => ({
        x: it.rect.x,
        y: it.rect.y,
        width: it.rect.width,
        height: it.rect.height,
      }));
      resp = await sendMessage({ type: "CAPTURE_MULTI", rects, dpr });
    }

    if (!resp || !resp.ok) {
      throw new Error(resp && resp.error ? resp.error : "OCR failed");
    }
    return items.map((it, i) => ({ result: resp.results[i], canvas: it.canvas }));
  }

  Furiganify.capture = { findCanvas, findCanvases, ocrCurrentPage };
})();
