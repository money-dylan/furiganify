// Turn backend ruby segments into safe DOM (no innerHTML from OCR text).
// Segment shapes: {t:"..."} plain, {t:"漢",r:"かん"} ruby, {t:"\n"} line break.

window.Furiganify = window.Furiganify || {};

(function () {
  function segmentsToFragment(segments) {
    const frag = document.createDocumentFragment();
    for (const seg of segments || []) {
      if (seg.t === "\n") {
        frag.appendChild(document.createElement("br"));
        continue;
      }
      if (seg.r) {
        const ruby = document.createElement("ruby");
        ruby.appendChild(document.createTextNode(seg.t));
        const rt = document.createElement("rt");
        rt.textContent = seg.r;
        ruby.appendChild(rt);
        frag.appendChild(ruby);
      } else {
        frag.appendChild(document.createTextNode(seg.t));
      }
    }
    return frag;
  }

  // words: [{segments:[...], rank:int|null} | {br:true}, ...]
  // Each word becomes a <span.furiganify-word data-rank> so the overlay can
  // highlight words within a chosen frequency band (study mode).
  function wordsToFragment(words) {
    const frag = document.createDocumentFragment();
    for (const w of words || []) {
      if (w.br) {
        frag.appendChild(document.createElement("br"));
        continue;
      }
      const span = document.createElement("span");
      span.className = "furiganify-word";
      if (w.rank != null) span.dataset.rank = String(w.rank);
      span.appendChild(segmentsToFragment(w.segments));
      frag.appendChild(span);
    }
    return frag;
  }

  Furiganify.renderFurigana = { segmentsToFragment, wordsToFragment };
})();
