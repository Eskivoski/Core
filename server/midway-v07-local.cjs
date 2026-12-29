"use strict";

const fs = require("node:fs");
const path = require("node:path");

// Source-only local host. Reuse normal admission, room URLs, bound configuration
// and CSP. No preview selector in the URL or in the release inventory.
function loadBoard(installed) {
  const read = name => fs.readFileSync(path.join(__dirname, "../interface/web/v07", name), "utf8");
  const files = new Map();
  const chartModules = ["camera.js", "map-events.js", "notes.js", "deployment.js", "stacks.js", "orders.js", "order-plans.js",
    "planner.js", "planner-labels.js", "planner.css"]
    .filter(name => fs.existsSync(path.join(__dirname, "../interface/web/v07", name)));
  for (const name of [...chartModules, "board.css", "board.js", "cards.js", "chart.js", "labels.js",
    "reports.js", "communications.js", "report-labels.js", "persistence.js", "replay.js", "review.js", "review.css",
    "session.css", "session.js", "lobby.js", "seat.js", "room-controls.js"]) {
    const type = (name.endsWith(".css") ? "text/css" : "text/javascript") + "; charset=utf-8";
    files.set("/v07/" + name, { type, body: read(name) });
  }
  // Independent document with no transport, session, engine or room configuration.
  files.set("/v07/review.html", { type: "text/html; charset=utf-8", body: read("index.html")
    .replace('<script type="module" src="board.js"></script>',
      '<link rel="stylesheet" href="review.css"><script type="module" src="review.js"></script>') });
  const scripts = ["text", "room-transport", "flight-operations", "aeronaval-engine", "engine"]
    .map(name => '<script src="{{MIDWAY_BASE_PATH}}/' + name + '.js"></script>');
  const html = read("index.html")
    .replace('href="board.css"', 'href="{{MIDWAY_BASE_PATH}}/v07/board.css"')
    .replace('<script type="module" src="board.js"></script>',
      '<link rel="stylesheet" href="{{MIDWAY_BASE_PATH}}/v07/session.css">')
    .replace("<body hidden>", '<body hidden class="lobby" data-installed="' + installed + '">')
    .replace("</body>", [
      read("session.html"), '<script src="{{MIDWAY_CONFIGURATION}}"></script>', ...scripts,
      '<script type="module" src="{{MIDWAY_BASE_PATH}}/v07/session.js"></script>', "</body>"
    ].join("\n"));
  return { html, files };
}

module.exports = { loadBoard };
