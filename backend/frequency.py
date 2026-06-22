"""Word frequency ranks for study highlighting.

Builds a `term -> rank` map (rank 1 = most common). Ranks let the extension
highlight words within a chosen frequency band (e.g. the 2000 most common words)
so the reader knows which to study.

Source priority:
  1. A Yomitan frequency dictionary `.zip` in backend/freqdict/ (e.g. one from
     jiten.moe, JPDB, or BCCWJ). These are media/corpus-specific and align better
     with manga vocabulary. The first .zip found is used.
  2. Fallback: the `wordfreq` Japanese list (general web/subtitles/news).

Lookups are plain dict gets (no tokenization), so this works without a system
MeCab. The map is built lazily on first use.
"""

import os
import re
import json
import glob
import zipfile
import sys

_RANK = None
_active = None  # explicit selection (filename or "wordfreq"); None = auto
source = "(unloaded)"  # which dataset is actually loaded; for logging/debugging

_LIST_SIZE = 60000  # wordfreq fallback depth
FREQ_DIR = os.path.join(os.path.dirname(__file__), "freqdict")
WORDFREQ = "wordfreq"


def _extract_rank(value):
    """Pull a numeric rank out of a Yomitan frequency entry's data field.

    The field can be an int, a numeric string, or a dict in several shapes:
      {"value": N}, {"frequency": N}, {"frequency": {"value": N}},
      {"reading": "...", "frequency": {"value": N}}.
    """
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value)
    if isinstance(value, str):
        m = re.search(r"\d+", value)
        return int(m.group()) if m else None
    if isinstance(value, dict):
        if isinstance(value.get("value"), (int, float)):
            return int(value["value"])
        f = value.get("frequency")
        if isinstance(f, (int, float)):
            return int(f)
        if isinstance(f, dict) and isinstance(f.get("value"), (int, float)):
            return int(f["value"])
    return None


def _load_yomitan(zip_path):
    """Parse a Yomitan frequency dictionary .zip into a term -> rank map."""
    ranks = {}
    with zipfile.ZipFile(zip_path) as z:
        for name in z.namelist():
            base = os.path.basename(name)
            if not (base.startswith("term_meta_bank") and base.endswith(".json")):
                continue
            entries = json.loads(z.read(name))
            for entry in entries:
                # entry shape: [term, "freq", data]
                if not isinstance(entry, list) or len(entry) < 3:
                    continue
                if entry[1] != "freq":
                    continue
                term = entry[0]
                rank = _extract_rank(entry[2])
                if rank is None:
                    continue
                # Keep the best (lowest = most frequent) rank seen for a term.
                if term not in ranks or rank < ranks[term]:
                    ranks[term] = rank
    return ranks


def _zip_names():
    return [os.path.basename(p) for p in sorted(glob.glob(os.path.join(FREQ_DIR, "*.zip")))]


def list_available():
    """Selectable frequency sources: each .zip in freqdict/, plus wordfreq."""
    return _zip_names() + [WORDFREQ]


def active_name():
    """The source that is / would be active, without forcing a (re)build."""
    if _active is not None:
        return _active
    zips = _zip_names()
    return zips[0] if zips else WORDFREQ


def _build(name):
    if name and name != WORDFREQ:
        path = os.path.join(FREQ_DIR, name)
        if os.path.isfile(path):
            return _load_yomitan(path), name
    from wordfreq import top_n_list

    words = top_n_list("ja", _LIST_SIZE)
    return {w: i + 1 for i, w in enumerate(words)}, WORDFREQ


def _ranks():
    global _RANK, source
    if _RANK is None:
        _RANK, source = _build(active_name())
        print(f"[frequency] using {source} ({len(_RANK)} terms)", file=sys.stderr)
    return _RANK


def set_source(name):
    """Switch the active frequency source and rebuild the rank map now."""
    global _active, _RANK
    _active = name
    _RANK = None
    _ranks()
    return source


def rank_of(lemma: str, surface: str = None):
    """Frequency rank (1 = most common) for a word, or None if unknown.

    Tries the dictionary form first, then the surface form.
    """
    ranks = _ranks()
    r = ranks.get(lemma)
    if r is None and surface and surface != lemma:
        r = ranks.get(surface)
    return r
