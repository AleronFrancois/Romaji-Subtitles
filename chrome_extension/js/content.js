// Runs on Netflix and Crunchyroll pages. Finds the video, then draws the romaji line
// whose start and end times include the video's current time.
(() => {
  "use strict";

  const DEFAULTS = ROMAJI_DEFAULTS;                 // from settings.js
  const me = Math.random().toString(36).slice(2);   // id for this copy of the script
  let cues = [];                                    // [startSeconds, endSeconds, text], sorted by start
  let settings = { ...DEFAULTS };
  let video = null;
  let box = null;
  let toast = null;
  let toastTimer = 0;
  let shown = null;                                 // text on screen now, so we only redraw on change
  let running = false;
  let stopped = false;
  let controlsTop = null;                           // top edge of the player's visible controls, or null
  let lastControlsCheck = 0;

  // ---------------------------------------------------------------- one copy at a time

  // Reloading the extension leaves the old copy of this script running on open tabs, but cut
  // off from the extension, so it never hears about new settings. The popup then starts a fresh
  // copy. The newest copy marks the page as its own and hides anything an older copy draws.
  document.documentElement.dataset.romajiSubs = me;
  const guard = document.getElementById("romaji-subs-guard") || document.createElement("style");
  guard.id = "romaji-subs-guard";
  guard.textContent =
    `.romaji-subs-box:not([data-owner="${me}"]), .romaji-subs-toast:not([data-owner="${me}"])` +
    " { display: none !important; }";
  (document.head || document.documentElement).append(guard);

  function alive() {
    return document.documentElement.dataset.romajiSubs === me && Boolean(chrome.runtime && chrome.runtime.id);
  }

  function stop() {
    stopped = true;
    clearInterval(finder);
    if (box) box.remove();
    if (toast) toast.remove();
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("fullscreenchange", onFullscreen);
    try {
      chrome.storage.onChanged.removeListener(onStorage);
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch (err) {
      // Already cut off from the extension; nothing to remove.
    }
  }

  // The popup asks "are you there?" before relying on this copy.
  function onMessage(message, sender, reply) {
    if (message && message.type === "romaji-ping" && alive()) reply({ ok: true });
  }
  chrome.runtime.onMessage.addListener(onMessage);

  // ---------------------------------------------------------------- saved data

  chrome.storage.local.get(["subs", "settings"], (data) => apply(data, false));

  function onStorage(changes, area) {
    if (area !== "local") return;
    const data = {};
    for (const key in changes) data[key] = changes[key].newValue;
    apply(data, true);
  }
  chrome.storage.onChanged.addListener(onStorage);

  function apply(data, announce) {
    if ("subs" in data) {
      cues = (data.subs && data.subs.cues) || [];
      if (announce && data.subs && video) flash(`Loaded ${data.subs.name}`);
    }
    if ("settings" in data) settings = { ...DEFAULTS, ...(data.settings || {}) };
    if (box) applyAppearance(box, settings);
    shown = null;                                   // redraw with the new data
  }

  function save() {
    try {
      chrome.storage.local.set({ settings });
    } catch (err) {
      // Cut off from the extension; the popup will start a fresh copy.
    }
  }

  // ---------------------------------------------------------------- finding the video

  function biggestVideo() {
    let best = null;
    let bestArea = 0;
    for (const v of document.querySelectorAll("video")) {
      const r = v.getBoundingClientRect();
      if (r.width * r.height > bestArea) {
        best = v;
        bestArea = r.width * r.height;
      }
    }
    return best;
  }

  // Netflix and Crunchyroll load the player after the page, and swap it between episodes.
  const finder = setInterval(() => {
    if (!alive()) return stop();
    const v = biggestVideo();
    if (v !== video) {
      video = v;
      shown = null;
    }
    if (video) {
      attach();
      if (!running) {
        running = true;
        requestAnimationFrame(tick);
      }
    }
  }, 1000);

  // In fullscreen only the fullscreen element is drawn, so the subtitles must live inside it.
  function attach() {
    if (!box) {
      box = document.createElement("div");
      box.className = "romaji-subs-box";
      box.dataset.owner = me;
      applyAppearance(box, settings);
      toast = document.createElement("div");
      toast.className = "romaji-subs-toast";
      toast.dataset.owner = me;
    }
    const fs = document.fullscreenElement;
    const parent = fs && fs.tagName !== "VIDEO" ? fs : document.body;
    if (box.parentNode !== parent) parent.append(box, toast);
  }

  function onFullscreen() {
    if (video) attach();
  }
  document.addEventListener("fullscreenchange", onFullscreen);

  // ---------------------------------------------------------------- drawing

  function tick() {
    if (stopped) return;
    if (!alive()) return stop();
    requestAnimationFrame(tick);
    if (!video || !box || !video.isConnected) return;

    const lines = [];
    if (settings.enabled && cues.length) {
      const t = video.currentTime - settings.offset;
      for (const [start, end, text] of cues) {
        if (start > t) break;
        if (t < end) lines.push(text);              // several lines show when people talk over each other
      }
    }

    const text = lines.join("\n\n");
    if (text !== shown) {
      shown = text;
      box.replaceChildren(
        ...lines.map((line) => {
          const cue = document.createElement("div");
          cue.className = "romaji-subs-cue";
          const span = document.createElement("span");
          span.textContent = line;
          cue.append(span);
          return cue;
        })
      );
      box.style.display = text ? "block" : "none";
    }

    if (text) {
      const now = performance.now();
      if (now - lastControlsCheck > 150) {          // a few times a second is plenty
        lastControlsCheck = now;
        controlsTop = findControlsTop();
      }
      place();
    }
  }

  // Sit the text over the bottom of the video and scale it with the video's size,
  // so it grows in fullscreen like normal subtitles. While the player's timeline is
  // showing, sit just above it instead (content.css makes the move a smooth slide).
  function place() {
    const r = video.getBoundingClientRect();
    if (!r.height) return;
    let bottom = window.innerHeight - r.bottom + (r.height * settings.bottom) / 100;
    if (controlsTop !== null) {
      bottom = Math.max(bottom, window.innerHeight - controlsTop + r.height * 0.02);
    }
    box.style.left = `${r.left + r.width / 2}px`;
    box.style.width = `${r.width * 0.9}px`;
    box.style.bottom = `${bottom}px`;
    box.style.fontSize = `${Math.max(12, r.height * 0.045 * (settings.size / 100))}px`;
  }

  // ---------------------------------------------------------------- player controls

  // Netflix's bar with the timeline and buttons. Players change their markup now and then,
  // so any wide slider near the bottom of the video (a timeline) also counts.
  const CONTROL_BARS = ".watch-video--bottom-controls-container";
  const SLIDERS = '[role="slider"], input[type="range"]';

  // Returns the top edge (in px from the top of the window) of whichever controls are
  // showing over the bottom of the video, or null when they're hidden.
  function findControlsTop() {
    const v = video.getBoundingClientRect();
    let top = null;
    const consider = (el, mustBeWide) => {
      if (el === box || box.contains(el) || !isShowing(el)) return;
      const r = el.getBoundingClientRect();
      if (mustBeWide && r.width < v.width * 0.4) return;           // e.g. a volume slider
      if (r.top < v.top + v.height * 0.5 || r.top > v.bottom) return; // not over the bottom of the video
      if (top === null || r.top < top) top = r.top;
    };
    for (const el of document.querySelectorAll(CONTROL_BARS)) consider(el, false);
    for (const el of document.querySelectorAll(SLIDERS)) consider(el, true);
    return top;
  }

  // Players hide their controls by fading them out, shrinking them, or removing them.
  function isShowing(el) {
    if (!el.isConnected) return false;
    if (el.checkVisibility && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function flash(message) {
    if (!toast) return;
    toast.textContent = message;
    toast.style.display = "block";
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toast.style.display = "none"), 1800);
  }

  // ---------------------------------------------------------------- keyboard

  // Alt+R shows or hides the romaji. Alt+[ and Alt+] move the timing by a quarter second.
  function onKey(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || !video) return;
    if (e.code === "KeyR") {
      settings.enabled = !settings.enabled;
      flash(settings.enabled ? "Romaji on" : "Romaji off");
    } else if (e.code === "BracketLeft" || e.code === "BracketRight") {
      const step = e.code === "BracketLeft" ? -0.25 : 0.25;
      settings.offset = Math.round((settings.offset + step) * 100) / 100;
      const sign = settings.offset > 0 ? "+" : "";
      flash(`Timing ${sign}${settings.offset.toFixed(2)} s`);
    } else {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    shown = null;
    save();
  }
  window.addEventListener("keydown", onKey, true);
})();