"""Builds the extension's offline English dictionary (chrome_extension/dict/) from JMdict.

Two sources work, both free and made from Jim Breen's JMdict (CC BY-SA 4.0, EDRDG):

  * jmdict-simplified's English JSON, e.g. jmdict-eng-3.6.1.json
    (https://github.com/scriptin/jmdict-simplified/releases), updated every week:
        python tools/build_dictionary.py jmdict-eng-3.6.1.json
  * jamdict-data's SQLite database (pip download jamdict-data, then unpack jamdict.db.xz):
        python tools/build_dictionary.py jamdict.db

Output, read by chrome_extension/js/dictionary.js:
  dict/index-NN.json    {word: [entry ids]} for every kanji and kana spelling. Kana is stored
                        as hiragana. The file a word lives in is fnv1a(word) % INDEX_FILES.
  dict/entries-NNN.json entries ENTRIES_PER_FILE at a time; entry id N is in file N // ENTRIES_PER_FILE.
  dict/info.json        source, date and the two numbers above.

Each entry is {"k": [kanji spellings], "r": [readings], "f": rank, "s": [senses], "x": [rare
kanji spellings, only if there are any]} where a sense
is [[parts of speech], [English glosses], [notes]] and a lower rank means a more common word.
"""

import json
import os
import re
import sqlite3
import sys
from datetime import date

INDEX_FILES = 64
ENTRIES_PER_FILE = 2000
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "chrome_extension", "dict")

# ---------------------------------------------------------------- labels

def pos_label(text):
    """A short part-of-speech label from JMdict's long description."""
    t = text.strip()
    rules = [
        (r"^Godan verb", "godan verb"),
        (r"^Ichidan verb", "ichidan verb"),
        (r"^Kuru verb", "kuru verb"),
        (r"suru", "suru verb"),
        (r"^(Nidan|Yodan) verb|^irregular (ru|nu) verb|^su verb", "archaic verb"),
        (r"^transitive verb", "transitive"),
        (r"^intransitive verb", "intransitive"),
        (r"^verb unspecified", "verb"),
        (r"^noun \(common\)", "noun"),
        (r"^noun, used as a suffix", "suffix"),
        (r"^noun, used as a prefix", "prefix"),
        (r"^noun \(temporal\)", "noun"),
        (r"^nouns which may take the genitive case particle 'no'", "no-adjective"),
        (r"^noun or verb acting prenominally", "prenominal"),
        (r"^adjectival nouns", "na-adjective"),
        (r"^archaic/formal form of na-adjective", "na-adjective"),
        (r"^adjective \(keiyoushi\)", "i-adjective"),
        (r"^'(ku|shiku)' adjective", "archaic adjective"),
        (r"^'taru' adjective", "taru-adjective"),
        (r"^auxiliary adjective", "auxiliary adjective"),
        (r"^auxiliary verb", "auxiliary verb"),
        (r"^auxiliary", "auxiliary"),
        (r"^adverb taking the 'to' particle", "to-adverb"),
        (r"^adverb", "adverb"),
        (r"^expressions", "expression"),
        (r"^interjection", "interjection"),
        (r"^pre-noun adjectival", "pre-noun adjectival"),
        (r"^conjunction", "conjunction"),
        (r"^particle", "particle"),
        (r"^pronoun", "pronoun"),
        (r"^counter", "counter"),
        (r"^copula", "copula"),
        (r"^numeric", "number"),
        (r"^prefix", "prefix"),
        (r"^suffix", "suffix"),
        (r"^unclassified", ""),
    ]
    for pattern, label in rules:
        if re.search(pattern, t):
            return label
    return re.sub(r"\s*\(.*?\)", "", t)


MISC = {
    "word usually written using kana alone": "usually kana",
    "abbreviation": "abbreviation",
    "archaism": "archaic",
    "yojijukugo": "four-kanji idiom",
    "obscure term": "obscure",
    "onomatopoeic or mimetic word": "onomatopoeia",
    "colloquialism": "colloquial",
    "slang": "slang",
    "idiomatic expression": "idiom",
    "proverb": "proverb",
    "honorific or respectful (sonkeigo) language": "honorific",
    "obsolete term": "obsolete",
    "derogatory": "derogatory",
    "polite (teineigo) language": "polite",
    "humble (kenjougo) language": "humble",
    "sensitive": "sensitive",
    "historical term": "historical",
    "jocular, humorous term": "humorous",
    "vulgar expression or word": "vulgar",
    "familiar language": "familiar",
    "children's language": "children's language",
    "Internet slang": "internet slang",
    "dated term": "dated",
    "literary or formal term": "formal",
    "female term or language": "feminine",
    "male term or language": "masculine",
    "poetical term": "poetic",
    "manga slang": "manga slang",
    "rare": "rare",
}

COMMON_TAGS = {"news1", "ichi1", "spec1", "spec2", "gai1"}


def rank(priorities):
    """Lower is more common: nf01..nf48 from the newspaper counts, else 30 for common words, else 60."""
    best = 60
    for p in priorities:
        m = re.fullmatch(r"nf(\d\d)", p)
        if m:
            best = min(best, int(m.group(1)))
        elif p in COMMON_TAGS:
            best = min(best, 30)
    return best


def hiragana(text):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def fnv1a(text):
    h = 0x811C9DC5
    for c in text:
        h ^= ord(c)
        h = (h * 0x01000193) & 0xFFFFFFFF
    return h


# ---------------------------------------------------------------- sources
# Each yields (kanji, kana, senses, priorities) where kanji/kana are [(text, irregular)] and
# senses are [(pos descriptions, glosses, misc descriptions, info)].

IRREGULAR = re.compile(r"irregular|out-dated|obsolete|search-only|rarely used", re.I)


def from_jamdict(path):
    db = sqlite3.connect(path)
    q = lambda sql, *a: db.execute(sql, a).fetchall()

    def grouped(sql):
        out = {}
        for key, value in q(sql):
            out.setdefault(key, []).append(value)
        return out

    kanji = grouped("SELECT idseq, ID || char(9) || text FROM Kanji ORDER BY ID")
    kana = grouped("SELECT idseq, ID || char(9) || text FROM Kana ORDER BY ID")
    kji, kjp = grouped("SELECT kid, text FROM KJI"), grouped("SELECT kid, text FROM KJP")
    kni, knp = grouped("SELECT kid, text FROM KNI"), grouped("SELECT kid, text FROM KNP")
    senses = grouped("SELECT idseq, ID FROM Sense ORDER BY ID")
    pos, misc = grouped("SELECT sid, text FROM pos"), grouped("SELECT sid, text FROM misc")
    info = grouped("SELECT sid, text FROM SenseInfo")
    gloss = grouped("SELECT sid, text FROM SenseGloss WHERE lang = 'eng'")

    for (idseq,) in q("SELECT idseq FROM Entry ORDER BY idseq"):
        ks, rs, prio = [], [], []
        for row in kanji.get(idseq, []):
            kid, text = row.split("\t", 1)
            ks.append((text, any(IRREGULAR.search(t) for t in kji.get(int(kid), []))))
            prio += kjp.get(int(kid), [])
        for row in kana.get(idseq, []):
            kid, text = row.split("\t", 1)
            rs.append((text, any(IRREGULAR.search(t) for t in kni.get(int(kid), []))))
            prio += knp.get(int(kid), [])
        ss = [(pos.get(s, []), gloss.get(s, []), misc.get(s, []), info.get(s, [])) for s in senses.get(idseq, [])]
        yield ks, rs, ss, prio


def from_simplified(path):
    with open(path, encoding="utf-8") as f:
        data = json.load(f)
    tags = data.get("tags", {})
    name = lambda code: tags.get(code, code)
    for word in data["words"]:
        ks, rs, prio = [], [], []
        for k in word.get("kanji", []):
            ks.append((k["text"], any(IRREGULAR.search(name(t)) for t in k.get("tags", []))))
            if k.get("common"):
                prio.append("news1")
        for r in word.get("kana", []):
            rs.append((r["text"], any(IRREGULAR.search(name(t)) for t in r.get("tags", []))))
            if r.get("common"):
                prio.append("news1")
        ss = []
        for s in word.get("sense", []):
            glosses = [g["text"] for g in s.get("gloss", []) if g.get("lang", "eng") == "eng"]
            ss.append(([name(p) for p in s.get("partOfSpeech", [])], glosses,
                       [name(m) for m in s.get("misc", [])], list(s.get("info", []))))
        yield ks, rs, ss, prio


# ---------------------------------------------------------------- build

def build(path):
    source = from_jamdict(path) if path.endswith(".db") else from_simplified(path)
    entries, index = [], {}
    for ks, rs, ss, prio in source:
        senses, last_pos = [], []
        for pos, glosses, misc, info in ss:
            if not glosses:
                continue
            labels = [pos_label(p) for p in pos] or last_pos      # JMdict lets a sense reuse the one before's
            last_pos = labels
            notes = [MISC.get(m, m) for m in misc] + info
            senses.append([[l for l in dict.fromkeys(labels) if l], glosses, notes])
        if not senses:
            continue
        n = len(entries)
        e = {
            "k": [t for t, odd in ks if not odd] or [t for t, _ in ks][:1],
            "r": [t for t, odd in rs if not odd] or [t for t, _ in rs][:1],
            "f": rank(prio),
            "s": senses,
        }
        rare = [t for t, _ in ks if t not in e["k"]]
        if rare:
            e["x"] = rare                       # rare or irregular kanji spellings, not shown
        entries.append(e)
        for text, _ in ks:
            index.setdefault(text, []).append(n)
        for text, _ in rs:
            key = hiragana(text)
            if n not in index.setdefault(key, []):
                index[key].append(n)

    os.makedirs(OUT, exist_ok=True)
    for name in os.listdir(OUT):
        if name.endswith(".json"):
            os.remove(os.path.join(OUT, name))

    def write(name, value):
        with open(os.path.join(OUT, name), "w", encoding="utf-8") as f:
            json.dump(value, f, ensure_ascii=False, separators=(",", ":"))

    shards = [{} for _ in range(INDEX_FILES)]
    for key, ids in index.items():
        shards[fnv1a(key) % INDEX_FILES][key] = ids
    for i, shard in enumerate(shards):
        write(f"index-{i:02d}.json", shard)
    for start in range(0, len(entries), ENTRIES_PER_FILE):
        write(f"entries-{start // ENTRIES_PER_FILE:03d}.json", entries[start:start + ENTRIES_PER_FILE])
    write("info.json", {
        "source": os.path.basename(path),
        "built": date.today().isoformat(),
        "entries": len(entries),
        "indexFiles": INDEX_FILES,
        "entriesPerFile": ENTRIES_PER_FILE,
        "license": "JMdict, (C) the Electronic Dictionary Research and Development Group, CC BY-SA 4.0. "
                   "https://www.edrdg.org/edrdg/licence.html",
    })
    print(f"{len(entries)} entries, {len(index)} spellings -> {os.path.normpath(OUT)}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    build(sys.argv[1])
