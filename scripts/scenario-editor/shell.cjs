"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { capabilitiesSection } = require("./shell-capabilities.cjs");

function resource(file) {
  // Only trusted sibling modules are executable. Match the HTML parser's newline normalization.
  const source = fs.readFileSync(path.join(__dirname, file), "utf8").replace(/\r\n?/g, "\n");
  if (!source.trim()) throw new Error("Empty editor resource: " + file);
  return source;
}

const hash = text => "'sha256-" + createHash("sha256").update(text).digest("base64") + "'";

function icon(lines) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${lines}"/></svg>`;
}

function chart() {
  const ticks = Array.from({ length: 60 }, (_, i) =>
    `<path transform="rotate(${6 * i})" d="M0 -88v${i % 5 ? 4 : 11}"/>`).join("");
  return `<svg class="editor-chart" aria-hidden="true" viewBox="0 0 480 240" fill="none" stroke="currentColor">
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

function render({ capabilities, ...model }) {
  const family = model.family === "air" ? "air" : "midway";
  const title = family === "air" ? "Battle of Britain, 1940" : "Midway, 1942";
  const css = ["shell", family, "objectives"].map(name => resource(name + ".css")).join("\n");
  const scripts = [family, "objectives", "shell"].map(name => resource(name + ".js"));
  const policy = `default-src 'none'; script-src ${scripts.map(hash).join(" ")}; style-src ${hash(css)}; img-src data:; base-uri 'none'; form-action 'none'`;
  // Escape every opening delimiter, including in labels containing end tags or HTML comments.
  const data = JSON.stringify(model).replaceAll("<", "\\u003c").replaceAll(">", "\\u003e").replaceAll("&", "\\u0026");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title} · Scenario editor</title>
  <style>${css}</style>
</head>
<body>
  <header class="editor-header">
    <div class="editor-wrap">
      ${chart()}
      <div class="editor-mast">
        <span>${icon("M12 1L15 9L23 12L15 15L12 23L9 15L1 12L9 9Z")} Eskivoski Games</span>
        <span>${icon("M5 10H19V21H5ZM8 10V7a4 4 0 018 0V10M12 14v3")} Private editor</span>
      </div>
      <p>Scenario design</p>
      <h1>${title}</h1>
      <nav aria-label="Scenario editor">
        <a href="#editor-roster">Composition</a>
        <a href="#editor-capabilities">Capabilities</a>
        <a href="#editor-goals">Objectives</a>
        <a href="#editor-review">Review</a>
      </nav>
    </div>
  </header>
  <main class="editor-wrap">
    <noscript>Enable JavaScript locally to edit and download a proposal.</noscript>
    ${capabilitiesSection(capabilities, model)}
    <div id="editor-roster" role="region" aria-label="Composition" tabindex="-1" data-panel="${family}"></div>
    <div class="editor-bottom">
      <div id="editor-goals" role="region" aria-label="Objectives" tabindex="-1" data-panel="objectives"></div>
      <section id="editor-review" aria-labelledby="editor-heading" tabindex="-1">
        <h2 id="editor-heading">Change summary</h2>
        <div role="status" aria-atomic="true">
          <p id="editor-status">Waiting for both panels.</p>
          <ul id="editor-errors" hidden></ul>
          <ul id="editor-changes" hidden></ul>
        </div>
        <div class="editor-actions">
          <button type="button" id="editor-download" disabled>${icon("M12 3v12M6 9l6 6 6-6M4 15v5h16v-5")} Download proposal</button>
          <button type="button" id="editor-reset" disabled>${icon("M3 4v6h6M3 10a9 9 0 119 11 9 9 0 01-8-5")} Reset all</button>
        </div>
        <p>Save the JSON outside Library. Core must validate it before creating a private copy.</p>
        <a href="#editor-roster">Back to composition</a>
      </section>
    </div>
  </main>
  <footer class="editor-wrap">
    <strong>Source</strong> <code id="editor-source"></code>
    <strong>SHA-256</strong> <code id="editor-digest" tabindex="-1"></code>
  </footer>
  <script type="application/json" id="editor-model">${data}</script>
  ${scripts.map(script => `<script>${script}</script>`).join("\n  ")}
</body>
</html>
`;
}

module.exports = { render };
