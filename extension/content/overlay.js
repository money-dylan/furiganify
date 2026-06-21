// Overlay: render one box per OCR block over each manga canvas, with furigana
// (ruby). Supports multiple canvases at once (two-page spread). The browser
// places furigana correctly via writing-mode: vertical-rl on vertical blocks.
//
// Modes:
//   furigana      - white box, full text + readings, over each bubble
//   furiganaonly  - just the readings, art stays visible
//   select        - transparent selectable text (copy / dictionary)
//   panel         - a side panel listing the text + readings; nothing over the manga

window.Furiganify = window.Furiganify || {};

(function () {
  const { segmentsToFragment } = Furiganify.renderFurigana;

  const MODES = ["furigana", "furiganaonly", "select", "panel"];
  let container = null; // full-viewport overlay root (in-place modes)
  let panel = null; // side panel (panel mode)
  let groups = []; // [{ canvas, result, root }]
  let lastPairs = []; // remember last results so we can (re)build the panel
  let modeIdx = 0; // index into MODES
  let rafPending = false;

  function ensureContainer() {
    if (container) return container;
    container = document.createElement("div");
    container.className = "furiganify-overlay furiganify-mode-furigana";
    document.body.appendChild(container);
    window.addEventListener("scroll", scheduleReflow, true);
    window.addEventListener("resize", scheduleReflow, true);
    // Hold Ctrl to enable hover-to-zoom on a text box (see overlay.css).
    const onCtrl = (e) => {
      if (container) container.classList.toggle("furiganify-ctrl", e.ctrlKey);
    };
    window.addEventListener("keydown", onCtrl, true);
    window.addEventListener("keyup", onCtrl, true);
    window.addEventListener("blur", () => {
      if (container) container.classList.remove("furiganify-ctrl");
    });
    return container;
  }

  function ensurePanel() {
    if (panel) return panel;
    panel = document.createElement("div");
    panel.className = "furiganify-panel";
    panel.style.display = "none";
    // Append to <html>, not <body>: in panel mode we scale <body> to shrink the
    // reader, and the panel must stay outside that scaled region (full size).
    document.documentElement.appendChild(panel);
    window.addEventListener("resize", updatePanelTransform, true);
    return panel;
  }

  // In panel mode, scale the page (<body>) down into the left region so the
  // manga is pushed aside and shares the screen with the panel instead of being
  // covered. In every other mode, remove the transform.
  function updatePanelTransform() {
    const b = document.body;
    if (!b) return;
    if (MODES[modeIdx] === "panel" && panel) {
      const pw = panel.getBoundingClientRect().width || 320;
      const vw = window.innerWidth;
      const s = Math.max(0.4, (vw - pw) / vw);
      b.style.transformOrigin = "top left";
      b.style.transform = `scale(${s})`;
    } else {
      b.style.transform = "";
      b.style.transformOrigin = "";
    }
  }

  function scheduleReflow() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      reflow();
    });
  }

  // Recompute every group's position from its live canvas rect.
  function reflow() {
    if (!container) return;
    for (const g of groups) {
      const rect = g.canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) {
        g.root.style.display = "none";
        continue;
      }
      g.root.style.display = "";
      g.root.style.left = `${rect.left}px`;
      g.root.style.top = `${rect.top}px`;
      g.root.style.width = `${rect.width}px`;
      g.root.style.height = `${rect.height}px`;

      const scale = rect.width / g.result.img_width; // CSS px per image px
      const boxes = g.root.querySelectorAll(".furiganify-box");
      g.result.blocks.forEach((blk, i) => {
        const el = boxes[i];
        if (!el) return;
        const [x, y, w, h] = blk.box;
        // OCR box is a *minimum*; let the box grow to fit text + furigana so the
        // white background always covers the whole kanji.
        el.style.left = `${x * scale}px`;
        el.style.top = `${y * scale}px`;
        el.style.width = "auto";
        el.style.height = "auto";
        el.style.minWidth = `${w * scale}px`;
        el.style.minHeight = `${h * scale}px`;
        // Fit the text to the detected box in BOTH directions so it matches the
        // on-page size and never overshoots:
        //   vertical text  -> columns across the width, characters down the height
        //   horizontal text-> rows down the height,     characters across the width
        // Take the smaller of the two estimates.
        const lines = blk.lines || [];
        const nLines = Math.max(1, lines.length);
        let maxLen = 1;
        for (const ln of lines) {
          const len = Array.from(ln).length;
          if (len > maxLen) maxLen = len;
        }
        const W = w * scale;
        const H = h * scale;
        const fs = blk.vertical
          ? Math.min(W / nLines, H / maxLen)
          : Math.min(H / nLines, W / maxLen);
        el.style.fontSize = `${Math.max(8, fs)}px`;
      });
    }
  }

  // Reading order: prioritize top-to-bottom, then right-to-left. If two blocks
  // are at clearly different heights, the higher one comes first; if they're in
  // the same horizontal row band, the rightmost one comes first.
  function readingOrder(a, b) {
    const aMidY = a.gy + a.gh / 2;
    const bMidY = b.gy + b.gh / 2;
    const tol = Math.min(a.gh, b.gh) * 0.6;
    if (Math.abs(aMidY - bMidY) > tol) return aMidY - bMidY; // topmost first
    return b.gx + b.gw / 2 - (a.gx + a.gw / 2); // same row -> rightmost first
  }

  // Build the side-panel list. Reading order is hierarchical: finish the whole
  // RIGHT page first, then the LEFT page; within each page, top-to-bottom and
  // right-to-left. So we order pages right-to-left, then sort each page's blocks
  // independently — we never interleave blocks from different pages.
  function buildPanel(pairs) {
    ensurePanel();
    panel.textContent = "";

    const head = document.createElement("div");
    head.className = "furiganify-panel-head";
    head.textContent = "Furiganify — reading (right to left)";
    panel.appendChild(head);

    // Pages ordered right-to-left (rightmost canvas first).
    const pages = pairs
      .filter((p) => p.result)
      .map((p) => {
        const rect = p.canvas.getBoundingClientRect();
        return { rect, result: p.result, centerX: rect.left + rect.width / 2 };
      })
      .sort((a, b) => b.centerX - a.centerX);

    let any = false;
    pages.forEach((pg) => {
      const scale = pg.rect.width / pg.result.img_width;
      // Page-local coordinates are enough since we sort within a page only.
      const items = pg.result.blocks.map((blk) => {
        const [x, y, w, h] = blk.box;
        return {
          gx: x * scale,
          gy: y * scale,
          gw: w * scale,
          gh: h * scale,
          segments: blk.segments,
        };
      });
      if (!items.length) return;
      items.sort(readingOrder);

      if (any) {
        const sep = document.createElement("div");
        sep.className = "furiganify-panel-sep";
        panel.appendChild(sep);
      }
      for (const it of items) {
        const item = document.createElement("div");
        item.className = "furiganify-panel-item";
        item.appendChild(segmentsToFragment(it.segments));
        panel.appendChild(item);
      }
      any = true;
    });

    if (!any) {
      const empty = document.createElement("div");
      empty.className = "furiganify-panel-item";
      empty.textContent = "No text detected.";
      panel.appendChild(empty);
    }
  }

  // Show/hide the in-place overlay vs the side panel based on the active mode.
  function applyMode() {
    const m = MODES[modeIdx];
    if (container) {
      for (const x of MODES) {
        container.classList.toggle(`furiganify-mode-${x}`, x === m);
      }
      container.style.display = m === "panel" ? "none" : "";
    }
    if (panel) {
      panel.style.display = m === "panel" ? "block" : "none";
    }
    updatePanelTransform(); // shrink/restore the reader to make room for the panel
  }

  // pairs: [{ result, canvas }, ...]
  function render(pairs) {
    ensureContainer();
    lastPairs = pairs;
    container.textContent = "";
    groups = [];

    let total = 0;
    for (const { result, canvas } of pairs) {
      if (!result) continue;
      const root = document.createElement("div");
      root.className = "furiganify-page";
      for (const blk of result.blocks) {
        const box = document.createElement("div");
        box.className =
          "furiganify-box" + (blk.vertical ? " furiganify-vertical" : "");
        box.appendChild(segmentsToFragment(blk.segments));
        root.appendChild(box);
      }
      container.appendChild(root);
      groups.push({ canvas, result, root });
      total += result.blocks.length;
    }
    buildPanel(pairs);
    applyMode();
    reflow();
    return total;
  }

  function clear() {
    if (container) container.textContent = "";
    if (panel) panel.textContent = "";
    groups = [];
    lastPairs = [];
  }

  function destroy() {
    if (document.body) {
      document.body.style.transform = "";
      document.body.style.transformOrigin = "";
    }
    if (container) {
      container.remove();
      container = null;
    }
    if (panel) {
      panel.remove();
      panel = null;
    }
    window.removeEventListener("scroll", scheduleReflow, true);
    window.removeEventListener("resize", scheduleReflow, true);
    groups = [];
    lastPairs = [];
  }

  function toggleMode() {
    modeIdx = (modeIdx + 1) % MODES.length;
    applyMode();
    return MODES[modeIdx];
  }

  Furiganify.overlay = { render, clear, destroy, toggleMode, reflow };
})();
