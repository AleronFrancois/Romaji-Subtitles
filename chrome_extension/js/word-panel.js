// The panel that slides in from the right when a subtitle word is clicked, showing the word,
// its reading, the line it came from and its dictionary meanings. It is drawn inside a shadow
// root so the streaming site's styles can't reach it, and content.js keeps it inside the
// fullscreen element so it still shows in fullscreen.
// (`var` so the popup can safely load this file into a page a second time.)

var createWordPanel = function createWordPanel(owner, onClose) {
  "use strict";

  const host = document.createElement("div");
  host.className = "romaji-subs-panel";
  host.dataset.owner = owner;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${PANEL_CSS}</style>
    <aside class="panel" role="dialog" aria-label="Word meaning" tabindex="-1">
      <button class="close" title="Close (Esc)" aria-label="Close">&times;</button>
      <header>
        <div class="word" lang="ja"></div>
        <div class="romaji"></div>
        <div class="reading" lang="ja"></div>
        <div class="tags"></div>
        <div class="base"></div>
      </header>
      <section class="line">
        <h2>In this line</h2>
        <p class="ja" lang="ja"></p>
        <p class="ro"></p>
      </section>
      <section class="meanings">
        <h2>Meaning</h2>
        <div class="entries"></div>
      </section>
      <footer>Definitions from JMdict, &copy; EDRDG, CC BY-SA 4.0</footer>
    </aside>`;
  const $ = (selector) => root.querySelector(selector);
  const panel = $(".panel");
  let open = false;
  let current = null;              // the card being shown; see show()

  // Keep clicks, double clicks and scrolling in the panel away from the video player,
  // which would otherwise pause, play or go fullscreen.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel", "contextmenu"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  $(".close").addEventListener("click", () => close());

  // card: { word, romaji, line: { ja, romaji }, time }. `word` is the converter's word info
  // (s: as written, k: reading, b/bk: dictionary form and reading, p: part of speech, name).
  // This is also what a flashcard will need to save.
  function show(card) {
    current = card;
    const w = card.word;
    $(".word").textContent = w.s;
    $(".romaji").textContent = card.romaji;
    const reading = w.k && w.k !== w.s ? w.k : "";
    $(".reading").textContent = reading;
    $(".reading").hidden = !reading;

    const tags = $(".tags");
    tags.replaceChildren();
    if (w.name) tags.append(tag("name", "accent"));
    else if (POS_NAMES[w.p]) tags.append(tag(POS_NAMES[w.p]));

    const base = w.b && w.b !== w.s ? w.b : "";
    $(".base").replaceChildren(...(base ? [text("Dictionary form "), ja(base), ...(w.bk && w.bk !== base ? [text(` (${w.bk})`)] : [])] : []));
    $(".base").hidden = !base;

    $(".line .ja").replaceChildren(...highlight(card.line.ja, w.h || w.s));
    $(".line .ro").replaceChildren(...highlight(card.line.romaji, card.romaji, card.romajiAt));
    $(".line").hidden = !card.line.ja && !card.line.romaji;

    $(".entries").replaceChildren(note("Looking up…"));
    panel.scrollTop = 0;
    if (!open) {
      open = true;
      host.classList.add("open");
    }
  }

  // entries: from dictionary.js lookup(), or null if the lookup failed.
  function showEntries(card, entries, error) {
    if (card !== current) return;          // another word was clicked since
    const list = $(".entries");
    if (error) {
      list.replaceChildren(note(`Couldn't look this word up: ${error}`));
      return;
    }
    if (!entries.length) {
      const w = card.word;
      list.replaceChildren(note(w.name
        ? `A name. The subtitles read it as ${w.k || w.s}.`
        : "This word isn't in the dictionary."));
      return;
    }
    const out = [];
    if (card.word.name) out.push(note(`A name, read ${card.word.k}. As an ordinary word it means:`));
    entries.forEach((entry, i) => out.push(renderEntry(entry, i > 0)));
    list.replaceChildren(...out);
  }

  function renderEntry(entry, secondary) {
    const el = div(secondary ? "entry other" : "entry");
    const head = div("head");
    // Words usually written in kana (為る -> する) lead with the kana and show the kanji after.
    const kanaFirst = !entry.kanji.length || entry.senses[0][2].includes("usually kana");
    if (kanaFirst) {
      head.append(ja(entry.readings[0], "headword"));
      const rest = [...entry.readings.slice(1, 3), ...entry.kanji.slice(0, 2)];
      if (rest.length) head.append(ja(`【${rest.join("・")}】`, "headreading"));
    } else {
      head.append(ja(entry.kanji[0], "headword"));
      head.append(ja(`【${entry.readings.slice(0, 3).join("・")}】`, "headreading"));
    }
    if (entry.common) head.append(tag("common", "good"));
    el.append(head);

    const senses = document.createElement("ol");
    for (const [pos, glosses, notes] of entry.senses.slice(0, secondary ? 2 : 8)) {
      const li = document.createElement("li");
      if (pos.length) li.append(span(pos.join(", "), "pos"));
      li.append(span(glosses.join("; "), "gloss"));
      if (notes.length) li.append(span(notes.join(", "), "notes"));
      senses.append(li);
    }
    el.append(senses);
    return el;
  }

  function close() {
    if (!open) return;
    open = false;
    current = null;
    host.classList.remove("open");
    onClose();
  }

  // Wraps the first match of `part` in `whole` (or the one at `at`) in <mark>.
  function highlight(whole, part, at) {
    whole = whole || "";
    let i = at ?? whole.indexOf(part);
    if (!part || i < 0 || whole.slice(i, i + part.length) !== part) return [text(whole)];
    const mark = document.createElement("mark");
    mark.textContent = part;
    return [text(whole.slice(0, i)), mark, text(whole.slice(i + part.length))];
  }

  const text = (t) => document.createTextNode(t);
  function span(t, cls) {
    const el = document.createElement("span");
    el.className = cls;
    el.textContent = t;
    return el;
  }
  function ja(t, cls = "") {
    const el = span(t, cls);
    el.lang = "ja";
    return el;
  }
  const div = (cls) => Object.assign(document.createElement("div"), { className: cls });
  const tag = (t, kind = "") => span(t, `tag ${kind}`);
  const note = (t) => Object.assign(div("note"), { textContent: t });

  return {
    host,
    show,
    showEntries,
    close,
    isOpen: () => open,
    current: () => current,
  };
};

var POS_NAMES = {
  名詞: "noun", 代名詞: "pronoun", 動詞: "verb", 形容詞: "i-adjective", 形状詞: "na-adjective",
  副詞: "adverb", 連体詞: "pre-noun adjectival", 接続詞: "conjunction", 感動詞: "interjection",
  助詞: "particle", 助動詞: "auxiliary", 接尾辞: "suffix", 接頭辞: "prefix",
};

var PANEL_CSS = `
:host {
  all: initial;
  position: fixed;
  inset: 0 0 0 auto;
  z-index: 2147483647;
  width: clamp(300px, 26vw, 440px);
  pointer-events: none;
}
:host(.open) { pointer-events: auto; }
.panel {
  box-sizing: border-box;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 22px 22px 16px;
  background: rgba(20, 20, 24, 0.94);
  backdrop-filter: blur(8px);
  border-left: 1px solid rgba(255, 255, 255, 0.08);
  box-shadow: -12px 0 32px rgba(0, 0, 0, 0.45);
  color: #e4e4e7;
  font: 15px/1.5 system-ui, "Noto Sans", "Segoe UI", Arial, sans-serif;
  cursor: auto;
  transform: translateX(100%);
  visibility: hidden;
  transition: transform 0.22s ease, visibility 0s linear 0.22s;
  scrollbar-width: thin;
  scrollbar-color: #44444c transparent;
}
:host(.open) .panel {
  transform: none;
  visibility: visible;
  transition: transform 0.22s ease;
}
[hidden] { display: none !important; }
[lang="ja"] { font-family: "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", system-ui, sans-serif; }
.close {
  position: absolute;
  top: 10px;
  right: 12px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: #9a9aa3;
  font: 26px/1 system-ui, sans-serif;
  cursor: pointer;
}
.close:hover { background: rgba(255, 255, 255, 0.08); color: #fff; }
header { padding-right: 28px; }
.word { font-size: 38px; font-weight: 700; line-height: 1.2; color: #fff; word-break: break-all; }
.romaji { margin-top: 2px; font-size: 18px; font-weight: 600; color: #7cb5ff; }
.reading { font-size: 16px; color: #c4c4cc; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.tags:empty { display: none; }
.tag {
  padding: 1px 8px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.08);
  color: #c4c4cc;
  font-size: 12px;
}
.tag.accent { background: rgba(59, 130, 246, 0.25); color: #bcd6ff; }
.tag.good { background: rgba(34, 197, 94, 0.18); color: #9be7b4; }
.base { margin-top: 8px; font-size: 14px; color: #9a9aa3; }
.base [lang="ja"] { color: #fff; font-size: 16px; }
h2 {
  margin: 20px 0 6px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: #85858f;
}
.line p { margin: 0 0 2px; white-space: pre-line; }
.line .ja { font-size: 17px; color: #fff; }
.line .ro { font-size: 14px; color: #a1a1aa; }
mark { background: rgba(59, 130, 246, 0.32); color: inherit; border-radius: 3px; padding: 0 1px; }
.entry + .entry { margin-top: 16px; padding-top: 14px; border-top: 1px solid rgba(255, 255, 255, 0.08); }
.entry.other { opacity: 0.8; }
.head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; }
.headword { font-size: 20px; font-weight: 700; color: #fff; }
.headreading { font-size: 15px; color: #c4c4cc; }
ol { margin: 6px 0 0; padding-left: 22px; }
li { margin: 4px 0; }
li::marker { color: #85858f; }
.pos { display: block; font-size: 12px; color: #85858f; }
.gloss { color: #ececf0; }
.notes { margin-left: 6px; font-size: 12px; font-style: italic; color: #9a9aa3; }
.note { color: #9a9aa3; font-size: 14px; }
footer { margin-top: 24px; font-size: 11px; color: #6b6b74; }
`;
