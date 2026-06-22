"""Furigana generation: turn a Japanese string into ruby segments.

A "segment" is a dict:
  {"t": "走"}              -> plain text (no reading)
  {"t": "走", "r": "はし"}  -> base text "走" with reading "はし" (rendered as <ruby>)

The frontend renders each segment as plain text or as <ruby>t<rt>r</rt></ruby>.
Readings are aligned so furigana sits only over the kanji, not over okurigana
(e.g. 食べる -> [食|た][べる]), which is "the most logical place".
"""

import re
import jaconv
from fugashi import Tagger

from frequency import rank_of

_tagger = Tagger()


def _is_kanji(ch: str) -> bool:
    return (
        "一" <= ch <= "鿿"   # CJK unified
        or "㐀" <= ch <= "䶿"  # extension A
        or ch == "々"             # 々 iteration mark
    )


def _has_kanji(s: str) -> bool:
    return any(_is_kanji(c) for c in s)


def _runs(surface: str):
    """Split a surface form into consecutive (text, is_kanji) runs."""
    out = []
    for ch in surface:
        k = _is_kanji(ch)
        if out and out[-1][1] == k:
            out[-1][0] += ch
        else:
            out.append([ch, k])
    return out


def _align(surface: str, reading_hira: str):
    """Align a token's kanji runs to its hiragana reading.

    Returns a list of segments. Falls back to a single ruby over the whole
    surface if precise alignment fails.
    """
    if not _has_kanji(surface):
        return [{"t": surface}]
    if not reading_hira:
        return [{"t": surface}]

    runs = _runs(surface)
    # Build a regex: kana runs are literal anchors, kanji runs are capture groups.
    pattern = ""
    for text, is_k in runs:
        if is_k:
            pattern += "(.+?)"
        else:
            pattern += re.escape(jaconv.kata2hira(text))
    m = re.fullmatch(pattern, reading_hira)
    if not m:
        # Could not split cleanly (irregular reading) -> one ruby over the whole thing.
        return [{"t": surface, "r": reading_hira}]

    segs = []
    gi = 1
    for text, is_k in runs:
        if is_k:
            segs.append({"t": text, "r": m.group(gi)})
            gi += 1
        else:
            segs.append({"t": text})
    return segs


def _reading_of(word) -> str:
    """Best-effort katakana reading for a fugashi token, '' if unknown."""
    feat = word.feature
    for attr in ("kana", "pron"):
        val = getattr(feat, attr, None)
        if val and val != "*":
            return val
    return ""


def to_words(text: str):
    """Tokenize `text` into words for highlighting + furigana.

    Returns a list where each entry is either:
      {"segments": [...], "rank": int | None}   # a word, with its ruby pieces
    Consecutive non-word characters (punctuation, kana particles) are still their
    own entries so they render in place; `rank` is None when frequency is unknown.
    """
    if not text:
        return []
    words = []
    for word in _tagger(text):
        surface = word.surface
        if not surface:
            continue
        if _has_kanji(surface):
            reading = jaconv.kata2hira(_reading_of(word))
            segs = _align(surface, reading)
        else:
            segs = [{"t": surface}]
        lemma = getattr(word.feature, "lemma", None) or surface
        if lemma == "*":
            lemma = surface
        words.append({"segments": segs, "rank": rank_of(lemma, surface)})
    return words


def to_segments(text: str):
    """Tokenize `text` and return a flat list of ruby segments.

    Consecutive plain (no-reading) segments are merged to keep output compact.
    """
    if not text:
        return []
    segs = []
    for word in _tagger(text):
        surface = word.surface
        if not surface:
            continue
        if _has_kanji(surface):
            reading = jaconv.kata2hira(_reading_of(word))
            segs.extend(_align(surface, reading))
        else:
            segs.append({"t": surface})

    # Merge adjacent plain segments.
    merged = []
    for s in segs:
        if "r" not in s and merged and "r" not in merged[-1]:
            merged[-1]["t"] += s["t"]
        else:
            merged.append(dict(s))
    return merged
