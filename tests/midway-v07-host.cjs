"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { assetDirectory, loadReferenceAssets, serveReferenceAsset } = require("../server/midway-v07-assets.cjs");

const dir = path.join(__dirname, "../interface/web/v07");
const reference = execFileSync("git", ["cat-file", "blob", "5a5550ce98019eaea69ff3766c5f40f0a3d224cb"], {
  cwd: process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"), maxBuffer: 2_000_000
});
const sizes = [[1440,900], [1024,768], [390,844], [849,768], [850,768], [851,768],
  [1119,768], [1120,768], [1121,768], [1440,509], [1440,510], [1024,420], [320,568]];

async function localHost(t) {
  const assets = loadReferenceAssets(file => execFileSync("git", ["show", "HEAD:" + assetDirectory + file],
    { cwd: process.env.LIBRARY_DIR, windowsHide: true }));
  const files = { "index.html": "text/html", "board.js": "text/javascript", "labels.js": "text/javascript",
    "planner.js": "text/javascript", "planner-labels.js": "text/javascript", "planner.css": "text/css",
    "cards.js": "text/javascript", "chart.js": "text/javascript", "map-events.js": "text/javascript", "camera.js": "text/javascript",
    "orders.js": "text/javascript", "order-plans.js": "text/javascript",
    "reports.js": "text/javascript", "communications.js": "text/javascript", "report-labels.js": "text/javascript",
    "notes.js": "text/javascript", "deployment.js": "text/javascript", "stacks.js": "text/javascript", "board.css": "text/css" };
  const server = http.createServer((req, res) => {
    if (serveReferenceAsset(req, res, assets, req.url)) return;
    if (req.url === "/reference") return res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:"
    }).end(reference);
    const file = req.url.slice(1);
    if (!Object.hasOwn(files, file)) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": files[file] + "; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; base-uri 'none'; object-src 'none'"
    }).end(fs.readFileSync(path.join(dir, file)));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}


module.exports = { localHost, sizes };
