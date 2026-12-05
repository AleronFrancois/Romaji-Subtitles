// JavaScript port of translation_script/translation_engine.py: turns a Japanese .srt
// (Netflix-style ja[cc]) into a romaji .srt. Keep the two in step: the fix tables below
// are the same as in the Python script, and so are the cleanup rules.

import { Cutlet, kata2hira, pyTitle } from "./cutlet.js";

// ---------------------------------------------------------------- patterns

const KANJI = "㐀-䶿一-鿿豈-﫿々〆ヶ";
const KANA = "ぁ-ゖァ-ヺー";
const RUBY_RE = new RegExp(`([${KANJI}]+)\\(([${KANA}]+)\\)`, "gu");       // 伏黒(ふしぐろ)
const KANJI_RUN_RE = new RegExp(`[${KANJI}]+`, "gu");
export const JAPANESE_RE = new RegExp(`[${KANJI}${KANA}]`, "u");
const HIRAGANA_RE = /[ぁ-ゖ]/u;
const PAREN_RE = /（[^（）]*）/gu;                    // full-width brackets: speakers and sound cues
const LEADING_PAREN_RE = /^（[^（）]*）/u;
const HTML_TAG_RE = /<[^>]+>/g;
const POSITION_RE = /\{\\an\d\}/;
const TIME_RE = /(\d+):(\d{2}):(\d{2})[,.](\d{3})/;
const MUSIC_ONLY_RE = /^[♪♫～〜~\s]*$/u;
// A small っ before a space, punctuation or the end is a cut-off sound (あっ, はっ), not a double consonant.
const TRAILING_SOKUON_RE = /[っッ]+(?=[\s、。！？!?…‥・,.「」]|$)/gu;
const PLACEHOLDER_RE = /zqx[a-z]{3}/gi;
const SENTENCE_END = ["。", "！", "？", "!", "?"];

// Hiragana that can come straight after a name. If furigana is followed by any other hiragana,
// it is the rest of an inflected word (面白(おもしれ)え, 悪(わり)い), so that reading is used
// only in that spot and is not remembered as a name.
const NAME_FOLLOWERS = ["の", "は", "が", "を", "に", "と", "も", "で", "へ", "や", "よ", "ね", "か",
  "さん", "くん", "ちゃん", "さま", "たち", "って", "から", "まで", "より",
  "だ", "です", "じゃ"];
const HONORIFICS = new Set(["さん", "くん", "君", "ちゃん", "様", "さま", "殿", "氏"]);
const NAME_TITLES = ["先輩", "先生", "君", "様", "殿", "氏", "達"];    // 悠仁君 -> name + 君

// ---- Fix tables. The dictionary is right most of the time; add to these when you spot a mistake.
// Words whose reading the dictionary gets wrong in casual dialogue: text -> same text with the reading in hiragana.
export const READING_FIXES = {
  正しく: "ただしく",      // dictionary says "masashiku"
  気に入: "気にい",        // dictionary says "ki ni hai(tte)"
  呪霊: "じゅれい",        // dictionary says "shu rei"
};
// Words the dictionary chops up badly: text -> romaji to use as-is (only when it starts a word).
export const ROMAJI_FIXES = { なおさら: "naosara", ああ: "aa", うっす: "ussu", ウッス: "ussu", おっす: "ossu" };
// Single words that should always be romanized a certain way.
export const WORD_EXCEPTIONS = {
  私: "watashi",           // dictionary prefers the formal "watakushi"
  こんにちは: "konnichiwa", // greetings keep the particle は, said "wa"
  こんばんは: "konbanwa",
};

// A short burst of kana ending in っ on its own (はっ, ぐはっ, クソッ) is a gasp or grunt.
const INTERJECTION_RE = new RegExp(`(?<![${KANJI}${KANA}])([${KANA}]{1,4})[っッ](?![${KANJI}${KANA}])`, "gu");
const HIRAGANA_ONLY_RE = /^[ぁ-ゖー]+$/u;

// ---------------------------------------------------------------- SRT reading/writing

function parseTime(text) {
  const m = TIME_RE.exec(text);
  if (!m) return null;
  const [h, mi, s, ms] = m.slice(1).map(Number);
  return ((h * 60 + mi) * 60 + s) * 1000 + ms;
}

function formatTime(ms) {
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms % 1000, 3)}`;
}

export function readSrt(text) {
  text = text.replace(/^﻿/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  const cues = [];
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const i = lines.findIndex((line) => line.includes("-->"));
    if (i < 0) continue;
    const cut = lines[i].indexOf("-->");
    const start = parseTime(lines[i].slice(0, cut));
    const end = parseTime(lines[i].slice(cut + 3));
    if (start !== null && end !== null) cues.push({ start, end, lines: lines.slice(i + 1) });
  }
  return cues;
}

export function writeSrt(cues) {
  const blocks = cues.map((cue, n) =>
    `${n + 1}\n${formatTime(cue.start)} --> ${formatTime(cue.end)}\n` + cue.lines.join("\n"));
  return blocks.join("\n\n") + "\n";
}

// ---------------------------------------------------------------- helpers

const capitalize = (word) => word.slice(0, 1).toUpperCase() + word.slice(1);

function isNamePosition(after) {
  // True if the text right after a kanji word looks like it follows a name, not an inflection.
  if (!after || !HIRAGANA_RE.test(after[0])) return true;
  return NAME_FOLLOWERS.some((f) => after.startsWith(f));
}

function placeholder(n) {
  const a = Math.floor(n / 676);
  const b = Math.floor((n % 676) / 26);
  const c = n % 26;
  return "Zqx" + [a, b, c].map((x) => String.fromCharCode(97 + x)).join("");
}

// cutlet with a few subtitle-friendly tweaks:
//  * honorifics come out as Itadori-san instead of Itadorisan
//  * a word ending in っ is joined to the next one (だっさー -> dassaa, not "das saa")
//  * a space in the Japanese line is always kept as a space in the romaji
//  * words written in hiragana aren't capitalized as if they were names
class SubtitleCutlet extends Cutlet {
  romajiWord(word) {
    const roma = super.romajiWord(word);
    if (roma && word.feature.pos1 === "接尾辞" && HONORIFICS.has(word.surface)) return "-" + roma;
    return roma;
  }

  romajiTokens(words, capitalizeFirst = true) {
    const tokens = super.romajiTokens(words, capitalizeFirst);
    words.forEach((word, i) => {
      const token = tokens[i];
      if (i + 1 < words.length) {
        if (word.surface.endsWith("っ") || word.surface.endsWith("ッ")) token.space = false;
        else if (words[i + 1].whiteSpace && token.surface) token.space = true;
      }
      if (i > 0 && word.feature.pos2 === "固有名詞" && HIRAGANA_ONLY_RE.test(word.surface)) {
        token.surface = token.surface.toLowerCase();
      }
    });
    return tokens;
  }
}

// ---------------------------------------------------------------- conversion

export class Romanizer {
  // tagger: text -> words, from makeTagger() in tokenizer.js
  constructor(tagger) {
    this.katsu = new SubtitleCutlet(tagger);
    for (const [word, roma] of Object.entries(WORD_EXCEPTIONS)) this.katsu.addException(word, roma);
    this.tagger = tagger;
    this.names = new Map();          // kanji -> hiragana reading, applied everywhere
    this._readings = new Map();
  }

  // -- dictionary helpers

  // The reading the dictionary gives `text` on its own (hiragana), or null if it doesn't know.
  dictReading(text) {
    if (!this._readings.has(text)) {
      let parts = [];
      for (const w of this.tagger(text)) {
        if (w.isUnk || !w.feature.kana) {
          parts = null;
          break;
        }
        parts.push(kata2hira(w.feature.kana));
      }
      this._readings.set(text, parts !== null ? parts.join("") : null);
    }
    return this._readings.get(text);
  }

  // Netflix writes 虎杖悠仁(ゆうじ) when the furigana only covers 悠仁.
  // Work out which trailing part of the kanji the reading belongs to.
  rubyTarget(kanji, reading) {
    if (this.dictReading(kanji) === reading) return kanji;
    const chars = [...kanji];
    for (let i = chars.length - 1; i > 0; i--) {             // a name we already know at the front
      const known = this.names.get(chars.slice(0, i).join(""));
      if (known) return reading.startsWith(known) ? kanji : chars.slice(i).join("");
    }
    for (let i = 1; i < chars.length; i++) {                 // the dictionary reads a tail part this way
      if (this.dictReading(chars.slice(i).join("")) === reading) return chars.slice(i).join("");
    }
    return kanji;
  }

  // Romaji for a name, keeping a space where the dictionary splits it into real words
  // (両面宿儺 -> Ryoumen Sukuna) but not inside short names (残穢 -> Zan'e).
  nameRomaji(kanji, reading) {
    const words = this.tagger(kanji).map((w) => [w.surface, w.feature.kana, w.isUnk]);
    let parts = [reading];
    if (words.length > 1
        && words.every(([s, kana, unk]) => kana && !unk && [...s].length > 1)
        && words.map(([, k]) => kata2hira(k)).join("") === reading) {
      parts = words.map(([, k]) => kata2hira(k));
    }
    return parts.map((p) => capitalize(this.katsu.mapKana(p))).join(" ");
  }

  // Split a kanji run into known names plus an optional title:
  // 虎杖悠仁 -> [[虎杖, 悠仁], ""], 悠仁君 -> [[悠仁], "君"]. [[], ""] if it isn't made of names.
  splitIntoNames(run) {
    let pieces = this._cover(run);
    if (pieces && pieces.length) return [pieces, ""];
    for (const title of NAME_TITLES) {
      if (run.endsWith(title) && run.length > title.length) {
        pieces = this._cover(run.slice(0, -title.length));
        if (pieces && pieces.length) return [pieces, title];
      }
    }
    return [[], ""];
  }

  _cover(run) {
    const chars = [...run];
    const best = new Array(chars.length + 1).fill(null);
    best[0] = [];
    for (let i = 0; i < chars.length; i++) {
      if (best[i] === null) continue;
      for (let j = chars.length; j > i; j--) {
        const piece = chars.slice(i, j).join("");
        if (this.names.has(piece) && (best[j] === null || best[i].length + 1 < best[j].length)) {
          best[j] = [...best[i], piece];
        }
      }
    }
    return best[chars.length];
  }

  // -- learning

  // Collect furigana readings from raw subtitle lines (speaker labels included).
  learn(lines) {
    const found = [];
    for (const line of lines) {
      for (const m of line.matchAll(RUBY_RE)) {
        found.push([m[1], kata2hira(m[2]), line.slice(m.index + m[0].length)]);
      }
    }
    found.sort((a, b) => [...a[0]].length - [...b[0]].length);   // short runs first, so 虎杖 is known before 虎杖悠仁
    for (const [kanji, reading, after] of found) {
      if (isNamePosition(after)) {
        const target = this.rubyTarget(kanji, reading);
        if (!this.names.has(target)) this.names.set(target, reading);
      }
    }
  }

  // -- one line

  toRomaji(text, capitalizeFirst = true) {
    return this.toRomajiWords(text, capitalizeFirst).text;
  }

  // The romaji for one line, plus where each Japanese word ended up in it:
  // { text, spans: [[start, end, word]] } with word as made by wordInfo().
  toRomajiWords(text, capitalizeFirst = true) {
    // Names (and a few fixed words) are swapped for placeholders like "Zqxaab" so the
    // romanizer treats each as one word; their romaji is put back in at the end.
    // Each placeholder also remembers the Japanese it stands for.
    const slots = new Map();
    const addSlot = (romaji, word) => {
      const key = placeholder(slots.size);
      slots.set(key.toLowerCase(), { romaji, word });
      return key;
    };
    const after = (match, offset, string) => string.slice(offset + match.length);

    // 1. furigana written in this line
    text = text.replace(RUBY_RE, (m, kanji, kana, offset, string) => {
      const reading = kata2hira(kana);
      const target = this.rubyTarget(kanji, reading);
      const prefix = kanji.slice(0, kanji.length - target.length);
      if (isNamePosition(after(m, offset, string))) {
        return prefix + addSlot(this.nameRomaji(target, reading), { s: target, k: reading, name: true });
      }
      if (this.dictReading(target) === reading) return kanji;
      return prefix + reading;                     // slang/inflected reading, this spot only
    });

    // 2. names learned earlier that appear here without furigana
    text = text.replace(KANJI_RUN_RE, (run, offset, string) => {
      if (!isNamePosition(after(run, offset, string))) return run;
      const [pieces, title] = this.splitIntoNames(run);
      if (!pieces.length) return run;
      return pieces.map((p) => {
        const reading = this.names.get(p);
        return addSlot(this.nameRomaji(p, reading), { s: p, k: reading, name: true });
      }).join("") + title;
    });

    // 3. known dictionary mistakes, and gasps like はっ / ぐはっ
    for (const [word, kana] of Object.entries(READING_FIXES)) text = text.replaceAll(word, kana);
    for (const [word, roma] of Object.entries(ROMAJI_FIXES)) {
      const re = new RegExp(`(?<![${KANJI}${KANA}])${word}`, "gu");
      text = text.replace(re, (m, offset, string) =>
        (isNamePosition(after(m, offset, string)) ? addSlot(roma, { s: m, k: kata2hira(m) }) : m));
    }
    text = text.replace(INTERJECTION_RE, (m, kana) =>
      addSlot(this.katsu.mapKana(kata2hira(kana)), { s: m, k: kata2hira(m), p: "感動詞" }));
    // keep placeholders from running into each other or into English letters
    text = text.replace(/(?<=[A-Za-z0-9])(?=Zqx[a-z]{3})|(?<=Zqx[a-z]{3})(?=[A-Za-z0-9])/g, " ");

    // 4. tidy symbols that confuse the romanizer
    text = text.replaceAll("―", " ").replaceAll("—", " ")
      .replaceAll("“", "「").replaceAll("”", "」")
      .replaceAll("・", " ").replaceAll("･", " ")
      .replaceAll("〜", "~");
    text = text.replace(TRAILING_SOKUON_RE, "");
    text = text.replace(/\s+/gu, " ").trim();
    if (!text) return { text: "", spans: [] };

    // 5. romanize, then put the names back in
    const unslot = (s) => s.replace(PLACEHOLDER_RE, (m) => slots.get(m.toLowerCase())?.romaji ?? m);
    const done = this.katsu.romajiDetailed(text, capitalizeFirst);
    let out = unslot(done.text);
    out = out.replace(/\s+([!?.,~」)])/gu, "$1");
    out = out.replace(/\s+/gu, " ").trim();
    out = out.replace(/([!?]\s+)([a-z])/g, (m, a, b) => a + b.toUpperCase());
    if (capitalizeFirst) out = capitalize(out);

    // 6. find each word's romaji in the finished line. The steps above only change spaces and
    // capital letters, so the words appear in order with nothing but spaces between them.
    const spans = [];
    const lower = out.toLowerCase();
    let cursor = 0;
    done.words.forEach((word, i) => {
      const roma = unslot(done.tokens[i].surface).toLowerCase();
      if (!roma) return;
      const at = lower.indexOf(roma, cursor);
      if (at < 0 || lower.slice(cursor, at).trim()) return;
      cursor = at + roma.length;
      const slot = slots.get(word.surface.toLowerCase());
      const info = slot ? slot.word : wordInfo(word);
      if (info) spans.push([at, cursor, info]);
    });
    return { text: out, spans };
  }

  // -- one file

  convert(cues) {
    const result = [];
    let continues = false;                               // previous cue ended mid-sentence with ―
    for (const cue of mergeRepeats(cues)) {
      let position = "";
      const parts = [];                                  // [japanese text, starts a new speaker turn]
      for (const raw of cue.lines) {
        let line = raw.trim();
        const pos = POSITION_RE.exec(line);
        if (pos) {
          position = position || pos[0];
          line = line.replace(new RegExp(POSITION_RE.source, "g"), "");
        }
        line = line.replace(HTML_TAG_RE, "").trim();
        const newTurn = LEADING_PAREN_RE.test(line);
        const body = line.replace(PAREN_RE, "").trim();
        if (!body || MUSIC_ONLY_RE.test(body)) continue;
        parts.push([body, newTurn]);
      }
      if (!parts.length) continue;

      const dialogue = parts.slice(1).some(([, turn]) => turn);
      const lines = [];
      const spans = [];                                  // per line, where each word's romaji is
      parts.forEach(([body, turn], i) => {
        const cap = i === 0 ? !continues : turn || SENTENCE_END.some((e) => parts[i - 1][0].endsWith(e));
        let { text: romaji, spans: lineSpans } = this.toRomajiWords(body, cap);
        if (!romaji) return;
        if (dialogue && (i === 0 || turn)) {
          romaji = "- " + romaji;
          lineSpans = lineSpans.map(([a, b, w]) => [a + 2, b + 2, w]);
        }
        lines.push(romaji);
        spans.push(lineSpans);
      });
      const lastBody = parts[parts.length - 1][0];
      continues = lastBody.endsWith("―") || lastBody.endsWith("—");
      if (lines.length) {
        // `words` is for the video page (click a word to look it up); it describes `lines`
        // as they are before the position tag goes on, and isn't written to the .srt.
        const japanese = parts.map(([body]) => body.replace(RUBY_RE, "$1")).join("\n");
        const words = { lines: [...lines], spans, japanese };
        lines[0] = position + lines[0];
        result.push({ start: cue.start, end: cue.end, lines, words });
      }
    }
    return result;
  }
}

// Netflix splits a line into several back-to-back cues when other speech overlaps it.
// Join cues with the same text whose times touch or overlap.
export function mergeRepeats(cues) {
  const merged = [];
  const lastWithText = new Map();
  for (const cue of cues) {
    const key = cue.lines.map((line) => line.trim()).join("\n");
    const prev = lastWithText.get(key);
    if (prev && cue.start <= prev.end) {
      prev.end = Math.max(prev.end, cue.end);
      continue;
    }
    const copy = { start: cue.start, end: cue.end, lines: cue.lines };
    merged.push(copy);
    lastWithText.set(key, copy);
  }
  merged.sort((a, b) => a.start - b.start || a.end - b.end);
  return merged;
}

// What the video page needs to look a word up: what was written (s), the reading as said
// here (k), the part of speech (p), the dictionary form (b) and its reading (bk), and UniDic's
// lemma (l, lk) when that is spelled differently (帰る's lemma is 返る). Fields equal to the
// written word are left out. Null for punctuation and anything that isn't Japanese.
export function wordInfo(word) {
  if (!JAPANESE_RE.test(word.surface) || word.feature.pos1 === "補助記号") return null;
  const f = word.feature;
  const info = { s: word.surface };
  if (f.kana) info.k = kata2hira(f.kana);
  if (f.pos1) info.p = f.pos1;
  const base = f.base || word.surface;
  if (base !== word.surface) info.b = base;
  if (f.baseKana && kata2hira(f.baseKana) !== info.k) info.bk = kata2hira(f.baseKana);
  const lemma = (f.lemma || "").split("-")[0];       // UniDic adds the source word to loanwords: パン-pao
  if (lemma && lemma !== base) {
    info.l = lemma;
    if (f.lemmaKana) info.lk = kata2hira(f.lemmaKana);
  }
  return info;
}

// Lines in the output that still contain Japanese the dictionary couldn't read.
export function leftovers(cues) {
  const out = [];
  cues.forEach((cue, n) => {
    for (const line of cue.lines) if (JAPANESE_RE.test(line)) out.push([n + 1, line]);
  });
  return out;
}

export { pyTitle };
