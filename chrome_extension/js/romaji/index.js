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
    cuesIn: cues.length,
    cuesOut: out.length,
    names: [...romanizer.names].map(([kanji, reading]) => [kanji, reading, romanizer.nameRomaji(kanji, reading)]),
    leftovers: leftovers(out),
  };
}
