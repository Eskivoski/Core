"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

// HTML parsing normalizes line endings before the browser checks CSP hashes.
const resource = file => fs.readFileSync(path.join(__dirname, file), "utf8").replace(/\r\n?/g, "\n");
const hash = text => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";

function icon(lines) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${lines}"/></svg>`;
}

function chart() {
  const ticks = Array.from({ length: 60 }, (_, i) =>
    `<path transform="rotate(${6 * i})" d="M0 -88v${i % 5 ? 4 : 11}"/>`).join("");
  return `<svg class="chart" aria-hidden="true" viewBox="0 0 480 240" fill="none" stroke="currentColor">
    <g transform="translate(306 143)">
      <circle r="126"/><circle r="97"/><circle r="90"/><circle r="61"/><circle r="28"/>
      <path d="M-180 0H190M0 -150V150M-106 -106L106 106M-106 106L106 -106"/>
      <g stroke-width="2">${ticks}</g>
    </g>
    <g stroke="#f3c377" stroke-width="2">
      <path stroke-dasharray="6 6" d="M3 216Q85 163 151 173T306 143L389 82"/>
      <circle cx="151" cy="173" r="5" fill="#163847"/>
      <circle cx="306" cy="143" r="5" fill="#f3c377"/><circle cx="306" cy="143" r="11"/>
      <path transform="translate(399 75) rotate(54)" stroke="none" fill="#f3c377"
        d="M0 -27Q4 -26 4 -9L27 5V10L4 5L2 17L9 22V25L0 23L-9 25V22L-2 17L-4 5L-27 10V5L-4 -9Q-4 -26 0 -27"/>
    </g>
  </svg>`;
}

function field(key, label, value, unit) {
  return `<div class="field">
    <div class="line"><label for="${key}">${label}</label>
      <span class="original" id="${key}-original">Original <b>${value} ${unit === "rounds" && value === 1 ? "round" : unit}</b></span>
    </div>
    <div class="stepper">
      <button type="button" data-step="-1" aria-label="Decrease ${label.toLowerCase()}">${icon("M5 12h14")}</button>
      <input id="${key}" type="text" inputmode="numeric" required value="${value}"
        aria-describedby="${key}-original rules ${key}-error">
      <span aria-hidden="true">${unit}</span>
      <button type="button" data-step="1" aria-label="Increase ${label.toLowerCase()}">${icon("M5 12h14M12 5v14")}</button>
    </div>
    <p class="error" id="${key}-error" aria-live="polite"></p>
  </div>`;
}

function render(source) {
  const { id, sha256, fullMinutes, demoMinutes, rounds, pointsPerRound } = source;
  const air = id === "battle-of-britain-1940";
  const maxRounds = air && Math.min(100, Math.floor(Number.MAX_SAFE_INTEGER / pointsPerRound));
  const title = air ? "Battle of Britain, 1940" : "Midway, 1942";
  const css = resource("editor.css");
  const script = resource("editor.js");
  const policy = `default-src 'none'; script-src ${hash(script)}; style-src ${hash(css)}; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Duration editor</title>
  <style>${css}</style>
</head>
<body>
  <header>
    <div class="wrap">
      ${chart()}
      <div class="line mast">
        <span>${icon("M12 1L15 9L23 12L15 15L12 23L9 15L1 12L9 9Z")} Eskivoski Games</span>
        <span>${icon("M5 10H19V21H5ZM8 10V7a4 4 0 018 0V10M12 14v3")} Private editor</span>
      </div>
      <p class="eyebrow">Scenario duration</p>
      <h1>${title}</h1>
    </div>
  </header>
  <main class="wrap">
    <noscript>Enable JavaScript locally to edit and download a proposal.</noscript>
    <form novalidate autocomplete="off">
      <section class="edit">
        <div class="line">
          <h2>${air ? "Round limit" : "Time limits"}</h2>
          <button type="reset">${icon("M3 4v6h6M3 10a9 9 0 119 11 9 9 0 01-8-5")} Reset</button>
        </div>
        <p id="rules">${air
          ? "Enter a whole number from 1 to 100. " + (maxRounds === 100
            ? "The points per round stay the same when you change the duration."
            : "For this scoring rate, the safe limit is " + maxRounds + (maxRounds === 1 ? " round." : " rounds."))
          : "Enter whole minutes starting at 1. The demo cannot run longer than the full game."}</p>
        ${air ? field("rounds", "Rounds", rounds, "rounds") + `
          <div class="line reference"><span>Points per round · fixed</span><b id="points">${pointsPerRound}</b></div>`
          : field("fullMinutes", "Full game", fullMinutes, "min") + field("demoMinutes", "Demo", demoMinutes, "min")}
      </section>
      <section class="review">
        <h2>Change summary</h2>
        <div role="status" aria-atomic="true">
          <p id="status"></p>
          <dl id="changes"></dl>
        </div>
        <button type="submit" disabled>${icon("M12 3v12M6 9l6 6 6-6M4 15v5h16v-5")} Download proposal</button>
        <p class="note">Save the JSON outside Library. Core must validate it before applying any changes to a private copy.</p>
      </section>
    </form>
    <footer>
      <span>Source</span> <code id="scenario">${id}</code>
      <span>SHA-256</span> <code id="digest">${sha256}</code>
    </footer>
  </main>
  <script>${script}</script>
</body>
</html>
`;
}

module.exports = { render };
