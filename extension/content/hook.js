// Runs in the PAGE's JS world (world: "MAIN"). GigaViewer repaints the same
// canvas in place on a page turn, which leaves no DOM/layout signal for the
// content script to detect. So we wrap the 2D canvas draw calls and emit a
// throttled DOM event whenever a canvas is repainted; the content script listens
// for it to clear stale furigana and re-OCR the new page.

(function () {
  if (window.__furiganifyHooked) return;
  window.__furiganifyHooked = true;

  let last = 0;
  function ping() {
    const now = Date.now();
    if (now - last > 150) {
      last = now;
      try {
        window.dispatchEvent(new CustomEvent("furiganify-draw"));
      } catch (e) {
        /* ignore */
      }
    }
  }

  function patch(proto, names) {
    if (!proto) return;
    for (const name of names) {
      const orig = proto[name];
      if (typeof orig !== "function") continue;
      proto[name] = function () {
        const r = orig.apply(this, arguments);
        ping();
        return r;
      };
    }
  }

  // 2D canvas draws (in-place repaint of a page).
  patch(
    window.CanvasRenderingContext2D &&
      window.CanvasRenderingContext2D.prototype,
    ["drawImage", "putImageData"]
  );
  // Bitmap-renderer swaps — many readers pre-decode pages and just swap the
  // bitmap in on a page turn, which doesn't hit the 2D context at all.
  patch(
    window.ImageBitmapRenderingContext &&
      window.ImageBitmapRenderingContext.prototype,
    ["transferFromImageBitmap"]
  );
  // WebGL readers upload the page as a texture on a turn.
  patch(window.WebGLRenderingContext && window.WebGLRenderingContext.prototype, [
    "texImage2D",
  ]);
  patch(window.WebGL2RenderingContext && window.WebGL2RenderingContext.prototype, [
    "texImage2D",
  ]);
})();
