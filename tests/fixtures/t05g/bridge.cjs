"use strict";

const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { messages } = require("../t05c/messages.js");
const { supervise } = require("../t05f/supervisor.cjs");

// Pin the releases this fixture can render, including archived rooms. Never
// substitute the current definition simply because a manifest still says v1.
const rosters = new Set([
  "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31", // db385da
  "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd", // e908087
  "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de"  // M04
]);

function renderer({ scenario, definition, saveVersion, historyVersion }) {
  if (scenario.version !== 1 || scenario.rulesVersion !== 1 || definition.schemaVersion !== 1 ||
      saveVersion !== 1 || historyVersion !== 1) return null;
  if (scenario.ruleset === "aeronaval.midway" && scenario.id === "midway-1942" &&
      rosters.has(definition.sha256)) return "roster";
  if (scenario.ruleset === "test.air-navigation" && scenario.id === "t05a-circuit" &&
      definition.sha256 === "04792bf78c5fccb67993491d06124af38b5ddd18f66b7d0eb39eefb76e700639") return "circuit";
  return null;
}

const files = new Map([
  ["/", "index.html"], ["/shell.css", "shell.css"], ["/shell.js", "shell.js"],
  ["/roster.js", "roster.js"], ["/roster.css", "roster.css"],
  ["/circuit.js", "circuit.js"], ["/circuit.css", "circuit.css"], ["/hills.svg", "hills.svg"],
  ["/messages.js", "../t05c/messages.js"], ["/route.css", "../t05c/circuit.css"]
]);
const mime = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml" };

async function readOrder(req) {
  if (req.headers["content-type"] !== "application/json") return null;
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 4096) chunks.push(chunk);
  }
  if (size > 4096) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

async function bridge(t) {
  const fixture = await supervise(t);
  const rooms = [fixture.naval, fixture.circuit];
  const sessions = new Map();

  // T05F assigns these seats out of band. The last circuit turn can leave
  // both gliders without choices, so actions cannot identify the viewer.
  function summary({ roomId, game }, module, client) {
    if (module === "roster") {
      return { roomId, title: { en: "Midway 1942", es: "Midway 1942" }, seat: game.human.toUpperCase() };
    }
    const seat = client === fixture.blair ? "Luna" : "Sol";
    return { roomId, title: { en: messages.en.title, es: messages.es.title }, seat };
  }

  const server = http.createServer(async (req, res) => {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'none'");
    function reply(status, body = { error: "denied" }) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    }
    try {
      if (req.headers.host !== new URL(origin).host) return reply(403);
      if (req.url === "/favicon.ico" && req.method === "GET") return res.writeHead(204).end();
      const file = files.get(req.url);
      if (file && req.method === "GET") {
        res.setHeader("Content-Type", mime[path.extname(file)] + "; charset=utf-8");
        return res.end(fs.readFileSync(path.join(__dirname, file)));
      }
      const write = req.method === "POST";
      if (req.headers["x-t05g"] !== "1" || (write && req.headers.origin !== origin)) return reply(403);
      const client = sessions.get(req.headers.cookie);
      if (!client) return reply(401);
      if (req.method === "GET" && req.url === "/api/rooms") {
        const list = [];
        for (const room of rooms) {
          const { status, view } = await client.request(room);
          if (status === 401 || status >= 500) return reply(status);
          const module = view && renderer(view);
          if (module) list.push(summary(view, module, client));
        }
        return reply(200, list);
      }
      const room = rooms.find(entry => req.url === "/api/rooms/" + entry.id + (write ? "/orders" : ""));
      if (!room || (!write && req.method !== "GET") || !renderer(room.metadata)) return reply(404);
      const input = write ? await readOrder(req) : undefined;
      if (write && !input) return reply(400);

      // No forwarded cookies, arbitrary paths or options. T05F reads the live
      // grants after receiving the body and checks the resulting projection.
      const { status, view } = await client.request(room, input);
      if (!view) return reply(status);
      const module = renderer(view);
      if (!module) return reply(404);
      reply(200, { ...summary(view, module, client), module,
        epoch: view.epoch, revision: view.revision, game: view.game });
    } catch {
      reply(503);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));

  async function participant(browser, client, options) {
    if (client !== fixture.alex && client !== fixture.blair) throw new Error("Unknown participant");
    const context = await browser.newContext(options);
    const value = randomBytes(32).toString("hex");
    const cookie = "t05g=" + value;
    sessions.set(cookie, client);
    context.once("close", () => sessions.delete(cookie));
    await context.addCookies([{ name: "t05g", value, domain: "127.0.0.1",
      path: "/api", httpOnly: true, sameSite: "Strict" }]);
    return context.newPage();
  }
  return { fixture, origin, participant };
}

module.exports = { bridge, renderer };
