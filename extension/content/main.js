// Orchestrator: floating controls, trigger OCR for the visible page(s), render
// the overlay, and auto-follow page turns (without rerunning on stray clicks).

(function () {
  const { capture, overlay } = Furiganify;

  let busy = false;
  let autoOn = true;
  let armed = false; // becomes true after the first successful scan
  let autoTimer = null;
  let lastSig = null;
  let scanBtn, toggleBtn;

  function toast(msg, ms = 3000) {
    let el = document.querySelector(".furiganify-toast");
    if (!el) {
      el = document.createElement("div");
      el.className = "furiganify-toast";
      // On <html> so it isn't scaled when the panel shrinks <body>.
      document.documentElement.appendChild(el);
    }
    el.textContent = msg;
    clearTimeout(el._t);
    if (ms) el._t = setTimeout(() => el.remove(), ms);
    return el;
  }

  // A cheap fingerprint of what's on screen: how many page canvases and where
  // they sit. It changes when you turn the page (canvas swapped or strip moved),
  // which is how we auto-follow — without reacting to random clicks.
  function signature() {
    const items = capture.findCanvases();
    return (
      items.length +
      "#" +
      items
        .map((it) => {
          const r = it.canvas.getBoundingClientRect();
          return [
            Math.round(r.left),
            Math.round(r.top),
            Math.round(r.width),
            Math.round(r.height),
          ].join(",");
        })
        .join("|")
    );
  }

  // silent = auto-triggered (page turn): no progress/success toast, no button
  // spinner, so it doesn't feel like the app is "rerunning" on every click.
  // Same-page captures are cached by the backend, so a redundant scan is cheap.
  async function scan(silent = false) {
    if (busy) return;
    busy = true;
    // Always show a loading state on the button so you can see it's working,
    // even for silent auto-scans on a page turn.
    const original = scanBtn.textContent;
    scanBtn.disabled = true;
    scanBtn.textContent = "⏳ OCR…";
    scanBtn.classList.add("furiganify-loading");
    if (!silent) {
      toast("Running OCR…", 0);
    }
    try {
      const pairs = await capture.ocrCurrentPage();
      const n = overlay.render(pairs);
      lastSig = signature(); // don't mistake our own render for a page turn
      armed = true; // enable auto-follow now that the user has opted in
      if (!silent) {
        toast(n ? `Furigana added to ${n} text blocks.` : "No text detected.");
      }
    } catch (e) {
      const m = String(e && e.message ? e.message : e);
      if (m.includes("Failed to fetch") || m.includes("backend")) {
        toast("Can't reach OCR backend at localhost:8000. Is it running?", 6000);
      } else if (!silent) {
        toast("Furiganify: " + m, 6000);
      }
    } finally {
      busy = false;
      scanBtn.disabled = false;
      scanBtn.textContent = original;
      scanBtn.classList.remove("furiganify-loading");
    }
  }

  function onPageTurn() {
    overlay.clear(); // stale furigana from the previous page goes away immediately
    if (!autoOn || !armed) return;
    clearTimeout(autoTimer);
    // Debounced: rapid flips only OCR the page you settle on. Silent re-OCR.
    autoTimer = setTimeout(() => scan(true), 900);
  }

  function buildControls() {
    const fab = document.createElement("div");
    fab.className = "furiganify-fab";

    scanBtn = document.createElement("button");
    scanBtn.textContent = "ふ Furigana";
    scanBtn.title = "OCR this page and add furigana (Alt+F)";
    scanBtn.addEventListener("click", () => scan(false));

    toggleBtn = document.createElement("button");
    toggleBtn.textContent = "👁 Mode";
    toggleBtn.title = "Toggle visible furigana / transparent-selectable";
    const MODE_LABELS = {
      furigana: "Furigana box",
      furiganaonly: "Furigana only (art visible)",
      select: "Select / dictionary (transparent)",
      panel: "Side panel (doesn't cover manga)",
    };
    toggleBtn.addEventListener("click", () => {
      const mode = overlay.toggleMode();
      toast(MODE_LABELS[mode] || mode);
    });

    fab.appendChild(scanBtn);
    fab.appendChild(toggleBtn);
    // On <html> so the buttons stay full-size and clickable when the panel
    // shrinks <body>, and above the panel via z-index.
    document.documentElement.appendChild(fab);
  }

  // Alt+F triggers a manual scan; arrow keys / space are page-turn gestures.
  window.addEventListener("keydown", (e) => {
    if (e.altKey && (e.key === "f" || e.key === "F")) {
      e.preventDefault();
      scan(false);
      return;
    }
    if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", " "].includes(e.key)) {
      onPageTurn();
    }
  });


  // Primary page-turn signal: the page hook (hook.js, MAIN world) fires when a
  // manga canvas is repainted — reliable even when the canvas is redrawn in
  // place with no DOM/layout change. Debounced inside onPageTurn.
  window.addEventListener("furiganify-draw", () => {
    if (armed) onPageTurn();
  });

  // Backup: also watch the layout signature change. No click handler, so
  // clicking around the page never reruns OCR.
  let lastUrl = location.href;
  function watchPageTurns() {
    setInterval(() => {
      // URL change (many readers update the URL/hash per page).
      if (location.href !== lastUrl) {
        lastUrl = location.href;
        onPageTurn();
        return;
      }
      // Layout change (canvas swapped / strip moved).
      const sig = signature();
      if (lastSig === null) {
        lastSig = sig;
        return;
      }
      if (sig !== lastSig) {
        lastSig = sig;
        onPageTurn();
      }
    }, 500);

    Furiganify._setAuto = (v) => {
      autoOn = !!v;
    };
  }

  buildControls();
  watchPageTurns();
})();
