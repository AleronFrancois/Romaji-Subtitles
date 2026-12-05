// Offline English dictionary (JMdict) for the words in the subtitles. The data in dict/ is made
// by tools/build_dictionary.py: index files say which entries a spelling belongs to, and entry
// files hold the entries. Only the files a lookup needs are read, so a lookup takes a few
// milliseconds and nothing loads until the first word is clicked.

let readJson = async (path) => (await fetch(chrome.runtime.getURL(path))).json();
const files = new Map();          // path -> Promise of its JSON, kept while the worker lives
let info = null;

// For testing outside Chrome.
export function setReader(reader) {
  readJson = reader;
  files.clear();
  info = null;
}

function load(path) {
  if (!files.has(path)) {
    const p = readJson(path);
    p.catch(() => files.delete(path));
    files.set(path, p);
  }
  return files.get(path);
}

async function getInfo() {
  if (!info) info = await load("dict/info.json");
  return info;
}

function fnv1a(text) {
  let h = 0x811c9dc5;
  for (const c of text) {
    h ^= c.codePointAt(0);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

const pad = (n, width) => String(n).padStart(width, "0");

export function hiragana(text) {
  let out = "";
  for (const c of text || "") out += c >= "ァ" && c <= "ヶ" ? String.fromCharCode(c.charCodeAt(0) - 0x60) : c;
  return out;
}

async function idsFor(spelling) {
  const { indexFiles } = await getInfo();
  const key = hiragana(spelling);
  const shard = await load(`dict/index-${pad(fnv1a(key) % indexFiles, 2)}.json`);
  // Kanji spellings are stored as written; kana ones as hiragana.
  return shard[spelling] || shard[key] || [];
}

async function entry(id) {
  const { entriesPerFile } = await getInfo();
  const block = await load(`dict/entries-${pad(Math.floor(id / entriesPerFile), 3)}.json`);
  return block[id % entriesPerFile];
}

// UniDic part of speech -> words that appear in JMdict's labels for the same kind of word.
const POS_MATCH = {
  名詞: ["noun", "suru verb", "no-adjective", "counter", "number"],
  代名詞: ["pronoun"],
  動詞: ["verb"],
  形容詞: ["i-adjective", "adjective"],
  形状詞: ["na-adjective", "taru-adjective"],
  副詞: ["adverb"],
  連体詞: ["pre-noun adjectival", "prenominal"],
  接続詞: ["conjunction"],
  感動詞: ["interjection", "expression"],
  助詞: ["particle", "conjunction"],
  助動詞: ["auxiliary", "copula", "suffix", "expression"],
  接尾辞: ["suffix", "counter"],
  接頭辞: ["prefix"],
};

const isKana = (text) => /^[ぁ-ゖァ-ヺー]+$/u.test(text);

// word: one entry of the subtitles' word list (see wordInfo in romaji/engine.js and pageCues
// in romaji/index.js). Returns up to `limit` dictionary entries, best match first.
export async function lookup(word, limit = 3) {
  const head = word.h || word.s;
  const base = word.b || head;
  const readings = [word.bk || word.k, word.lk].filter(Boolean).map(hiragana);
  if (isKana(base)) readings.push(hiragana(base));

  // Words joined in the romaji (da + kedo) may be a dictionary word together (だけど).
  // Not for verbs and adjectives, where the joined form is just the word conjugated (し + た).
  const together = word.h && !word.name && !["動詞", "形容詞"].includes(word.p) ? await idsFor(word.s) : [];

  // Then the dictionary form, the lemma, and the word as written. Names only by spelling,
  // as a name's sound alone finds unrelated words.
  let found = [];
  // さっさと is listed as さっさ, with と in its description.
  const withoutTo = word.p === "副詞" && /[とに]$/u.test(head) ? head.slice(0, -1) : null;
  for (const spelling of [base, word.l, head, withoutTo]) {
    if (!spelling) continue;
    found = await idsFor(spelling);
    if (found.length) break;
  }
  let bySound = false;
  if (!found.length && !together.length && !word.name) {
    for (const reading of new Set(readings)) {
      found = await idsFor(reading);
      if (found.length) {
        bySound = true;
        break;
      }
    }
  }

  const ids = [...new Set([...together, ...found])].slice(0, 60);
  if (!ids.length) return [];

  const wanted = POS_MATCH[word.p] || [];
  const spellings = [base, word.l, head].filter((s) => s && !isKana(s));
  const writtenInKana = isKana(head);
  const candidates = await Promise.all(ids.map(async (id) => {
    const e = await entry(id);
    const labels = e.s.flatMap((s) => s[0]);
    const kanaOnly = e.s.some((s) => s[2].includes("usually kana"));
    return {
      e,
      whole: together.includes(id),
      sound: !readings.length || e.r.some((r) => readings.includes(hiragana(r))),
      // Written in kana but its dictionary form has kanji (まま -> 儘): prefer that word.
      written: !spellings.length || spellings.some((s) => e.k.includes(s) || (e.x || []).includes(s)),
      pos: !wanted.length || labels.some((l) => wanted.some((w) => l.includes(w))),
      // A kana word found by sound shouldn't turn into a kanji word that only sounds the same.
      spelling: !(writtenInKana && bySound && e.k.length && !kanaOnly),
    };
  }));

  // Keep the candidates that fit best, in this order of importance.
  let keep = candidates;
  for (const test of ["whole", "sound", "written", "pos", "spelling"]) {
    const passing = keep.filter((c) => c[test]);
    if (passing.length) keep = passing;
  }
  keep.sort((a, b) => a.e.f - b.e.f);
  return keep.slice(0, limit).map(({ e }) => ({ kanji: e.k, readings: e.r, common: e.f <= 30, senses: e.s }));
}

export async function dictionaryInfo() {
  return getInfo();
}
