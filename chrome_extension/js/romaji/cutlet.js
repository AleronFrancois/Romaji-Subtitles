// A JavaScript port of the parts of cutlet (https://github.com/polm/cutlet) that the
// converter uses: Hepburn romaji with use_foreign_spelling=False and ensure_ascii=False.
// It keeps cutlet's quirks on purpose, so the output matches the Python script.

import { HEPBURN } from "./hepburn.js";
import { CHAR_ALPHA, CHAR_HIRAGANA, CHAR_KATAKANA } from "./tokenizer.js";

const SUTEGANA = "ゃゅょぁぃぅぇぉ";
const ODORI = "々〃ゝゞヽゞ";
const UNVOICED = "かきくけこさしすせそたちつてとはひふへほ";
const VOICED = "がぎぐげござじずぜぞだぢづでどばびぶべぼ";

const DEFAULT_EXCEPTIONS = {
  ホッピー: "Hoppy", 東京: "Tokyo", 大阪: "Osaka", 京都: "Kyoto",
  柔道: "judo", 弁当: "bento", ヒルズ: "hills", カービィ: "Kirby",
};

// jaconv.kata2hira
export function kata2hira(text) {
  let out = "";
  for (const c of text) {
    if (c >= "ァ" && c <= "ヶ") out += String.fromCharCode(c.charCodeAt(0) - 0x60);
    else if (c === "ヽ") out += "ゝ";
    else if (c === "ヾ") out += "ゞ";
    else out += c;
  }
  return out;
}

// Python's str.isascii / str.isdigit / str.title, which cutlet relies on.
export const isAscii = (s) => /^[\x00-\x7f]*$/.test(s);
const isDigit = (s) => s.length > 0 && /^\p{Nd}+$/u.test(s);
const isCased = (c) => c.toLowerCase() !== c.toUpperCase();
export function pyTitle(s) {
  let out = "";
  let prevCased = false;
  for (const c of s) {
    if (isCased(c)) {
      out += prevCased ? c.toLowerCase() : c.toUpperCase();
      prevCased = true;
    } else {
      out += c;
      prevCased = false;
    }
  }
  return out;
}

export class Cutlet {
  constructor(tagger) {
    this.tagger = tagger;
    this.table = { ...HEPBURN };
    this.exceptions = { ...DEFAULT_EXCEPTIONS };
  }

  addException(key, value) {
    this.exceptions[key] = value;
  }

  romaji(text, capitalize = true) {
    return this.romajiDetailed(text, capitalize).text;
  }

  // Like romaji(), but also returns the dictionary words and their romaji tokens
  // (words[i] became tokens[i]), so the caller can tell which word made which romaji.
  romajiDetailed(text, capitalize = true) {
    if (!text) return { text: "", words: [], tokens: [] };
    const words = this.tagger(text.normalize("NFKC"));
    const tokens = this.romajiTokens(words, capitalize);
    return { text: tokens.map((t) => t.surface + (t.space ? " " : "")).join("").trim(), words, tokens };
  }

  romajiTokens(words, capitalize = true) {
    const out = [];
    for (let wi = 0; wi < words.length; wi++) {
      const word = words[wi];
      const po = out.length ? out[out.length - 1] : null;
      const nw = wi < words.length - 1 ? words[wi + 1] : null;

      // possessive apostrophe
      if (word.surface === "'" && nw && nw.charType === CHAR_ALPHA && !nw.whiteSpace && !word.whiteSpace) {
        if (po) po.space = false;
        out.push({ surface: word.surface, space: false });
        continue;
      }

      let roma = this.romajiWord(word);
      if (roma && po && po.surface && po.surface.endsWith("っ")) {
        po.surface = po.surface.slice(0, -1) + roma[0];
      }
      if (word.feature.pos2 === "固有名詞") roma = pyTitle(roma);

      const tok = { surface: roma, space: false };
      if ("「『".includes(word.surface)) {
        if (po) po.space = true;
        out.push(tok);
        continue;
      }
      if ("([".includes(roma)) {          // like Python's `roma in "(["`, also true for ""
        if (po) po.space = true;
        out.push(tok);
        continue;
      }
      if (roma === "/") {
        out.push(tok);
        continue;
      }
      if (isAscii(word.surface) && nw && isAscii(nw.surface)) {
        out.push({ surface: word.surface, space: Boolean(nw.whiteSpace) });
        continue;
      }
      out.push(tok);

      if (word.feature.pos1 === "接頭辞") continue;
      if (nw && (nw.feature.pos1 === "補助記号" || nw.feature.pos1 === "接尾辞")) continue;
      if (nw && nw.surface === ",") continue;
      if (nw && "接続助詞".includes(nw.feature.pos2)) continue;   // cutlet tests `in "接続助詞"`
      if (isDigit(word.surface) && nw && isDigit(nw.surface)) continue;
      if (nw && ["動詞", "助動詞", "形容詞"].includes(word.feature.pos1)
          && nw.feature.pos1 === "助動詞" && nw.surface !== "です") continue;
      tok.space = true;
    }

    for (const tok of out) tok.surface = tok.surface.replaceAll("っ", "");
    if (capitalize && out.length && out[0].surface) {
      const s = out[0].surface;
      out[0].surface = s[0].toUpperCase() + s.slice(1);
    }
    return out;
  }

  romajiWord(word) {
    if (Object.hasOwn(this.exceptions, word.surface)) return this.exceptions[word.surface];
    if (isDigit(word.surface)) return word.surface;
    if (isAscii(word.surface)) return word.surface;
    if (word.surface === "€" || word.surface === "¥") return word.surface;

    if (word.isUnk) {
      if (word.charType === CHAR_HIRAGANA || word.charType === CHAR_KATAKANA) {
        return this.mapKana(kata2hira(word.surface));
      }
      return word.surface;
    }

    const f = word.feature;
    if (f.pos1 === "補助記号") return this.table[word.surface] ?? "";
    if (f.pos1 === "助詞" && f.pron === "ワ") return "wa";
    if (f.pos1 === "助詞" && f.pron === "エ") return "e";
    if (f.pos1 === "助詞" && (word.surface === "を" || word.surface === "ヲ")) return "o";   // Hepburn: the object particle is "o"
    if (f.kana) return this.mapKana(kata2hira(f.kana));
    return word.surface;
  }

  mapKana(kana) {
    const chars = [...kana];
    let out = "";
    for (let i = 0; i < chars.length; i++) {
      out += this.singleMapping(i > 0 ? chars[i - 1] : null, chars[i], i < chars.length - 1 ? chars[i + 1] : null);
    }
    return out;
  }

  singleMapping(pk, kk, nk) {
    const t = this.table;
    if (ODORI.includes(kk)) {
      if ("ゝヽ".includes(kk)) return pk || "";
      if ("ゞヾ".includes(kk)) {
        if (!pk) return "";
        const i = UNVOICED.indexOf(pk);
        return i >= 0 ? t[VOICED[i]] : "";
      }
      return "";
    }
    if (pk && t[pk + kk] !== undefined) return t[pk + kk];
    if (nk && t[kk + nk] !== undefined) return "";
    if (nk && SUTEGANA.includes(nk)) {
      if (kk === "っ") return "";
      return (t[kk] ?? kk).slice(0, -1) + t[nk];
    }
    if (SUTEGANA.includes(kk)) return "";
    if (kk === "ー") return pk && t[pk] !== undefined ? t[pk].slice(-1) : "-";
    if (kk === "っ") {
      if (!nk) return "っ";
      if (nk === "ち") return "t";
      if ("あいうえおっ".includes(nk)) return "-";
      return (t[nk] ?? nk)[0];
    }
    if (kk === "ん") return nk && "あいうえおやゆよ".includes(nk) ? "n'" : "n";
    return t[kk] ?? kk;      // cutlet would raise KeyError here; keep the character instead
  }
}
