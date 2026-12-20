"use strict";

const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { loadScenario } = require("../../../server/scenario-content.cjs");
const { library, midway } = require("../../scenario-fixture.cjs");
const { authority, Denied } = require("./authority.cjs");
const { chartAssets } = require("./chart.cjs");

const host = "127.0.0.1";

async function body(req) {
  if (req.headers["content-type"] !== "application/json") throw new Denied(415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) throw new Denied(413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Denied(400);
  }
}

function createLab(directory, defer = callback => setTimeout(callback, 12000), content = process.env.M04_LIBRARY_DIR || library) {
  const scenario = loadScenario(content, midway);
  if (!scenario.map.chart) throw new Error("Use Library M04");
  const lab = authority(directory, scenario);
  const chart = chartAssets(scenario);
  const read = file => fs.readFileSync(path.join(__dirname, file), "utf8");
  const html = read("index.html").replace("<!-- chart contrast -->", () => chart.contrastButton);
  const js = "text/javascript";
  const assets = new Map([
    ["/", ["text/html", html]], ["/lab.css", ["text/css", chart.css + read("lab.css")]],
    ["/text.js", [js, chart.text]], ["/interface.js", [js, chart.viewport]],
    ["/chart.js", [js, chart.source]], ["/lab.js", [js, read("lab.js")]]
  ]);

  const timers = new Map();
  function schedule(key, pending) {
    if (!pending || timers.has(key)) return;
    timers.set(key, defer(() => {
      timers.delete(key);
      try { lab.confirm(key, pending.requestId); }
      catch { console.error("Could not save an assignment. The previous checkpoint is still available."); }
    }));
  }

  const server = http.createServer(async (req, res) => {
    const { headers, url, method } = req;
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    function send(status, value) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(value));
    }
    try {
      const expected = host + ":" + server.address().port;
      if (headers.host !== expected || (method === "POST" && headers.origin !== "http://" + expected)) {
        throw new Denied(403);
      }
      if (method === "GET" && assets.has(url)) {
        const [type, content] = assets.get(url);
        res.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
        return res.end(content);
      }
      if (method === "GET" && url === "/favicon.ico") return res.writeHead(204).end();
      const key = headers.authorization?.match(/^Bearer (.+)$/)?.[1];
      if (!lab.grants.has(key)) throw new Denied(403);
      if (method === "GET" && url === "/view") return send(200, lab.view(key));
      if (method === "POST" && url === "/orders") {
        const admitted = lab.submit(key, await body(req));
        const view = lab.view(key);
        schedule(key, view.pending);
        return send(200, { admitted, view });
      }
      throw new Denied(404);
    } catch (error) {
      send(error instanceof Denied ? error.status : 500, { error: "Request refused" });
    }
  });
  server.on("listening", () => {
    for (const key of lab.grants.keys()) schedule(key, lab.view(key).pending);
  });
  server.on("close", () => {
    for (const timer of timers.values()) clearTimeout(timer);
  });
  function links() {
    const origin = "http://" + host + ":" + server.address().port;
    return Object.fromEntries([...lab.grants].map(([key, p]) => [p.id, origin + "/#" + key]));
  }
  return { server, links };
}

module.exports = { createLab, host };
