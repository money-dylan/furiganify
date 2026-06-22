"""OCR wrapper around mokuro's engine (comic-text-detector + manga-ocr).

Exposes `run_ocr(image_bytes)` -> a page result with one block per detected
text region, each carrying its bounding box, orientation, recognized lines, and
furigana segments per line.

The mokuro engine is loaded lazily on first use so importing this module (e.g.
for tests) doesn't trigger the ~400 MB model download.
"""

import io
import tempfile
import os
from pathlib import Path

from PIL import Image

from furigana import to_words

_engine = None

# Larger detector input resolves smaller text than the 1024 default.
DETECTOR_INPUT_SIZE = 2048
# Upscale captures whose long side is below this so small text has enough pixels
# for detection + recognition (browser screenshots of a shrunk page are coarse).
TARGET_LONG_SIDE = 2400
MAX_UPSCALE = 2.5


def _get_engine():
    """Lazily construct mokuro's MangaPageOcr (downloads weights on first call)."""
    global _engine
    if _engine is None:
        # Import here so module import stays light/offline.
        from mokuro.manga_page_ocr import MangaPageOcr

        _engine = MangaPageOcr(detector_input_size=DETECTOR_INPUT_SIZE)
    return _engine


def _box_xywh(box):
    """mokuro returns [xmin, ymin, xmax, ymax]; convert to [x, y, w, h] ints."""
    x0, y0, x1, y1 = box
    return [int(x0), int(y0), int(x1 - x0), int(y1 - y0)]


def run_ocr(image_bytes: bytes) -> dict:
    """OCR a single page image.

    Returns:
        {
          "img_width": int,
          "img_height": int,
          "blocks": [
            {
              "box": [x, y, w, h],            # image pixel coordinates
              "vertical": bool,
              "font_size": float,
              "lines": [str, ...],
              "text": str,                     # lines joined
              "segments": [seg, ...],          # ruby segments for the whole block
            },
            ...
          ],
        }
    """
    img = Image.open(io.BytesIO(image_bytes)).convert("RGB")

    # Upscale small captures so small text is legible to the detector/recognizer.
    long_side = max(img.width, img.height)
    if long_side < TARGET_LONG_SIDE:
        f = min(MAX_UPSCALE, TARGET_LONG_SIDE / long_side)
        img = img.resize(
            (round(img.width * f), round(img.height * f)), Image.LANCZOS
        )

    # mokuro's MangaPageOcr takes a path; write to a temp file.
    tmp = tempfile.NamedTemporaryFile(suffix=".png", delete=False)
    try:
        img.save(tmp.name)
        tmp.close()
        result = _get_engine()(Path(tmp.name))
    finally:
        try:
            os.unlink(tmp.name)
        except OSError:
            pass

    blocks = []
    for blk in result.get("blocks", []):
        lines = list(blk.get("lines", []))
        # For vertical text each "line" is a column; join with newline for the
        # plain-text form, and build ruby segments line-by-line so readings stay
        # within a line.
        text = "\n".join(lines)
        # Word-level units (ruby segments + frequency rank), with a line-break
        # marker between lines so the frontend keeps columns/rows.
        words = []
        for i, line in enumerate(lines):
            if i > 0:
                words.append({"br": True})
            words.extend(to_words(line))
        blocks.append(
            {
                "box": _box_xywh(blk["box"]),
                "vertical": bool(blk.get("vertical", True)),
                "font_size": float(blk.get("font_size", 0) or 0),
                "lines": lines,
                "text": text,
                "words": words,
            }
        )

    return {
        "img_width": int(result.get("img_width", img.width)),
        "img_height": int(result.get("img_height", img.height)),
        "blocks": blocks,
    }
