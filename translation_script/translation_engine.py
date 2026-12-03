#!/usr/bin/env python3
"""
srt_to_romaji.py - Turn Japanese subtitle files (.srt) into romaji subtitles.

Built for Netflix-style Japanese closed captions (ja[cc]), where a line like
    （五条(ごじょう)）おはよう
becomes
    Ohayou

What it does
  * Keeps every timestamp exactly as it was, so the output drops straight into a player.
  * Removes speaker labels （五条）, sound cues （足音）, and music-only lines ♪～.
  * Uses the furigana Netflix puts in brackets, 伏黒(ふしぐろ), as the reading, and remembers
    names so later lines without furigana are read the same way ("Fushiguro", not "Fuku kuro").
    When you convert several files in one run, names learned in one episode are used in all of them.
  * Marks a cue with two different speakers using "- " like normal subtitles.
  * Joins back-to-back duplicate cues that Netflix splits around overlapping speech.

Setup
  pip install cutlet fugashi unidic-lite

Usage
  python srt_to_romaji.py episode01.srt                  # writes episode01.romaji.srt next to it
  python srt_to_romaji.py season1_folder/ -o romaji/     # converts every .srt in the folder
  python srt_to_romaji.py ep01.srt --readings names.json # extra readings, e.g. {"釘崎": "くぎさき"}
"""

import argparse
import json
import re
import sys
from dataclasses import dataclass
from pathlib import Path

try:
    import cutlet
except ImportError:
    sys.exit("Missing libraries. Run:  pip install cutlet fugashi unidic-lite")


# ---------------------------------------------------------------- patterns

KANJI = "㐀-䶿一-鿿豈-﫿々〆ヶ"
KANA = "ぁ-ゖァ-ヺー"
RUBY_RE = re.compile(rf"([{KANJI}]+)\(([{KANA}]+)\)")       # 伏黒(ふしぐろ)
KANJI_RUN_RE = re.compile(rf"[{KANJI}]+")
JAPANESE_RE = re.compile(rf"[{KANJI}{KANA}]")
HIRAGANA_RE = re.compile("[ぁ-ゖ]")
PAREN_RE = re.compile(r"（[^（）]*）")                    # full-width brackets: speakers and sound cues
LEADING_PAREN_RE = re.compile(r"^（[^（）]*）")
HTML_TAG_RE = re.compile(r"<[^>]+>")
POSITION_RE = re.compile(r"\{\\an\d\}")
TIME_RE = re.compile(r"(\d+):(\d{2}):(\d{2})[,.](\d{3})")
MUSIC_ONLY_RE = re.compile(r"^[♪♫～〜~\s]*$")
# A small っ before a space, punctuation or the end is a cut-off sound (あっ, はっ), not a double consonant.
TRAILING_SOKUON_RE = re.compile(r"[っッ]+(?=[\s、。！？!?…‥・,.「」]|$)")
PLACEHOLDER_RE = re.compile(r"zqx[a-z]{3}", re.IGNORECASE)
SENTENCE_END = ("。", "！", "？", "!", "?")

# Hiragana that can come straight after a name. If furigana is followed by any other hiragana,
# it is the rest of an inflected word (面白(おもしれ)え, 悪(わり)い), so that reading is used
# only in that spot and is not remembered as a name.
NAME_FOLLOWERS = ("の", "は", "が", "を", "に", "と", "も", "で", "へ", "や", "よ", "ね", "か",
                  "さん", "くん", "ちゃん", "さま", "たち", "って", "から", "まで", "より",
                  "だ", "です", "じゃ")
HONORIFICS = {"さん", "くん", "君", "ちゃん", "様", "さま", "殿", "氏"}
NAME_TITLES = ("先輩", "先生", "君", "様", "殿", "氏", "達")    # 悠仁君 -> name + 君

# ---- Fix tables. The dictionary is right most of the time; add to these when you spot a mistake.
# Words whose reading the dictionary gets wrong in casual dialogue: text -> same text with the reading in hiragana.
READING_FIXES = {
    "正しく": "ただしく",      # dictionary says "masashiku"
    "気に入": "気にい",        # dictionary says "ki ni hai(tte)"
    "呪霊": "じゅれい",        # dictionary says "shu rei"
}
# Words the dictionary chops up badly: text -> romaji to use as-is (only when it starts a word).
ROMAJI_FIXES = {"なおさら": "naosara", "ああ": "aa", "うっす": "ussu", "ウッス": "ussu", "おっす": "ossu"}
# Single words that should always be romanized a certain way.
WORD_EXCEPTIONS = {"私": "watashi"}       # dictionary prefers the formal "watakushi"

# A short burst of kana ending in っ on its own (はっ, ぐはっ, クソッ) is a gasp or grunt.
INTERJECTION_RE = re.compile(rf"(?<![{KANJI}{KANA}])([{KANA}]{{1,4}})[っッ](?![{KANJI}{KANA}])")
HIRAGANA_ONLY_RE = re.compile("[ぁ-ゖー]+")


# ---------------------------------------------------------------- SRT reading/writing

@dataclass
class Cue:
    start: int          # milliseconds
    end: int
    lines: list


def parse_time(text):
    m = TIME_RE.search(text)
    if not m:
        return None
    h, mi, s, ms = map(int, m.groups())
    return ((h * 60 + mi) * 60 + s) * 1000 + ms


def format_time(ms):
    h, rest = divmod(ms, 3_600_000)
    m, rest = divmod(rest, 60_000)
    s, ms = divmod(rest, 1000)
    return f"{h:02}:{m:02}:{s:02},{ms:03}"


def read_srt(path):
    text = Path(path).read_text(encoding="utf-8-sig")
    text = text.replace("\r\n", "\n").replace("\r", "\n").strip()
    cues = []
    for block in re.split(r"\n\s*\n", text):
        lines = block.split("\n")
        for i, line in enumerate(lines):
            if "-->" in line:
                start, end = (parse_time(part) for part in line.split("-->", 1))
                if start is not None and end is not None:
                    cues.append(Cue(start, end, lines[i + 1:]))
                break
    return cues


def write_srt(path, cues):
    blocks = []
    for n, cue in enumerate(cues, 1):
        blocks.append(f"{n}\n{format_time(cue.start)} --> {format_time(cue.end)}\n" + "\n".join(cue.lines))
    Path(path).write_text("\n\n".join(blocks) + "\n", encoding="utf-8")


# ---------------------------------------------------------------- helpers

def kata2hira(text):
    return "".join(chr(ord(c) - 0x60) if "ァ" <= c <= "ヶ" else c for c in text)


def capitalize(word):
    return word[:1].upper() + word[1:]


def is_name_position(after):
    """True if the text right after a kanji word looks like it follows a name, not an inflection."""
    if not after or not HIRAGANA_RE.match(after[0]):
        return True
    return after.startswith(NAME_FOLLOWERS)


def placeholder(n):
    a, rest = divmod(n, 676)
    b, c = divmod(rest, 26)
    return "Zqx" + "".join(chr(97 + x) for x in (a, b, c))


class SubtitleCutlet(cutlet.Cutlet):
    """cutlet with a few subtitle-friendly tweaks:
      * honorifics come out as Itadori-san instead of Itadorisan
      * a word ending in っ is joined to the next one (だっさー -> dassaa, not "das saa")
      * a space in the Japanese line is always kept as a space in the romaji
      * words written in hiragana aren't capitalized as if they were names"""

    def romaji_word(self, word):
        roma = super().romaji_word(word)
        if roma and word.feature.pos1 == "接尾辞" and word.surface in HONORIFICS:
            return "-" + roma
        return roma

    def romaji_tokens(self, words, capitalize=True, title=False):
        tokens = super().romaji_tokens(words, capitalize, title)
        for i, (word, token) in enumerate(zip(words, tokens)):
            if i + 1 < len(words):
                if word.surface.endswith(("っ", "ッ")):
                    token.space = False
                elif words[i + 1].white_space and token.surface:
                    token.space = True
            if i > 0 and word.feature.pos2 == "固有名詞" and HIRAGANA_ONLY_RE.fullmatch(word.surface):
                token.surface = token.surface.lower()
        return tokens


# ---------------------------------------------------------------- conversion

class Romanizer:
    def __init__(self):
        self.katsu = SubtitleCutlet(use_foreign_spelling=False, ensure_ascii=False)
        for word, roma in WORD_EXCEPTIONS.items():
            self.katsu.add_exception(word, roma)
        self.tagger = self.katsu.tagger
        self.names = {}          # kanji -> hiragana reading, applied everywhere
        self._readings = {}

    # -- dictionary helpers

    def dict_reading(self, text):
        """The reading the dictionary gives `text` on its own (hiragana), or None if it doesn't know."""
        if text not in self._readings:
            parts = []
            for w in self.tagger(text):
                if w.is_unk or not w.feature.kana:
                    parts = None
                    break
                parts.append(kata2hira(w.feature.kana))
            self._readings[text] = "".join(parts) if parts is not None else None
        return self._readings[text]

    def ruby_target(self, kanji, reading):
        """Netflix writes 虎杖悠仁(ゆうじ) when the furigana only covers 悠仁.
        Work out which trailing part of the kanji the reading belongs to."""
        if self.dict_reading(kanji) == reading:
            return kanji
        for i in range(len(kanji) - 1, 0, -1):              # a name we already know at the front
            known = self.names.get(kanji[:i])
            if known:
                return kanji if reading.startswith(known) else kanji[i:]
        for i in range(1, len(kanji)):                      # the dictionary reads a tail part this way
            if self.dict_reading(kanji[i:]) == reading:
                return kanji[i:]
        return kanji

    def name_romaji(self, kanji, reading):
        """Romaji for a name, keeping a space where the dictionary splits it into real words
        (両面宿儺 -> Ryoumen Sukuna) but not inside short names (残穢 -> Zan'e)."""
        words = [(w.surface, w.feature.kana, w.is_unk) for w in self.tagger(kanji)]
        parts = [reading]
        if (len(words) > 1 and all(kana and not unk and len(s) > 1 for s, kana, unk in words)
                and "".join(kata2hira(k) for _, k, _ in words) == reading):
            parts = [kata2hira(k) for _, k, _ in words]
        return " ".join(capitalize(self.katsu.map_kana(p)) for p in parts)

    def split_into_names(self, run):
        """Split a kanji run into known names plus an optional title:
        虎杖悠仁 -> ([虎杖, 悠仁], ""), 悠仁君 -> ([悠仁], "君"). ([], "") if it isn't made of names."""
        pieces = self._cover(run)
        if pieces:
            return pieces, ""
        for title in NAME_TITLES:
            if run.endswith(title) and len(run) > len(title):
                pieces = self._cover(run[:-len(title)])
                if pieces:
                    return pieces, title
        return [], ""

    def _cover(self, run):
        best = [None] * (len(run) + 1)
        best[0] = []
        for i in range(len(run)):
            if best[i] is None:
                continue
            for j in range(len(run), i, -1):
                piece = run[i:j]
                if piece in self.names and (best[j] is None or len(best[i]) + 1 < len(best[j])):
                    best[j] = best[i] + [piece]
        return best[-1]

    # -- learning

    def learn(self, lines):
        """Collect furigana readings from raw subtitle lines (speaker labels included)."""
        found = []
        for line in lines:
            for m in RUBY_RE.finditer(line):
                found.append((m.group(1), kata2hira(m.group(2)), line[m.end():]))
        found.sort(key=lambda f: len(f[0]))     # short runs first, so 虎杖 is known before 虎杖悠仁
        for kanji, reading, after in found:
            if is_name_position(after):
                self.names.setdefault(self.ruby_target(kanji, reading), reading)

    # -- one line

    def to_romaji(self, text, capitalize_first=True):
        # Names (and a few fixed words) are swapped for placeholders like "Zqxaab" so the
        # romanizer treats each as one word; their romaji is put back in at the end.
        slots = {}

        def add_slot(romaji):
            key = placeholder(len(slots))
            slots[key.lower()] = romaji
            return key

        # 1. furigana written in this line
        def replace_ruby(m):
            kanji, reading = m.group(1), kata2hira(m.group(2))
            target = self.ruby_target(kanji, reading)
            prefix = kanji[:len(kanji) - len(target)]
            if is_name_position(m.string[m.end():]):
                return prefix + add_slot(self.name_romaji(target, reading))
            if self.dict_reading(target) == reading:
                return kanji
            return prefix + reading                     # slang/inflected reading, this spot only

        text = RUBY_RE.sub(replace_ruby, text)

        # 2. names learned earlier that appear here without furigana
        def replace_known(m):
            run = m.group(0)
            if not is_name_position(m.string[m.end():]):
                return run
            pieces, title = self.split_into_names(run)
            if not pieces:
                return run
            return "".join(add_slot(self.name_romaji(p, self.names[p])) for p in pieces) + title

        text = KANJI_RUN_RE.sub(replace_known, text)

        # 3. known dictionary mistakes, and gasps like はっ / ぐはっ
        for word, kana in READING_FIXES.items():
            text = text.replace(word, kana)
        for word, roma in ROMAJI_FIXES.items():
            text = re.sub(rf"(?<![{KANJI}{KANA}]){word}",
                          lambda m, roma=roma: add_slot(roma) if is_name_position(m.string[m.end():]) else m.group(0),
                          text)
        text = INTERJECTION_RE.sub(lambda m: add_slot(self.katsu.map_kana(kata2hira(m.group(1)))), text)
        # keep placeholders from running into each other or into English letters
        text = re.sub(r"(?<=[A-Za-z0-9])(?=Zqx[a-z]{3})|(?<=Zqx[a-z]{3})(?=[A-Za-z0-9])", " ", text)

        # 4. tidy symbols that confuse the romanizer
        text = (text.replace("―", " ").replace("—", " ")
                    .replace("“", "「").replace("”", "」")
                    .replace("・", " ").replace("･", " ")
                    .replace("〜", "~"))
        text = TRAILING_SOKUON_RE.sub("", text)
        text = re.sub(r"\s+", " ", text).strip()
        if not text:
            return ""

        # 5. romanize, then put the names back in
        out = self.katsu.romaji(text, capitalize=capitalize_first)
        out = PLACEHOLDER_RE.sub(lambda m: slots.get(m.group(0).lower(), m.group(0)), out)
        out = re.sub(r"\s+([!?.,~」)])", r"\1", out)
        out = re.sub(r"\s+", " ", out).strip()
        out = re.sub(r"([!?]\s+)([a-z])", lambda m: m.group(1) + m.group(2).upper(), out)
        if capitalize_first:
            out = capitalize(out)
        return out

    # -- one file

    def convert(self, cues):
        result = []
        continues = False                               # previous cue ended mid-sentence with ―
        for cue in merge_repeats(cues):
            position = ""
            parts = []                                  # (japanese text, starts a new speaker turn)
            for raw in cue.lines:
                line = raw.strip()
                pos = POSITION_RE.search(line)
                if pos:
                    position = position or pos.group(0)
                    line = POSITION_RE.sub("", line)
                line = HTML_TAG_RE.sub("", line).strip()
                new_turn = bool(LEADING_PAREN_RE.match(line))
                body = PAREN_RE.sub("", line).strip()
                if not body or MUSIC_ONLY_RE.match(body):
                    continue
                parts.append((body, new_turn))
            if not parts:
                continue

            dialogue = any(turn for _, turn in parts[1:])
            lines = []
            for i, (body, turn) in enumerate(parts):
                if i == 0:
                    cap = not continues
                else:
                    cap = turn or parts[i - 1][0].endswith(SENTENCE_END)
                romaji = self.to_romaji(body, capitalize_first=cap)
                if not romaji:
                    continue
                if dialogue and (i == 0 or turn):
                    romaji = "- " + romaji
                lines.append(romaji)
            continues = parts[-1][0].endswith(("―", "—"))
            if lines:
                lines[0] = position + lines[0]
                result.append(Cue(cue.start, cue.end, lines))
        return result


def merge_repeats(cues):
    """Netflix splits a line into several back-to-back cues when other speech overlaps it.
    Join cues with the same text whose times touch or overlap."""
    merged, last_with_text = [], {}
    for cue in cues:
        key = "\n".join(line.strip() for line in cue.lines)
        prev = last_with_text.get(key)
        if prev is not None and cue.start <= prev.end:
            prev.end = max(prev.end, cue.end)
            continue
        new = Cue(cue.start, cue.end, cue.lines)
        merged.append(new)
        last_with_text[key] = new
    merged.sort(key=lambda c: (c.start, c.end))
    return merged


# ---------------------------------------------------------------- command line

def find_inputs(paths):
    files = []
    for p in map(Path, paths):
        if p.is_dir():
            files += sorted(f for f in p.glob("*.srt") if not f.name.endswith(".romaji.srt"))
        elif p.is_file():
            files.append(p)
        else:
            print(f"Not found: {p}", file=sys.stderr)
    return files


def main():
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")

    ap = argparse.ArgumentParser(description="Convert Japanese .srt subtitles to romaji .srt subtitles.")
    ap.add_argument("inputs", nargs="+", help=".srt files or folders of .srt files")
    ap.add_argument("-o", "--outdir", help="folder for the output (default: next to each input)")
    ap.add_argument("--readings", help='JSON file of extra readings, e.g. {"釘崎": "くぎさき"}')
    args = ap.parse_args()

    files = find_inputs(args.inputs)
    if not files:
        sys.exit("No .srt files to convert.")

    romanizer = Romanizer()
    parsed = {f: read_srt(f) for f in files}
    romanizer.learn(line for cues in parsed.values() for cue in cues for line in cue.lines)
    if args.readings:
        extra = json.loads(Path(args.readings).read_text(encoding="utf-8"))
        romanizer.names.update({k: kata2hira(v) for k, v in extra.items()})

    if romanizer.names:
        print("Names and readings used:")
        for kanji, reading in sorted(romanizer.names.items(), key=lambda kv: kv[1]):
            print(f"  {kanji} ({reading}) -> {romanizer.name_romaji(kanji, reading)}")

    outdir = Path(args.outdir) if args.outdir else None
    if outdir:
        outdir.mkdir(parents=True, exist_ok=True)

    for src, cues in parsed.items():
        out_cues = romanizer.convert(cues)
        stem = src.name[:-4] if src.name.lower().endswith(".srt") else src.name
        dest = (outdir or src.parent) / f"{stem}.romaji.srt"
        write_srt(dest, out_cues)
        print(f"\n{src.name}: {len(cues)} cues in, {len(out_cues)} cues out -> {dest}")

        leftovers = [(n, line) for n, c in enumerate(out_cues, 1) for line in c.lines if JAPANESE_RE.search(line)]
        if leftovers:
            print("  These lines still contain Japanese the dictionary couldn't read "
                  "(add readings with --readings):")
            for n, line in leftovers:
                print(f"    cue {n}: {line}")


if __name__ == "__main__":
    main()