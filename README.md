# Furiganify

Adds **furigana** and **selectable text** on top of canvas-rendered manga that you can't
normally highlight — e.g. **tonarinoyj.jp** / **shonenjumpplus.com** (Shueisha's GigaViewer
reader, which scrambles pages and paints them onto a `<canvas>`).

A small local OCR backend recognizes the Japanese text and where it is; a Chrome extension
captures the page, asks the backend, and overlays furigana-annotated, selectable text over
each speech bubble. Once it's selectable you can also copy/translate it and use popup
dictionaries like **Yomitan** / **10ten**.

> **Personal reading aid.** It OCRs pages already rendered on your own screen to help you
> read. Don't redistribute page images.

## How it works

```
Chrome extension                         Local backend (Python)
  capture canvas pixels  ──── image ───►   comic-text-detector  (find text boxes)
  (canvas read, or                         manga-ocr            (recognize text)
   screenshot fallback)                    fugashi + unidic     (furigana readings)
  render <ruby> overlay  ◄─── JSON ─────   boxes + segments
```

- **OCR**: [mokuro](https://github.com/kha-white/mokuro) (= comic-text-detector + manga-ocr).
- **Furigana**: `fugashi` + `unidic-lite`, aligned so readings sit only over kanji.
- **Placement**: CSS `writing-mode: vertical-rl` + `<ruby>` — the browser puts furigana on
  the correct side automatically.

## Setup

### 1. Backend

**Windows quick start:** double-click `backend/run.bat`. On first run it creates a venv,
installs dependencies, and starts the server; later runs just start the server. (Requires
Python 3.10/3.11 installed with "Add to PATH" checked.)

Manual setup (any OS) — Python 3.10 or 3.11 recommended:

```bash
cd backend
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS/Linux:
# source .venv/bin/activate
pip install -r requirements.txt
```

Run it (first request downloads ~400 MB of model weights, once):

```bash
uvicorn main:app --port 8000
```

Quick check:

```bash
curl http://localhost:8000/health          # -> {"ok": true}
curl -F image=@some_manga_page.png http://localhost:8000/ocr   # -> blocks + segments JSON
```

### 2. Extension

1. Open `chrome://extensions`, enable **Developer mode**.
2. **Load unpacked** → select the `extension/` folder.
3. Open a chapter on tonarinoyj.jp (e.g. an episode page).
4. Click the **ふ Furigana** button (bottom-right), or press **Alt+F**.
5. Use **👁 Mode** to cycle display modes (see below).

The backend must be running for the button to work. After the first scan it auto-follows
page turns (canvas repaint / bitmap swap / URL change / arrow keys).

### Controls

- **ふ Furigana** / **Alt+F** — OCR the current page(s).
- **👁 Mode** cycles four modes:
  - **Furigana box** — white box with full text + readings over each bubble.
  - **Furigana only** — just the readings; the artwork stays visible.
  - **Select** — transparent selectable text for copy / Yomitan / 10ten.
  - **Side panel** — a reading column on the right (manga read right-to-left); the reader is
    scaled aside so the panel doesn't cover it.
- **Hold Ctrl + hover** a text box to zoom it for easier reading.

## Project layout

```
backend/
  main.py            FastAPI app: /health, /ocr (multipart), /ocr_json (base64); image-hash cache
  ocr.py             wraps mokuro: image bytes -> blocks {box, vertical, lines, text, segments}
  furigana.py        text -> ruby segments (kanji aligned to readings)
  requirements.txt
extension/
  manifest.json      MV3
  background.js      captureVisibleTab + crop, all backend fetches (off the page CSP)
  content/
    capture.js       find canvas, canvas-read fast path, screenshot fallback
    render-furigana.js  segments -> safe DOM (<ruby>)
    overlay.js       position boxes over canvas, reflow on scroll/resize, mode toggle
    main.js          floating controls, Alt+F, page-turn auto-clear
    overlay.css
```

## Notes & limitations

- **OCR accuracy** is high for dialogue but weaker on stylized SFX/handwriting.
- **Furigana** quality depends on OCR + dictionary readings; rare/irregular readings may be
  approximate.
- **Capture**: the canvas-read path is sharpest; if the canvas is CORS-tainted it falls back
  to a viewport screenshot crop (devicePixelRatio-aware).
- **Alignment**: overlay reflows from the live canvas rect, so scroll/zoom/resize stay aligned
  without re-running OCR.
- A higher-quality (but ToS-sensitive) option is to descramble GigaViewer pages at full source
  resolution via the approach in [getjump](https://github.com/eggplants/getjump); not enabled
  by default.

## Disclaimer

Furiganify is a **personal language-learning reading aid**. It runs OCR locally on pages that
are already rendered on your own screen, to add furigana and make text selectable — it does
not download, store, or redistribute manga, and it ships no copyrighted content.

You are responsible for how you use it. Reading services (e.g. Shueisha's GigaViewer sites)
have their own Terms of Service; using automated tools against them may violate those terms.
Use it only where you are authorized to, and do not redistribute page images or extracted
text. Provided as-is, with no warranty (see `LICENSE`).

## Credits

Built on these open-source projects:
[mokuro](https://github.com/kha-white/mokuro),
[manga-ocr](https://github.com/kha-white/manga-ocr),
[comic-text-detector](https://github.com/dmMaze/comic-text-detector),
[fugashi](https://github.com/polm/fugashi) + [unidic-lite](https://github.com/polm/unidic-lite).

## License

MIT — see [LICENSE](LICENSE). This covers the Furiganify code only, not the third-party
models/dictionaries it downloads (each under its own license) or any manga content.
