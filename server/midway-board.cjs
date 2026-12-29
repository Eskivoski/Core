"use strict";

const fs = require("node:fs");
const path = require("node:path");

// The release builder and HTTP allowlist use the same reviewed module set.
const modules = [
  "board.css",
  "board.js",
  "camera.js",
  "cards.js",
  "chart.js",
  "communications.js",
  "deployment.js",
  "labels.js",
  "lobby.js",
  "map-events.js",
  "notes.js",
  "order-plans.js",
  "orders.js",
  "persistence.js",
  "planner-labels.js",
  "planner.css",
  "planner.js",
  "replay.js",
  "report-labels.js",
  "reports.js",
  "review.css",
  "review.js",
  "room-controls.js",
  "seat.js",
  "session.css",
  "session.js",
  "stacks.js"
];
const boardFiles = [...modules, "index.html", "session.html"].map(file => "interface/web/v07/" + file);

function loadBoard(installed, media) {
  const read = name => fs.readFileSync(path.join(__dirname, "../interface/web/v07", name), "utf8");
  const files = new Map();
  for (const name of modules) {
    const type = (name.endsWith(".css") ? "text/css" : "text/javascript") + "; charset=utf-8";
    files.set("/v07/" + name, { type, body: read(name) });
  }
  // Independent document with no transport, session, engine or room configuration.
  if (media) files.set("/v07/review.html", { type: "text/html; charset=utf-8", body: read("index.html")
    .replace('<script type="module" src="board.js"></script>',
      '<link rel="stylesheet" href="review.css"><script type="module" src="review.js"></script>') });
  const scripts = ["text", "room-transport", "flight-operations", "aeronaval-engine", "engine"]
    .map(name => '<script src="{{MIDWAY_BASE_PATH}}/' + name + '.js"></script>');
  const html = read("index.html")
    .replace("</head>", '<link rel="icon" href="{{MIDWAY_BASE_PATH}}/favicon.ico"></head>')
    .replace('href="board.css"', 'href="{{MIDWAY_BASE_PATH}}/v07/board.css"')
    .replace('<script type="module" src="board.js"></script>',
      '<link rel="stylesheet" href="{{MIDWAY_BASE_PATH}}/v07/session.css">')
    .replace("<body hidden>", '<body hidden class="lobby" data-media="' + media + '" data-installed="' + installed + '">')
    .replace("</body>", [
      read("session.html"), '<script src="{{MIDWAY_CONFIGURATION}}"></script>', ...scripts,
      '<script type="module" src="{{MIDWAY_BASE_PATH}}/v07/session.js"></script>', "</body>"
    ].join("\n"));
  return { html, files };
}

module.exports = { loadBoard, boardFiles };
