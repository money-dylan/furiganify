# Frequency dictionary (optional)

Drop a **Yomitan frequency dictionary `.zip`** in this folder to control which
word-frequency ranks Furiganify uses for study highlighting. The first `.zip`
found here is used; if none is present, it falls back to the `wordfreq` list.

Recommended (manga/media-tuned):

- **jiten.moe** — https://jiten.moe/other — frequency dictionaries built from
  Japanese media (anime/manga/novels). Best match for manga reading.

Other options (also Yomitan frequency dicts):

- **JPDB** frequency dictionary (from https://jpdb.io)
- **BCCWJ** (Balanced Corpus of Contemporary Written Japanese)

## How to use

1. Download a frequency dictionary `.zip` from one of the sources above.
2. Put the `.zip` file in this folder (don't unzip it).
3. Restart the backend. On startup it logs which source it loaded, e.g.
   `[frequency] using <file>.zip (NNNNN terms)`.

These dictionaries use rank-based values (rank 1 = most common), which is exactly
what the highlight range expects.

> The dictionaries have their own licenses — download them yourself; they are not
> redistributed with this project (this folder is git-ignored except for this
> README).
