// Splits Japanese text into dictionary words with Lindera (UniDic), and gives each word the
// same fields the Python script reads from fugashi: surface, isUnk, whiteSpace, charType and
// feature.{pos1, pos2, lemma, pron, kana}.
//
// Lindera's UniDic has no "kana" column (the written reading, e.g. キョウ for 今日, where the
// pronunciation column says キョー), so it is rebuilt from the pronunciation and the lemma
// reading, with KANA_FIXES covering the words where that guess is wrong.

import { KANA_FIXES } from "./kana_fixes.js";

const KATAKANA_ONLY = /^[ァ-ヺー]+$/;
const ROW = {};
for (const [vowel, chars] of Object.entries({
  ア: "アカガサザタダナハバパマヤラワァャ",
  イ: "イキギシジチヂニヒビピミリィ",
  ウ: "ウクグスズツヅヌフブプムユルゥュヴ",
  エ: "エケゲセゼテデネヘベペメレェ",
  オ: "オコゴソゾトドノホボポモヨロヲォョ",
})) {
  for (const c of chars) ROW[c] = vowel;
}
const LONG = { ア: "ア", イ: "イ", ウ: "ウ", エ: "イ", オ: "ウ" };
const SWAPS = new Set(["ズヅ", "ジヂ", "オヲ", "ワハ", "エヘ"]);

export function hira2kata(text) {
  let out = "";
  for (const c of text) out += c >= "ぁ" && c <= "ゖ" ? String.fromCharCode(c.charCodeAt(0) + 0x60) : c;
  return out;
}

// The written kana for a dictionary word (UniDic's "kana" column).
export function readingKana(orth, pron, lForm) {
  const fixed = KANA_FIXES[`${orth}\t${pron}\t${lForm}`];
  if (fixed !== undefined) return fixed;
  const asKatakana = hira2kata(orth);
  if (KATAKANA_ONLY.test(asKatakana)) return asKatakana;
  if (!pron) return pron;
  const out = [...pron];
  const lemma = [...lForm];
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    const l = i < lemma.length && lemma.slice(0, i).join("") === out.slice(0, i).join("") ? lemma[i] : null;
    if (c === "ー") {
      if (l && l !== "ー") out[i] = l;
      else if (i > 0 && ROW[out[i - 1]]) out[i] = LONG[ROW[out[i - 1]]];
    } else if (l && c !== l && SWAPS.has(c + l)) {
      out[i] = l;
    }
  }
  return out.join("");
}

// MeCab character classes that cutlet looks at (see char.def).
export const CHAR_ALPHA = 5;
export const CHAR_HIRAGANA = 6;
export const CHAR_KATAKANA = 7;

function charType(surface) {
  const c = surface[0] || "";
  if (/[ぁ-ゖ]/.test(c)) return CHAR_HIRAGANA;
  if (/[ァ-ヺー]/.test(c)) return CHAR_KATAKANA;
  if (/[A-Za-z]/.test(c)) return CHAR_ALPHA;
  return 0;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Wraps a Lindera tokenizer (already built with the UniDic dictionary) in a function that
// works like fugashi's Tagger: tagger(text) -> list of words.
export function makeTagger(linderaTokenizer) {
  return function tagger(text) {
    const bytes = encoder.encode(text);
    let last = 0;
    const words = [];
    for (const token of linderaTokenizer.tokenize(text)) {
      const d = token.details;
      const isUnk = token.is_unknown;
      const field = (i) => (isUnk || d[i] === undefined || d[i] === "*" ? "" : d[i]);
      const pron = field(9);
      const word = {
        surface: token.surface,
        isUnk,
        whiteSpace: decoder.decode(bytes.subarray(last, token.byte_start)),
        charType: charType(token.surface),
        feature: {
          pos1: d[0] || "",
          pos2: d[1] || "",
          lemma: field(7),
          // For looking words up: the dictionary form as usually written (帰っ -> 帰る; lemma
          // can be a variant, 返る) and its reading, plus the lemma's reading.
          base: field(10),
          baseKana: isUnk ? "" : readingKana(field(10), field(11), field(6)),
          lemmaKana: field(6),
          pron,
          kana: isUnk ? "" : readingKana(field(8), pron, field(6)),
        },
      };
      last = token.byte_end;
      words.push(word);
    }
    return words;
  };
}
