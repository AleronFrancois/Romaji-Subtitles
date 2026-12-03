// Shared by the popup and the video page: the default settings, and how the
// appearance settings become CSS. content.css reads the --rs-* variables set here.
// (These use `var` so the popup can safely load this file into a page a second time.)

var ROMAJI_DEFAULTS = {
  enabled: true,
  offset: 0,               // seconds; + shows each line later

  size: 100,               // % of normal text size
  bottom: 8,               // % of the video's height above its bottom edge
  color: "#ffffff",        // text color
  weight: 600,             // 300 light ... 900 black
  outline: 0,              // 0 none ... 10 thick
  outlineColor: "#000000",
  background: true,        // box behind each line
  bgColor: "#000000",
  bgOpacity: 60,           // %
};

// The settings on the "Subtitle settings" screen, which only take effect when you press Apply.
var SUBTITLE_SETTING_KEYS = ["size", "bottom", "color", "weight", "outline", "outlineColor", "background", "bgColor", "bgOpacity"];

function applyAppearance(element, s) {
  const style = element.style;
  style.setProperty("--rs-color", s.color);
  style.setProperty("--rs-weight", String(s.weight));
  // The outline is drawn behind the letters, so only half its width shows.
  style.setProperty("--rs-outline", `${s.outline * 0.04}em`);
  style.setProperty("--rs-outline-color", s.outlineColor);
  style.setProperty("--rs-bg", s.background ? hexToRgba(s.bgColor, s.bgOpacity / 100) : "transparent");
}

function hexToRgba(hex, alpha) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}