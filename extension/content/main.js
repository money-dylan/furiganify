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
  let fab = null; // control cluster, built lazily once a manga page is detected
  let settingsPanel = null;

  // Study-highlight settings, persisted in chrome.storage.local.
  const STORE_KEY = "furiganify_highlight";
  let settings = {
    enabled: false,
    min: 1,
    max: 2000,
    color: "#ffe14d",
    freqList: null, // chosen backend frequency source (filename or "wordfreq")
  };

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (r) => {
          void chrome.runtime.lastError;
          resolve(r);
        });
      } catch (e) {
        resolve(null);
      }
    });
  }

  function loadSettings(cb) {
    try {
      chrome.storage.local.get(STORE_KEY, (res) => {
        if (res && res[STORE_KEY]) {
          settings = Object.assign(settings, res[STORE_KEY]);
        }
        overlay.setHighlight(settings);
        if (cb) cb();
      });
    } catch (e) {
      overlay.setHighlight(settings);
      if (cb) cb();
    }
  }

  function saveSettings() {
    try {
      chrome.storage.local.set({ [STORE_KEY]: settings });
    } catch (e) {
      /* ignore */
    }
    overlay.setHighlight(settings);
  }

  function buildSettingsPanel() {
    const sp = document.createElement("div");
    sp.className = "furiganify-settings";
    sp.style.display = "none";

    const h = document.createElement("h4");
    h.textContent = "Study highlight";
    sp.appendChild(h);

    // Enable toggle
    const enLabel = document.createElement("label");
    const enCb = document.createElement("input");
    enCb.type = "checkbox";
    enCb.checked = settings.enabled;
    enLabel.appendChild(enCb);
    enLabel.appendChild(document.createTextNode("Highlight words to study"));
    sp.appendChild(enLabel);

    // Rank range
    const rangeLabel = document.createElement("label");
    rangeLabel.appendChild(document.createTextNode("Ranks "));
    const minIn = document.createElement("input");
    minIn.type = "number";
    minIn.min = "1";
    minIn.value = String(settings.min);
    const maxIn = document.createElement("input");
    maxIn.type = "number";
    maxIn.min = "1";
    maxIn.value = String(settings.max);
    rangeLabel.appendChild(minIn);
    rangeLabel.appendChild(document.createTextNode(" to "));
    rangeLabel.appendChild(maxIn);
    sp.appendChild(rangeLabel);

    // Color
    const colorLabel = document.createElement("label");
    colorLabel.appendChild(document.createTextNode("Color "));
    const colorIn = document.createElement("input");
    colorIn.type = "color";
    colorIn.value = settings.color;
    colorLabel.appendChild(colorIn);
    sp.appendChild(colorLabel);

    // Frequency list selector (sources come from the backend's freqdict folder).
    const freqLabel = document.createElement("label");
    freqLabel.appendChild(document.createTextNode("List "));
    const freqSel = document.createElement("select");
    freqLabel.appendChild(freqSel);
    sp.appendChild(freqLabel);

    async function populateFreq() {
      const resp = await send({ type: "FREQ_LIST" });
      if (!resp || !resp.ok) {
        freqSel.innerHTML = "";
        const opt = document.createElement("option");
        opt.textContent = "(backend offline)";
        freqSel.appendChild(opt);
        return;
      }
      const { available, active } = resp.result;
      freqSel.textContent = "";
      for (const name of available) {
        const opt = document.createElement("option");
        opt.value = name;
        opt.textContent = name;
        freqSel.appendChild(opt);
      }
      const want =
        settings.freqList && available.includes(settings.freqList)
          ? settings.freqList
          : active;
      freqSel.value = want;
      if (want !== active) await send({ type: "FREQ_SET", name: want });
    }
    freqSel.addEventListener("change", async () => {
      settings.freqList = freqSel.value;
      saveSettings();
      await send({ type: "FREQ_SET", name: freqSel.value });
      if (armed) scan(true); // re-OCR current page so words get the new ranks
    });
    sp._populateFreq = populateFreq;
    populateFreq();

    const hint = document.createElement("div");
    hint.className = "furiganify-hint";
    hint.textContent =
      "Rank 1 = most common word. Highlights words in the range so you know which to study. Raise the range as you improve. Drop frequency-list .zip files in backend/freqdict to add to the List.";
    sp.appendChild(hint);

    const apply = () => {
      settings.enabled = enCb.checked;
      settings.min = Math.max(1, parseInt(minIn.value, 10) || 1);
      settings.max = Math.max(settings.min, parseInt(maxIn.value, 10) || 1);
      settings.color = colorIn.value;
      saveSettings();
    };
    enCb.addEventListener("change", apply);
    minIn.addEventListener("change", apply);
    maxIn.addEventListener("change", apply);
    colorIn.addEventListener("input", apply);

    document.documentElement.appendChild(sp);
    return sp;
  }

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
    if (busy || !scanBtn) return;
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
    if (fab) return; // build once
    fab = document.createElement("div");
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

    const gearBtn = document.createElement("button");
    gearBtn.textContent = "⚙ Study";
    gearBtn.title = "Highlight words to study by frequency rank";
    settingsPanel = buildSettingsPanel();
    gearBtn.addEventListener("click", () => {
      const showing = settingsPanel.style.display !== "none";
      settingsPanel.style.display = showing ? "none" : "block";
      if (!showing && settingsPanel._populateFreq) settingsPanel._populateFreq();
    });

    fab.appendChild(scanBtn);
    fab.appendChild(toggleBtn);
    fab.appendChild(gearBtn);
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

  // The extension is dormant until you toggle it on for the tab (toolbar icon).
  let active = false;

  function maintainUI() {
    if (active) {
      buildControls();
      if (fab) fab.style.display = "flex";
    } else {
      if (fab) fab.style.display = "none";
      if (settingsPanel) settingsPanel.style.display = "none";
    }
  }

  function activate() {
    active = true;
    maintainUI();
    toast("Furiganify on — click ふ to add furigana", 2500);
  }

  function deactivate() {
    active = false;
    armed = false;
    overlay.clear();
    maintainUI();
    toast("Furiganify off", 1500);
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.type === "ACTIVATE") {
      if (active) deactivate();
      else activate();
    }
  });

  // Backup: also watch the layout signature change. No click handler, so
  // clicking around the page never reruns OCR.
  let lastUrl = location.href;
  function watchPageTurns() {
    setInterval(() => {
      maintainUI();
      if (!active) return; // dormant until toggled on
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

  loadSettings();
  maintainUI(); // show controls immediately if a manga page is already loaded
  watchPageTurns();
})();
