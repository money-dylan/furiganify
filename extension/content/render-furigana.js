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
  // One continuous inline run: every word is a <span.furiganify-word data-rank>
  // and the OCR line breaks are DROPPED — the box's writing-mode wraps the text
  // into columns/rows visually. Because there are no <br> or block boundaries,
  // the DOM text has no newlines, so Yomitan reads the whole bubble as one
  // sentence and mines the full quote (not just one column).
  function wordsToFragment(words) {
    const frag = document.createDocumentFragment();
    for (const w of words || []) {
      if (w.br) continue; // no break element: keep the text newline-free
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
