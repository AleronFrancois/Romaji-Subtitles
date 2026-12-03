// Reads .srt text into a list of cues: [startSeconds, endSeconds, text], sorted by start time.
function parseSrt(text) {
  const cues = [];
  const blocks = text
    .replace(/^﻿/, "")
    .replace(/\r\n?/g, "\n")
    .trim()
    .split(/\n\s*\n/);

  for (const block of blocks) {
    const lines = block.split("\n");
    const timing = lines.findIndex((line) => line.includes("-->"));
    if (timing < 0) continue;

    const [from, to] = lines[timing].split("-->");
    const start = toSeconds(from);
    const end = toSeconds(to);
    if (start === null || end === null) continue;

    const body = lines
      .slice(timing + 1)
      .map((line) => line.replace(/<[^>]+>/g, "").replace(/\{\\an\d\}/g, "").trim())
      .filter(Boolean)
      .join("\n");
    if (body) cues.push([start, end, body]);
  }

  cues.sort((a, b) => a[0] - b[0]);
  return cues;
}

function toSeconds(text) {
  const m = /(\d+):(\d{2}):(\d{2})[,.](\d{3})/.exec(text);
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
}

if (typeof module !== "undefined") module.exports = { parseSrt };
globalThis.parseSrt = parseSrt;       // so the background worker can use it after importing this file
