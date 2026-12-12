"use strict";

const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const scenario = require("../t06a/scenario.json");
const { createAuthority, openAuthority } = require("../t06c/authority.cjs");

const host = "127.0.0.1";
const assets = new Map([
  ["/", ["index.html", "text/html"]], ["/sky.css", ["sky.css", "text/css"]],
  ["/sky.js", ["sky.js", "text/javascript"]], ["/messages.js", ["messages.js", "text/javascript"]],
  ["/sky.svg", ["sky.svg", "image/svg+xml"]]
]);

function outsideCheckout(destination) {
  let existing = path.resolve(destination);
  while (!fs.existsSync(existing)) {
    if (path.dirname(existing) === existing) throw new Error("Missing volume");
    existing = path.dirname(existing);
  }
  const root = fs.realpathSync(path.resolve(__dirname, "../../.."));
  const relative = path.relative(root, fs.realpathSync(existing));
  if (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep)) {
    throw new Error("Keep Paper Sky data outside the checkout");
  }
}

function openExercise(directory) {
  outsideCheckout(directory || os.tmpdir());
  if (!directory) directory = fs.mkdtempSync(path.join(os.tmpdir(), "paper-sky-"));
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "exercise.json");
  if (!fs.existsSync(file)) {
    if (fs.readdirSync(directory).length) throw new Error("Expected an empty Paper Sky directory");
    const roomId = randomBytes(12).toString("hex");
    const seats = createAuthority(directory, roomId).map(actor => ({ key: randomUUID(), actor }));
    fs.writeFileSync(file, JSON.stringify({ roomId, seats }), { flag: "wx", mode: 0o600 });
  }
  const { roomId, seats } = JSON.parse(fs.readFileSync(file, "utf8"));
  if (seats.length !== 2 || new Set(seats.map(s => s.key)).size !== 2 ||
      seats.some(s => typeof s.key !== "string" || s.key.length !== 36)) {
    throw new Error("Invalid private links");
  }
  return { directory: path.resolve(directory), roomId, seats };
}

// Menu hints use only projected counters and the seat's own assignment list.
// The caller can bypass the menu entirely. Only T06C can admit an order.
function menu(counters, side) {
  const bases = scenario.assignments.filter(a => a.side === side).map(a => a.id);
  return counters.map(source => {
    const targets = counters.filter(c => c !== source && c.entryId === source.entryId &&
      c.assignmentId === source.assignmentId).map(c => c.ref.instanceId);
    const assignments = bases.filter(id => id !== source.assignmentId);
    const actions = [];
    if (source.elements.length > 1) actions.push({ kind: "split" });
    if (scenario.allowReassignment && assignments.length) actions.push({ kind: "reassign", assignments });
    if (targets.length && source.elements.length > 1) actions.push({ kind: "reorganize", targets });
    if (targets.length) actions.push({ kind: "merge", targets });
    return { id: source.ref.instanceId, actions };
  });
}

async function body(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size <= 4096) chunks.push(chunk);
  }
  if (size > 4096 || request.headers["content-type"] !== "application/json") return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

function createExercise({ directory, delay = 2200, replayFor = [] } = {}) {
  const exercise = openExercise(directory);
  const { seats, roomId } = exercise;
  const room = openAuthority(exercise.directory, roomId, { replayFor });
  for (const { actor } of seats) room.view(actor);

  // The second admission on each seat is the rejection demonstration.
  // Pending tickets survive a restart and exact retries never reset the timer.
  const timers = new Map();
  function schedule() {
    for (const ticket of room.adapter.pending()) {
      if (timers.has(ticket.token)) continue;
      timers.set(ticket.token, setTimeout(() => {
        timers.delete(ticket.token);
        try {
          room.adapter.settle(ticket, ticket.request.revision === 1 ? "rejected" : "confirmed");
        } catch {
          console.error("Could not settle a Paper Sky order. Check the exercise directory.");
        }
      }, delay));
    }
  }

  function project(actor) {
    const view = room.view(actor);
    return {
      player: actor.playerId, side: actor.side, view,
      replay: replayFor.includes(actor.playerId), menu: view.pending ? [] : menu(view.counters, actor.side)
    };
  }

  const server = http.createServer(async (request, response) => {
    const { method, url, headers } = request;
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    response.setHeader("Content-Security-Policy",
      "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
    function json(status, value) {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(value));
    }

    const authority = host + ":" + server.address().port;
    if (headers.host !== authority || (method === "POST" && headers.origin !== "http://" + authority)) {
      return json(403, { error: "denied" });
    }
    try {
      if (method === "GET" && assets.has(url)) {
        const [file, type] = assets.get(url);
        const data = fs.readFileSync(path.join(__dirname, file));
        response.writeHead(200, { "Content-Type": type + "; charset=utf-8" });
        return response.end(data);
      }
      const seat = seats.find(({ key }) => headers.authorization === "Bearer " + key);
      if (!seat) return json(403, { error: "denied" });
      const { actor } = seat;
      if (method === "GET" && url === "/view") return json(200, project(actor));
      if (method === "GET" && url === "/replay") return json(200, room.replay(actor));
      if (method === "POST" && url === "/orders") {
        const receipt = room.submit(actor, await body(request));
        if (receipt.status === "pending") schedule();
        return json(200, { receipt, ...project(actor) });
      }
      json(404, { error: "unknown" });
    } catch (error) {
      if (error.message === "Access denied") return json(403, { error: "denied" });
      if (error.message === "Invalid request") return json(422, { error: "invalid" });
      if (["Stale revision", "Pending request", "Request ID conflict"].includes(error.message)) {
        return json(409, { error: "conflict" });
      }
      json(500, { error: "unavailable" });
    }
  });

  server.on("listening", schedule);
  server.on("close", () => {
    for (const timer of timers.values()) clearTimeout(timer);
  });
  const links = () => Object.fromEntries(seats.map(({ actor, key }) =>
    [actor.playerId, "http://" + host + ":" + server.address().port + "/#" + key]));
  return { server, links, directory: exercise.directory };
}

module.exports = { createExercise, host, outsideCheckout };
