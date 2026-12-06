// The panel that slides in from the right when a subtitle word is clicked, showing the word,
// its reading, the line it came from and its dictionary meanings. It is drawn inside a shadow
// root so the streaming site's styles can't reach it, and content.js keeps it inside the
// fullscreen element so it still shows in fullscreen.
// (`var` so the popup can safely load this file into a page a second time.)

// onSpeak(text) says Japanese text aloud and returns a Promise that settles when it's done.
var createWordPanel = function createWordPanel(owner, onClose, onSpeak) {
  "use strict";

  const host = document.createElement("div");
  host.className = "romaji-subs-panel";
  host.dataset.owner = owner;
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>${PANEL_CSS}</style>
    <aside class="panel" role="dialog" aria-label="Word meaning" tabindex="-1">
      <button class="close" title="Close (Esc)" aria-label="Close">&times;</button>
      <header>
        <div class="word-row">
          <div class="word" lang="ja"></div>
          <button class="speak speak-word" title="Hear the word" aria-label="Hear the word">${SPEAKER_SVG}</button>
        </div>
        <div class="romaji"></div>
        <div class="reading" lang="ja"></div>
        <div class="tags"></div>
        <div class="base"></div>
      </header>
      <section class="line">
        <h2>In this line <button class="speak speak-line" title="Hear the whole line" aria-label="Hear the whole line">${SPEAKER_SVG}</button></h2>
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
  // Selecting and copying text counts too: sites like Netflix cancel selectstart and copy.
  for (const type of ["pointerdown", "pointerup", "mousedown", "mouseup", "click", "dblclick", "wheel",
    "contextmenu", "selectstart", "copy"]) {
    host.addEventListener(type, (e) => e.stopPropagation());
  }
  // Sites can also turn selection off for the whole page with user-select: none.
  host.style.setProperty("user-select", "text", "important");
  host.style.setProperty("-webkit-user-select", "text", "important");

  // Ctrl+C copies what's selected in the panel. The selection lives inside the shadow root, so
  // copy it by hand in case the site's own key handling gets in the way.
  document.addEventListener("keydown", (e) => {
    if (!open || !(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "c") return;
    const selected = (root.getSelection ? root.getSelection() : document.getSelection()).toString();
    if (!selected) return;
    e.stopImmediatePropagation();
    e.preventDefault();
    const copied = navigator.clipboard ? navigator.clipboard.writeText(selected) : Promise.reject();
    copied.catch(() => document.execCommand("copy"));
  }, true);

  for (const [selector, what] of [[".speak-word", "word"], [".speak-line", "line"]]) {
    const button = $(selector);
    button.addEventListener("click", () => {
      if (!current) return;
      const w = current.word;
      // The reading is spoken for a single word, so the voice can't misread the kanji.
      const text = what === "word" ? (w.k || w.s) : current.line.ja.replace(/\n/g, "、");
      if (!text) return;
      button.classList.add("playing");
      Promise.resolve(onSpeak(text))
        .catch((err) => console.warn("Romaji Subtitles: couldn't play audio", err))
        .finally(() => button.classList.remove("playing"));
    });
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
    else if (POS_NAMES[w.p]) tags.append(tag(POS_NAMES[w.p], posKind(POS_NAMES[w.p])));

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
      if (pos.length) {
        const chips = div("pos");
        for (const label of pos) chips.append(tag(label, posKind(label)));
        li.append(chips);
      }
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
  // A colour family for each kind of word, so nouns, verbs and so on are easy to tell apart.
  function posKind(label) {
    if (/verb|copula|auxiliary|transitive/.test(label)) return "verb";
    if (/adjective|prenominal/.test(label)) return "adj";
    if (/adverb/.test(label)) return "adv";
    if (/particle|conjunction|prefix|suffix|counter/.test(label)) return "part";
    if (/interjection|expression/.test(label)) return "expr";
    return "noun";
  }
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

var SPEAKER_SVG = '<svg viewBox="0 0 24 24" width="1em" height="1em" aria-hidden="true"><path fill="currentColor" d="M3 9v6h4l5 5V4L7 9H3zm13.5 3A4.5 4.5 0 0 0 14 7.97v8.05A4.5 4.5 0 0 0 16.5 12zM14 3.23v2.06a7 7 0 0 1 0 13.42v2.06A9 9 0 0 0 14 3.23z"/></svg>';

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
  --torii: #e2462c;
  --torii-light: #ff8a6e;
  --blue: #3b82f6;
}
:host(.open) { pointer-events: auto; }
.panel {
  box-sizing: border-box;
  height: 100%;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 0 16px;
  background: rgba(22, 20, 24, 0.95);
  backdrop-filter: blur(8px);
  border-left: 1px solid rgba(226, 70, 44, 0.35);
  box-shadow: -12px 0 32px rgba(0, 0, 0, 0.45);
  color: #e4e4e7;
  font: 15px/1.5 system-ui, "Noto Sans", "Segoe UI", Arial, sans-serif;
  cursor: auto;
  transform: translateX(100%);
  visibility: hidden;
  transition: transform 0.22s ease, visibility 0s linear 0.22s;
  scrollbar-width: thin;
  scrollbar-color: #5a3a36 transparent;
}
:host(.open) .panel {
  transform: none;
  visibility: visible;
  transition: transform 0.22s ease;
}
[hidden] { display: none !important; }
.panel, .panel * { user-select: text; -webkit-user-select: text; }
button, button * { user-select: none; -webkit-user-select: none; }
::selection { background: rgba(226, 70, 44, 0.55); color: #fff; }
.word-row { display: flex; align-items: center; gap: 12px; }
.speak {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: var(--torii);
  color: #fff;
  font-size: 20px;
  cursor: pointer;
  box-shadow: 0 2px 10px rgba(226, 70, 44, 0.45);
  transition: transform 0.12s ease, background-color 0.12s ease;
}
.speak:hover { background: #f05a3f; transform: scale(1.08); }
.speak.playing { animation: pulse 0.9s ease-in-out infinite; }
@keyframes pulse { 50% { box-shadow: 0 0 0 7px rgba(226, 70, 44, 0.25); } }
h2 .speak {
  width: 24px;
  height: 24px;
  margin-left: 6px;
  font-size: 13px;
  vertical-align: middle;
  background: var(--blue);
  box-shadow: none;
}
h2 .speak:hover { background: #5b97f8; }
[lang="ja"] { font-family: "Noto Sans JP", "Hiragino Sans", "Yu Gothic UI", "Meiryo", system-ui, sans-serif; }
.close {
  position: absolute;
  top: 12px;
  right: 12px;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.25);
  color: #f1d6d0;
  font: 26px/1 system-ui, sans-serif;
  cursor: pointer;
}
.close:hover { background: var(--torii); color: #fff; }
header {
  padding: 22px 50px 18px 22px;
  border-top: 4px solid var(--torii);
  background: linear-gradient(160deg, rgba(226, 70, 44, 0.38) 0%, rgba(181, 42, 24, 0.16) 55%, rgba(59, 130, 246, 0.10) 100%);
}
section, footer { padding-left: 22px; padding-right: 22px; }
.word { font-size: 38px; font-weight: 700; line-height: 1.2; color: #fff; word-break: break-all; }
.romaji { margin-top: 2px; font-size: 18px; font-weight: 700; color: var(--torii-light); }
.reading { font-size: 16px; color: #f3dcd6; }
.tags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.tags:empty { display: none; }
.tag {
  display: inline-block;
  padding: 1px 8px;
  border-radius: 999px;
  font-size: 12px;
  background: rgba(96, 165, 250, 0.18);
  color: #a8cbff;
}
.tag.noun { background: rgba(96, 165, 250, 0.18); color: #a8cbff; }
.tag.verb { background: rgba(52, 211, 153, 0.18); color: #8ef0c6; }
.tag.adj { background: rgba(192, 132, 252, 0.20); color: #dcb8ff; }
.tag.adv { background: rgba(45, 212, 191, 0.18); color: #8eeee0; }
.tag.part { background: rgba(251, 191, 36, 0.18); color: #fcd77a; }
.tag.expr { background: rgba(244, 114, 182, 0.18); color: #f9a8d4; }
.tag.accent { background: var(--torii); color: #fff; }
.tag.good { background: rgba(34, 197, 94, 0.22); color: #9be7b4; }
.base { margin-top: 8px; font-size: 14px; color: #d4b8b2; }
.base [lang="ja"] { color: #fff; font-size: 16px; }
h2 {
  margin: 20px 0 8px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--torii-light);
}
.line p { margin: 0 0 2px; white-space: pre-line; }
.line .ja { font-size: 17px; color: #fff; }
.line .ro { font-size: 14px; color: #b4b4bc; }
.line {
  margin: 16px 22px 0;
  padding: 2px 14px 10px;
  border-left: 3px solid var(--blue);
  border-radius: 0 8px 8px 0;
  background: rgba(59, 130, 246, 0.08);
}
.line h2 { margin-top: 10px; color: #8fb8ff; }
mark { background: rgba(226, 70, 44, 0.45); color: #fff; border-radius: 3px; padding: 0 2px; }
.entry + .entry { margin-top: 16px; padding-top: 14px; border-top: 1px solid rgba(226, 70, 44, 0.25); }
.entry.other { opacity: 0.82; }
.head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 6px; }
.headword { font-size: 20px; font-weight: 700; color: #fff; }
.headreading { font-size: 15px; color: #f3dcd6; }
ol { margin: 6px 0 0; padding-left: 22px; }
li { margin: 6px 0; }
li::marker { color: var(--torii-light); font-weight: 700; }
.pos { display: flex; flex-wrap: wrap; gap: 4px; margin-bottom: 2px; }
.pos .tag { font-size: 11px; padding: 0 7px; }
.gloss { color: #f4f4f6; }
.notes { margin-left: 6px; font-size: 12px; font-style: italic; color: #c9a9a2; }
.note { color: #b4b4bc; font-size: 14px; }
footer { margin-top: 24px; font-size: 11px; color: #7a6a68; }
`;
