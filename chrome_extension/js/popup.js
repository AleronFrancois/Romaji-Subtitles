const DEFAULTS = ROMAJI_DEFAULTS;     // from settings.js
let saved = { ...DEFAULTS };          // what the video is using now
let draft = null;                     // edits on the Subtitle settings screen, not applied yet
const $ = (id) => document.getElementById(id);

// When opened as a full tab, the link to open a tab isn't needed.
if (new URLSearchParams(location.search).has("tab")) {
  document.body.classList.add("in-tab");
}

chrome.storage.local.get(["subs", "settings"], (data) => {
  saved = { ...DEFAULTS, ...(data.settings || {}) };
  showSubs(data.subs);
  showMain();
});

// Keep the main screen in step with keyboard shortcuts used on the video page.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.settings) {
    saved = { ...DEFAULTS, ...(changes.settings.newValue || {}) };
    showMain();
    if (draft) showDraft();
  }
  if (changes.subs) showSubs(changes.subs.newValue);
});

// Make sure the open Netflix/Crunchyroll tab has a working copy of the page script.
ensurePageScript();

// ---------------------------------------------------------------- talking to the video tab

const VIDEO_SITES = /^https:\/\/(www\.netflix\.com|www\.crunchyroll\.com|static\.crunchyroll\.com)\//;

// If the extension was reloaded since the tab was opened, the tab's script is cut off and
// can't hear new settings. Ask it if it's there; if it doesn't answer, start a fresh copy.
async function ensurePageScript() {
  let tab;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (err) {
    return "no-tab";
  }
  if (!tab || !tab.url || !VIDEO_SITES.test(tab.url)) return "not-a-video-site";

  try {
    const reply = await chrome.tabs.sendMessage(tab.id, { type: "romaji-ping" });
    if (reply && reply.ok) return "running";
  } catch (err) {
    // No answer: the script is missing or cut off.
  }

  const inject = async (target) => {
    await chrome.scripting.insertCSS({ target, files: ["style/content.css"] });
    await chrome.scripting.executeScript({ target, files: ["js/settings.js", "js/word-panel.js", "js/content.js"] });
  };
  try {
    await inject({ tabId: tab.id, allFrames: true });
  } catch (err) {
    await inject({ tabId: tab.id });          // some frames refused; the main page is enough
  }
  return "started";
}

async function saveSettings(settings) {
  saved = settings;
  await chrome.storage.local.set({ settings });
  return ensurePageScript();
}

// ---------------------------------------------------------------- main screen

// Kana or kanji anywhere in the file means it still needs turning into romaji.
// That happens in the background worker (background.js), so it carries on even if this
// popup closes; the result arrives through storage like any other subtitle file.
const JAPANESE = /[ぁ-ゖァ-ヺ一-鿿]/;
let romajiDownload = null;            // object URL of the last romaji .srt made

$("file").addEventListener("change", async (event) => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  const text = await file.text();

  if (JAPANESE.test(text)) {
    showConverting(file.name);
    chrome.runtime.sendMessage({ type: "romaji-convert", name: file.name, text });
    return;
  }

  const cues = parseSrt(text);
  if (!cues.length) {
    $("status").textContent = `No subtitles found in ${file.name}.`;
    return;
  }
  await chrome.storage.local.set({ subs: { name: file.name, cues } });
  ensurePageScript();
});

function showConverting(name) {
  $("status").textContent = `Converting ${name} to romaji. The first file takes a few seconds while the dictionary loads.`;
}

function offerDownload(last) {
  const link = $("save-romaji");
  if (romajiDownload) URL.revokeObjectURL(romajiDownload);
  romajiDownload = null;
  link.hidden = !last;
  if (!last) return;
  romajiDownload = URL.createObjectURL(new Blob([last.srt], { type: "text/plain;charset=utf-8" }));
  link.href = romajiDownload;
  link.download = last.name;
}

chrome.storage.local.get(["converting", "convertError", "lastRomaji"], (data) => {
  offerDownload(data.lastRomaji);
  if (data.converting) showConverting(data.converting);
  else if (data.convertError) showConvertError(data.convertError);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.lastRomaji) offerDownload(changes.lastRomaji.newValue);
  if (changes.converting?.newValue) showConverting(changes.converting.newValue);
  if (changes.convertError?.newValue) showConvertError(changes.convertError.newValue);
  if (changes.subs && changes.converting && !changes.converting.newValue) ensurePageScript();
});

function showConvertError(error) {
  $("status").textContent = `Couldn't convert ${error.name}: ${error.message}`;
}

$("open-tab").addEventListener("click", (event) => {
  event.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL("popup.html?tab=1") });
});

function showSubs(subs) {
  $("status").textContent = subs
    ? `Loaded: ${subs.name} (${subs.cues.length} lines)`
    : "No subtitle file loaded yet.";
}

function showMain() {
  $("enabled").checked = saved.enabled;
  $("pauseOnClick").checked = saved.pauseOnClick;
  const sign = saved.offset > 0 ? "+" : "";
  $("offset-value").textContent = `${sign}${saved.offset.toFixed(2)} s`;
}

// Show romaji, Pause and Timing take effect straight away.
$("enabled").addEventListener("change", (e) => {
  saveSettings({ ...saved, enabled: e.target.checked });
});
$("pauseOnClick").addEventListener("change", (e) => {
  saveSettings({ ...saved, pauseOnClick: e.target.checked });
});

for (const button of document.querySelectorAll("button[data-step]")) {
  button.addEventListener("click", () => {
    const offset = Math.round((saved.offset + Number(button.dataset.step)) * 100) / 100;
    saveSettings({ ...saved, offset });
    showMain();
  });
}

$("reset-offset").addEventListener("click", () => {
  saveSettings({ ...saved, offset: 0 });
  showMain();
});

// ---------------------------------------------------------------- switching screens

$("open-settings").addEventListener("click", () => {
  draft = { ...saved };
  $("apply-status").textContent = "";
  showDraft();
  $("main-screen").hidden = true;
  $("settings-screen").hidden = false;
});

// Back leaves without applying; anything not applied is dropped.
$("back").addEventListener("click", () => {
  draft = null;
  $("settings-screen").hidden = true;
  $("main-screen").hidden = false;
  showMain();
});

// ---------------------------------------------------------------- subtitle settings screen

// Each control's id matches the setting it changes.
const SLIDERS = ["size", "bottom", "weight", "outline", "bgOpacity"];
const COLORS = ["color", "outlineColor", "bgColor"];

const WEIGHT_NAMES = { 300: "Light", 400: "Regular", 500: "Medium", 600: "Semibold", 700: "Bold", 800: "Extra bold", 900: "Black" };
const LABELS = {
  size: (v) => `${v}%`,
  bottom: (v) => `${v}%`,
  weight: (v) => WEIGHT_NAMES[v] || v,
  outline: (v) => (v === 0 ? "Off" : v),
  bgOpacity: (v) => `${v}%`,
};

function hasChanges() {
  return SUBTITLE_SETTING_KEYS.some((key) => draft[key] !== saved[key]);
}

function showDraft() {
  for (const id of COLORS) $(id).value = draft[id];
  for (const id of SLIDERS) {
    $(id).value = draft[id];
    $(`${id}-value`).textContent = LABELS[id](draft[id]);
  }
  $("background").checked = draft.background;
  document.body.classList.toggle("no-background", !draft.background);
  // The preview changes straight away; the video waits for Apply.
  const preview = $("preview");
  applyAppearance(preview, draft);
  preview.style.setProperty("--preview-size", draft.size / 100);
  preview.style.setProperty("--preview-bottom", draft.bottom);

  const changed = hasChanges();
  $("apply").disabled = !changed;
  if (changed) $("apply-status").textContent = "Not applied yet";
  else if ($("apply-status").textContent === "Not applied yet") $("apply-status").textContent = "";
}

function edit(key, value) {
  draft[key] = value;
  showDraft();
}

for (const id of SLIDERS) $(id).addEventListener("input", (e) => edit(id, Number(e.target.value)));
for (const id of COLORS) $(id).addEventListener("input", (e) => edit(id, e.target.value));
$("background").addEventListener("change", (e) => edit("background", e.target.checked));

$("reset-look").addEventListener("click", () => {
  for (const key of SUBTITLE_SETTING_KEYS) draft[key] = DEFAULTS[key];
  showDraft();
});

$("apply").addEventListener("click", async () => {
  const next = { ...saved };
  for (const key of SUBTITLE_SETTING_KEYS) next[key] = draft[key];
  $("apply").disabled = true;
  await saveSettings(next);
  $("apply-status").textContent = "Applied";
  showDraft();
});