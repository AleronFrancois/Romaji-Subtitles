// Shared by the popup and the video page: the default settings, and how the
// appearance settings become CSS. content.css reads the --rs-* variables set here.
// (These use `var` so the popup can safely load this file into a page a second time.)

var ROMAJI_DEFAULTS = {
  enabled: true,
  offset: 0,
  pauseOnClick: true,         // clicking a word to look it up pauses the video until the panel closes

  size: 100,
  bottom: 8,
  color: "#ffffff",
  weight: 600,
  outline: 0,
  outlineColor: "#000000",
  background: false,
  bgColor: "#000000",
  bgOpacity: 60,
};

// The settings on the "Subtitle settings" screen, which only take effect when you press Apply.
var SUBTITLE_SETTING_KEYS = [
  "size", "bottom", "color", 
  "weight", "outline", "outlineColor", 
  "background", "bgColor", "bgOpacity"
];

function applyAppearance(element, s) {
  const style = element.style;
  style.setProperty("--rs-color", s.color);
  style.setProperty("--rs-weight", String(s.weight));
  style.setProperty("--rs-outline", `${s.outline * 0.04}em`);
  style.setProperty("--rs-outline-color", s.outlineColor);
  style.setProperty("--rs-bg", s.background ? hexToRgba(s.bgColor, s.bgOpacity / 100) : "transparent");
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}