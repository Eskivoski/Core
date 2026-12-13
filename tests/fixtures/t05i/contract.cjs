"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");
const { createRoomLifecycle } = require("../../../server/rooms/lifecycle.cjs");
const { library, midway, temporary } = require("../../scenario-fixture.cjs");

const scenarioId = "t05a-circuit";
const query = "?scenarioId=" + scenarioId;
const assetsDir = path.resolve(__dirname, "../../../interface/circuit");
const assets = JSON.parse(fs.readFileSync(path.join(assetsDir, "assets.json"), "utf8"));
const mime = { ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml" };
const players = { luna: "fixture-luna", sol: "fixture-sol" };

// The HTTP and session layer is a contract double. All room state and orders
// go through the real catalog, lifecycle and air-navigation adapter.
async function serve(t, base = "/pilot", segment = "circuit") {
  const root = temporary(t);
  const file = path.join(root, "catalog.json");
  const directory = path.join(root, "rooms");
  const circuitBase = base + "/" + segment;
  const entries = [
    { id: midway, launchBase: "./", libraryDir: library },
    { id: scenarioId, launchBase: segment + "/", libraryDir: path.resolve(__dirname, "../t05a") }
  ];
  fs.writeFileSync(file, JSON.stringify(entries));
  const catalog = createCatalog({ file, basePath: base }, { enableTestCircuit: true });
  const circuit = catalog.resolve("/" + segment + "/").route;
  const scenario = circuit.current.format.metadata.scenario;
  let lifecycle = createRoomLifecycle(catalog, directory);
  const admitted = new Map();
  const requests = [];
  const errors = [];
  const sessions = Object.fromEntries(Object.keys(players).map(seat => [seat, { tag: "view-" + seat, permitted: true }]));
  const missing = new Set();
  let afterResponse;

  const principal = (seat, id) => ({ accountId: players[seat], seatKey: admitted.get(id)?.keys[seat] });
  const open = (seat, id) => ({ ...lifecycle.open(id, principal(seat, id)), seat });
  const lobby = circuitBase + "/" + query;
  const roomPath = id => circuitBase + "/partida/" + id + query;
  const playPath = base + "/web/";
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    const pathname = url.pathname;
    const seat = req.headers.cookie?.match(/(?:^|; )t05i=(luna|sol)(?:;|$)/)?.[1];
    const session = sessions[seat];
    const write = req.method === "POST";
    const tag = req.headers["x-midway-view"];
    const record = { method: req.method, pathname, seat, tag };
    const respond = (status, type, body) => res.writeHead(status, {
      "Cache-Control": "no-store", "Content-Type": type, "X-Content-Type-Options": "nosniff"
    }).end(body);
    const reply = (status, body = {}) => respond(status, "application/json", JSON.stringify(body));
    try {
      if (pathname === "/favicon.ico") return res.writeHead(204).end();
      if (pathname === playPath) {
        return respond(200, "text/html", `<!doctype html><meta charset="utf-8"><title>Play fixture</title>
          <style>body{margin:0} iframe{display:block;width:100%;height:100vh;border:0}</style>
          <a id="play" href="#play=${encodeURIComponent(lobby)}">Play</a>
          <iframe data-demo-frame title="Glider Circuit" hidden></iframe>
          <script>
            addEventListener("hashchange", show);
            async function show() {
              const selected = location.hash;
              const frame = document.querySelector("iframe");
              const play = document.querySelector("#play");
              if (!selected.startsWith("#play=")) {
                frame.hidden = false;
                play.hidden = false;
                return;
              }
              const target = new URL(decodeURIComponent(selected.slice(6)), location.href);
              if (target.origin !== location.origin || target.search !== ${JSON.stringify(query)}) return;
              const id = /^\\/partida\\/([a-f0-9]{24})$/.exec(
                target.pathname.slice(${circuitBase.length}))?.[1];
              if (id) {
                const list = await fetch(${JSON.stringify(base + "/api/partidas")}).then(response => response.json());
                if (!list.games?.some(game => game.id === id)) return;
              } else if (target.pathname !== ${JSON.stringify(circuitBase + "/")}) return;
              if (location.hash !== selected) return;
              play.hidden = true;
              frame.hidden = false;
              frame.src = target;
            }
            show();
          </script>`);
      }
      if (pathname === circuitBase + "/" || new RegExp("^" + circuitBase + "/partida/[a-f0-9]{24}$").test(pathname)) {
        return respond(200, "text/html", fs.readFileSync(path.join(assetsDir, "index.html"), "utf8")
          .replaceAll("{{CIRCUIT_BASE_PATH}}", circuitBase));
      }
      const asset = pathname.slice(circuitBase.length + 1);
      if (pathname.startsWith(circuitBase + "/") && assets.includes(asset)) {
        return respond(200, mime[path.extname(asset)], fs.readFileSync(path.join(assetsDir, asset)));
      }
      if (pathname !== base + "/api/partidas" && url.search !== query) return reply(404);
      requests.push(record);
      if (pathname !== base + "/api/partidas" || tag) assert.equal(req.headers["x-midway"], "1");
      if (write) {
        assert.equal(req.headers.origin, origin);
        assert.equal(req.headers["content-type"], "application/json");
      }
      if (tag && tag !== session?.tag) return reply(401, { error: session?.tag ? "session_changed" : "session_expired" });
      if (pathname === circuitBase + "/api/access" && !write) {
        if (session?.tag) res.setHeader("X-Midway-View", session.tag);
        return reply(200, { scenarioId, signedIn: Boolean(session?.tag), accountSession: Boolean(session?.tag),
          modes: session?.tag && session.permitted ? ["local"] : [] });
      }
      if (!session?.tag) return reply(401);
      if (pathname === base + "/api/partidas" && !write) {
        const games = session.permitted ? [...admitted.keys()].filter(id => !missing.has(id)).map(id => ({
          id, scenario, side: seat, mode: "local", phase: open(seat, id).game.phase, updatedAt: 1797148800000
        })) : [];
        return reply(200, { games: [{ id: "abcdef".repeat(4), scenario: catalog.main.current.format.metadata.scenario,
          side: "us", mode: "pvp" }, ...games] });
      }
      assert.equal(tag, session.tag, "The client must bind room requests to its original session");
      if (!session.permitted) return reply(403);
      const chunks = [];
      if (write) for await (const chunk of req) chunks.push(chunk);
      const input = write ? JSON.parse(Buffer.concat(chunks).toString()) : null;
      record.input = input;
      if (pathname === circuitBase + "/api/partidas" && write) {
        assert.deepEqual(input, { scenarioId, mode: "local" });
        const created = lifecycle.create(circuit, { mode: "local", players });
        admitted.set(created.roomId, created);
        return reply(201, { id: created.roomId, scenario });
      }
      const match = /^\/api\/partida\/([a-f0-9]{24})\/(estado|orden)$/.exec(pathname.slice(circuitBase.length));
      if (!match || !admitted.has(match[1]) || missing.has(match[1])) return reply(404);
      const [, id, endpoint] = match;
      assert.equal(write, endpoint === "orden");
      let payload;
      try {
        payload = write ? { ...lifecycle.submit(id, principal(seat, id), input), seat } : open(seat, id);
      } catch (error) {
        if (error.message !== "Command rejected") throw error;
        return reply(409, { error: "conflict" });
      }
      const replacement = await afterResponse?.(record, payload);
      return reply(200, replacement ?? payload);
    } catch (error) {
      if (error.code !== "ECONNRESET") errors.push(error);
      if (!res.headersSent) reply(500);
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  t.after(async () => {
    const closed = once(server, "close");
    server.close();
    server.closeAllConnections();
    await closed;
    assert.deepEqual(errors, []);
  });
  return {
    origin, circuitBase, lobby, roomPath, playPath, sessions, open, requests, missing,
    setHook: hook => { afterResponse = hook; },
    restart: () => { lifecycle = createRoomLifecycle(catalog, directory); },
    authenticate: (context, seat) => context.addCookies([{ name: "t05i", value: seat, url: origin, httpOnly: true }])
  };
}

module.exports = { serve };
