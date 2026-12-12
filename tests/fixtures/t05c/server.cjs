"use strict";

const { randomUUID } = require("node:crypto");
const { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } = require("node:fs");
const { createServer } = require("node:http");
const path = require("node:path");
const { deserialize, serialize } = require("node:v8");
const { loadCircuit } = require("../../../server/adapters/air-navigation/simulation.cjs");

const host = "127.0.0.1";
const sessionId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const staticFiles = {
  "/": ["index.html", "text/html"],
  "/circuit.css": ["circuit.css", "text/css"],
  "/circuit.js": ["circuit.js", "text/javascript"],
  "/messages.js": ["messages.js", "text/javascript"]
};

function json(response, status, data) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(data));
}

async function readCommand(request) {
  if (request.headers["content-type"] !== "application/json") return null;
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes <= 2048) chunks.push(chunk);
  }
  if (bytes > 2048) return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function createCircuitServer(saveDir) {
  mkdirSync(saveDir, { recursive: true });
  const { engine, format } = loadCircuit(path.join(__dirname, "..", "t05a"));
  const firstViewer = engine.create().state.active;
  const assets = new Map(Object.entries(staticFiles).map(([url, [filename, type]]) =>
    [url, { body: readFileSync(path.join(__dirname, filename)), type }]));
  const savePath = id => path.join(saveDir, id + ".bin");

  function freshRoom(id) {
    return { id, activeAt: Date.now(), ...format.metadata, ...engine.create() };
  }

  function writeSave(room) {
    const revision = randomUUID();
    const filename = savePath(room.id);
    const temporary = filename + "." + revision + ".tmp";
    try {
      writeFileSync(temporary, serialize({ revision, room }), { flag: "wx" });
      renameSync(temporary, filename);
    } finally {
      rmSync(temporary, { force: true });
    }
    return revision;
  }

  function readSave(id) {
    let bytes;
    try {
      bytes = readFileSync(savePath(id));
    } catch (error) {
      if (error.code === "ENOENT") return null;
      throw error;
    }
    const { revision, room } = deserialize(bytes);
    if (!sessionId.test(revision)) throw new Error("Invalid circuit revision");
    return { revision, room: format.recover(room, id) };
  }

  function sendView(response, room, revision) {
    const viewer = room.state.active ?? firstViewer;
    json(response, 200, { revision, view: engine.project(room, viewer) });
  }

  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("X-Content-Type-Options", "nosniff");
    const port = server.address().port;
    const authority = host + ":" + port;
    if (request.headers.host !== authority) return json(response, 403, { error: "requestRejected" });
    const origin = "http://" + authority;
    if (!URL.canParse(request.url, origin)) return json(response, 400, { error: "requestRejected" });
    const url = new URL(request.url, origin);
    const asset = assets.get(url.pathname);
    if (request.method === "GET" && asset) {
      response.writeHead(200, {
        "Content-Type": asset.type + "; charset=utf-8",
        "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'"
      });
      return response.end(asset.body);
    }

    const reading = request.method === "GET" && url.pathname === "/api/circuit";
    const resetting = request.method === "POST" && url.pathname === "/api/reset";
    const acting = request.method === "POST" && url.pathname === "/api/order";
    if (!reading && !resetting && !acting) return json(response, 404, { error: "requestRejected" });
    if (!reading && request.headers.origin !== origin) {
      return json(response, 403, { error: "requestRejected" });
    }

    try {
      const command = reading ? null : await readCommand(request);
      if (!reading && typeof command?.revision !== "string") {
        return json(response, 400, { error: "requestRejected" });
      }
      const sessionCookie = "t05c-session-" + port;
      const id = request.headers.cookie?.split(/;\s*/).find(value => value.startsWith(sessionCookie + "="))
        ?.slice(sessionCookie.length + 1);
      const saved = sessionId.test(id) ? readSave(id) : null;
      if (reading && !saved) {
        const room = freshRoom(randomUUID());
        const revision = writeSave(room);
        response.setHeader("Set-Cookie", sessionCookie + "=" + room.id + "; HttpOnly; SameSite=Strict; Path=/");
        return sendView(response, room, revision);
      }
      if (reading) return sendView(response, saved.room, saved.revision);
      if (saved?.revision !== command.revision) return json(response, 409, { error: "stale" });

      const room = resetting ? freshRoom(id) : saved.room;
      if (acting) {
        try {
          engine.act(room, room.state.active, command.order);
        } catch {
          return json(response, 422, { error: "actionRejected" });
        }
        room.activeAt = Date.now();
      }
      return sendView(response, room, writeSave(room));
    } catch (error) {
      console.error("Circuit request failed:", error.message);
      return json(response, 500, { error: "saveUnavailable" });
    }
  });
  return server;
}

module.exports = { createCircuitServer, host };
