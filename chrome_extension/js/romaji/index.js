// Entry point for the popup: turns the text of a Japanese .srt into romaji .srt text.
// Loaded with import() so the large dictionary only loads when a Japanese file is chosen.

import initLindera, { TokenizerBuilder } from "../../lib/lindera/lindera_wasm.js";
import { makeTagger } from "./tokenizer.js";
import { Romanizer, readSrt, writeSrt, leftovers } from "./engine.js";

let taggerPromise = null;

function loadTagger() {
  if (!taggerPromise) {
    taggerPromise = (async () => {
      await initLindera();
      const builder = new TokenizerBuilder();
      builder.setDictionary("embedded://unidic");
      builder.setMode("normal");
      return makeTagger(builder.build());
    })();
  }
  return taggerPromise;
}

export async function convertJapaneseSrt(text) {
  const tagger = await loadTagger();
  const romanizer = new Romanizer(tagger);
  const cues = readSrt(text);
  romanizer.learn(cues.flatMap((cue) => cue.lines));

  const out = romanizer.convert(cues);
  return {
    srt: writeSrt(out),
    ...pageCues(out),
    cuesIn: cues.length,
    cuesOut: out.length,
    names: [...romanizer.names].map(([kanji, reading]) => [kanji, reading, romanizer.nameRomaji(kanji, reading)]),
    leftovers: leftovers(out),
  };
}

// The subtitles in the form the video page uses: cues are [startSeconds, endSeconds, text, extra]
// where extra = { w: [[start, end, wordId]], ja: the Japanese line } and words[wordId] says what
// to look up when that part of the text is clicked. Words with nothing between them in the
// romaji (shi + teru, Itadori + -san) are one click, looked up by the main word.
const HELPERS = new Set(["助動詞", "助詞", "接尾辞", "接頭辞"]);

function pageCues(out) {
  const words = [];
  const ids = new Map();
  const idFor = (word) => {
    const key = JSON.stringify(word);
    if (!ids.has(key)) {
      ids.set(key, words.length);
      words.push(word);
    }
    return ids.get(key);
  };

  const cues = out.map((cue) => {
    const { lines, spans, japanese } = cue.words;
    const w = [];
    let offset = 0;
    lines.forEach((line, i) => {
      for (const group of groupTouching(spans[i])) {
        w.push([offset + group[0][0], offset + group[group.length - 1][1], idFor(joinWords(group.map((g) => g[2])))]);
      }
      offset += line.length + 1;                     // the "\n" between lines
    });
    return [cue.start / 1000, cue.end / 1000, lines.join("\n"), { w, ja: japanese }];
  });
  return { cues, words };
}

function groupTouching(spans) {
  const groups = [];
  for (const span of spans) {
    const last = groups[groups.length - 1];
    if (last && last[last.length - 1][1] === span[0]) last.push(span);
    else groups.push([span]);
  }
  return groups;
}

function joinWords(parts) {
  if (parts.length === 1) return parts[0];
  const head = parts.find((p) => p.name) || parts.find((p) => !HELPERS.has(p.p)) || parts[0];
  const word = { ...head, h: head.s, s: parts.map((p) => p.s).join("") };
  if (parts.every((p) => p.k)) word.k = parts.map((p) => p.k).join("");
  else delete word.k;
  return word;
}
