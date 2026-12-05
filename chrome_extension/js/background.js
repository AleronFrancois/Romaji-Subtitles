// Converts Japanese .srt files to romaji. This runs here rather than in the popup because
// Chrome can close the popup while the dictionary is still loading, which would stop the
// conversion part way. The popup only sends the file's text and watches storage for the result.

import { convertJapaneseSrt } from "./romaji/index.js";
import { lookup } from "./dictionary.js";

// A fresh worker can't be part way through a conversion, so clear any left over from one
// that was stopped.
chrome.storage.local.set({ converting: null });

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type === "romaji-convert") {
    convert(message.name, message.text).then(reply);
    return true;                      // keeps the worker alive until the reply is sent
  }
  // The video page asks for a clicked word's meaning (see dictionary.js).
  if (message?.type === "romaji-define") {
    lookup(message.word).then(
      (entries) => reply({ ok: true, entries }),
      (err) => reply({ ok: false, message: String(err?.message || err) })
    );
    return true;
  }
  return false;
});

async function convert(fileName, text) {
  await chrome.storage.local.set({ converting: fileName, convertError: null });
  try {
    const result = await convertJapaneseSrt(text);
    const name = fileName.replace(/(\.romaji)?\.srt$/i, "") + ".romaji.srt";
    // Cues carry which romaji came from which Japanese word, so words can be clicked on the video.
    const { cues, words } = result;
    if (!cues.length) throw new Error("no subtitle lines came out of the conversion");
    if (result.leftovers.length) {
      console.warn("Lines that still contain Japanese the dictionary couldn't read:", result.leftovers);
    }
    await chrome.storage.local.set({ subs: { name, cues, words }, lastRomaji: { name, srt: result.srt }, converting: null });
    return { ok: true };
  } catch (err) {
    console.error(err);
    const message = String(err?.message || err);
    await chrome.storage.local.set({ converting: null, convertError: { name: fileName, message } });
    return { ok: false, message };
  }
}
