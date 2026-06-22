"""Furiganify local OCR backend.

Run:  uvicorn main:app --port 8000   (from the backend/ directory)

Endpoints:
  GET  /health         -> {"ok": true}
  POST /ocr            -> OCR a page image, return blocks + furigana segments

The /ocr endpoint accepts either:
  - multipart/form-data with an "image" file (handy for curl testing), or
  - application/json with {"image_b64": "<base64 png/jpeg>"} (used by the extension).

Results are cached in-memory keyed by the SHA-256 of the image bytes, so
re-visiting a page (or re-triggering OCR) is instant.
"""

import base64
import hashlib
from collections import OrderedDict

from fastapi import FastAPI, UploadFile, File, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from ocr import run_ocr
import frequency

app = FastAPI(title="Furiganify OCR")

# The extension's background worker fetches this from arbitrary origins.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Simple bounded LRU cache: image hash -> result.
_CACHE: "OrderedDict[str, dict]" = OrderedDict()
_CACHE_MAX = 256


def _cached_ocr(image_bytes: bytes) -> dict:
    key = hashlib.sha256(image_bytes).hexdigest()
    if key in _CACHE:
        _CACHE.move_to_end(key)
        return _CACHE[key]
    result = run_ocr(image_bytes)
    _CACHE[key] = result
    _CACHE.move_to_end(key)
    while len(_CACHE) > _CACHE_MAX:
        _CACHE.popitem(last=False)
    return result


class OcrJson(BaseModel):
    image_b64: str


class FreqSelect(BaseModel):
    name: str


@app.get("/health")
def health():
    return {"ok": True}


@app.get("/freq")
def freq_list():
    """Available frequency sources and the active one (for the settings dropdown)."""
    return {"available": frequency.list_available(), "active": frequency.active_name()}


@app.post("/freq")
def freq_select(payload: FreqSelect):
    """Switch the active frequency source; clear the OCR cache so re-OCR re-ranks."""
    active = frequency.set_source(payload.name)
    _CACHE.clear()
    return {"active": active}


@app.post("/ocr")
async def ocr_multipart(image: UploadFile = File(...)):
    data = await image.read()
    if not data:
        raise HTTPException(status_code=400, detail="empty image")
    return _cached_ocr(data)


@app.post("/ocr_json")
def ocr_json(payload: OcrJson):
    b64 = payload.image_b64
    # Tolerate a data-URL prefix ("data:image/png;base64,....").
    if "," in b64 and b64.strip().startswith("data:"):
        b64 = b64.split(",", 1)[1]
    try:
        data = base64.b64decode(b64)
    except Exception:
        raise HTTPException(status_code=400, detail="invalid base64")
    if not data:
        raise HTTPException(status_code=400, detail="empty image")
    return _cached_ocr(data)
