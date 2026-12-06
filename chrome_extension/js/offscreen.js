// Plays Google Translate's Japanese voice for a word or line. background.js opens this page
// when the video page has no Japanese voice built in, and sends it the text to say.

let audio = null;

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "romaji-play") return false;
  play(message.text).then(
    () => reply({ ok: true }),
    (err) => reply({ ok: false, message: String(err?.message || err) })
  );
  return true;
});

function play(text) {
  if (audio) audio.pause();
  const url = "https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=ja&q=" +
    encodeURIComponent(text.slice(0, 200));
  audio = new Audio(url);
  return new Promise((resolve, reject) => {
    audio.onended = resolve;
    audio.onerror = () => reject(new Error("couldn't load the voice (are you online?)"));
    audio.play().catch(reject);
  });
}
