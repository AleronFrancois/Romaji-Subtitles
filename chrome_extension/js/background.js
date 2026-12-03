// Converts Japanese .srt files to romaji. This runs here rather than in the popup because
// Chrome can close the popup while the dictionary is still loading, which would stop the
// conversion part way. The popup only sends the file's text and watches storage for the result.

import { convertJapaneseSrt } from "./romaji/index.js";
import "./srt.js";                    // sets globalThis.parseSrt

// A fresh worker can't be part way through a conversion, so clear any left over from one
// that was stopped.
chrome.storage.local.set({ converting: null });

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "romaji-convert") return false;
  convert(message.name, message.text).then(reply);
  return true;                        // keeps the worker alive until the reply is sent
});

async function convert(fileName, text) {
  await chrome.storage.local.set({ converting: fileName, convertError: null });
  try {
    const result = await convertJapaneseSrt(text);
    const name = fileName.replace(/(\.romaji)?\.srt$/i, "") + ".romaji.srt";
    const cues = globalThis.parseSrt(result.srt);
    if (!cues.length) throw new Error("no subtitle lines came out of the conversion");
    if (result.leftovers.length) {
      console.warn("Lines that still contain Japanese the dictionary couldn't read:", result.leftovers);
    }
    await chrome.storage.local.set({ subs: { name, cues }, lastRomaji: { name, srt: result.srt }, converting: null });
    return { ok: true };
  } catch (err) {
    console.error(err);
    const message = String(err?.message || err);
    await chrome.storage.local.set({ converting: null, convertError: { name: fileName, message } });
    return { ok: false, message };
  }
}
