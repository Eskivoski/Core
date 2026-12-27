"use strict";

const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");
const { createPolicy } = require("../authorization/policy.cjs");
const { createRoomLifecycle } = require("./lifecycle.cjs");

const account = /^supabase:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

function pilotPlayers(env, { name, playersFile, seats }) {
  if (!env[playersFile]) return null;
  const auth = new URL(env.MIDWAY_SUPABASE_AUTH_URL || "about:blank");
  const origin = new URL(env.PUBLIC_ORIGIN || "about:blank");
  const local = url => url.protocol === "http:" && url.hostname === "127.0.0.1";
  if (!env.SCENARIO_CATALOG_FILE || env.NODE_ENV === "production" ||
      (env.HOST || "127.0.0.1") !== "127.0.0.1" || !local(auth) || !local(origin) ||
      Number(origin.port || 80) !== Number(env.PORT || 8080) || env.TRUSTED_PROXY_IP ||
      env.MIDWAY_PILOT_LOGIN === "1" || env.MIDWAY_PUBLIC_DEMO_ONLY === "1") {
    throw new Error(name + " pilot requires a local catalog, loopback origin and mock email service without a proxy");
  }
  const players = JSON.parse(fs.readFileSync(env[playersFile], "utf8"));
  if (!players || Object.keys(players).length !== seats.length ||
      new Set(Object.values(players)).size !== seats.length ||
      seats.some(seat => !Object.hasOwn(players, seat) ||
        typeof players[seat] !== "string" || !account.test(players[seat]))) {
    throw new Error(name + " pilot requires two distinct test accounts");
  }
  return players;
}

function localRequest(req) {
  const authority = "127.0.0.1:" + req.socket.localPort;
  return req.socket.remoteAddress === "127.0.0.1" &&
    (req.headers.host === authority || (req.socket.localPort === 80 && req.headers.host === "127.0.0.1")) &&
    !Object.keys(req.headers).some(key => key === "forwarded" || key.startsWith("x-forwarded-"));
}

// Only serve the packaged client. Resolve the whole allowlist before making
// any file public, keeping the account API usable without the optional UI.
function pilotClient(directory, types) {
  const files = new Map();
  function read(name) {
    const file = path.join(directory, name);
    if (!fs.lstatSync(file).isFile()) throw new Error("Invalid pilot file");
    return fs.readFileSync(file);
  }
  try {
    if (!fs.lstatSync(directory).isDirectory()) return null;
    const names = JSON.parse(read("assets.json"));
    if (!Array.isArray(names)) return null;
    for (const name of names) {
      if (typeof name !== "string" || !/^[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+$/.test(name)) return null;
      const extension = path.extname(name);
      const type = types.get(extension);
      if (!type || extension === ".html" || files.has("/" + name)) return null;
      files.set("/" + name, { type, bytes: read(name) });
    }
    return { html: read("index.html").toString("utf8"), files };
  } catch {
    return null;
  }
}

function createLocalPilot({ name, scenarioId, seats, saveDir, clientDir, marker },
  { catalog, dataDir, players, supabase, secretFile, accessFile, types }) {
  if (!Object.hasOwn(catalog.bases, scenarioId)) throw new Error("Missing catalog route for " + scenarioId);
  const directory = path.join(dataDir, saveDir);
  const client = pilotClient(path.join(__dirname, "../../interface", clientDir), types);
  // Only a verified email session can use the local grant. Midway's P1
  // developer sessions, sponsorship and legacy references confer no seats.
  const policy = createPolicy(accessFile, supabase.account);
  const secret = Buffer.from(fs.readFileSync(secretFile, "utf8").trim(), "hex");
  const seatRoot = createHmac("sha256", secret).update(scenarioId + "/seats/v1").digest();
  function seatKeyFor(id, seat, accountId) {
    if (!seats.includes(seat) || players[seat] !== accountId) throw new Error("Invalid pilot binding");
    return createHmac("sha256", seatRoot).update(id + ":" + seat + ":" + accountId).digest("hex").slice(0, 48);
  }
  const rooms = createRoomLifecycle(catalog, directory, { seatKeyFor, scenarioId });
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Invalid save directory for " + name);
  const ids = () => fs.readdirSync(directory).filter(name => /^[a-f0-9]{24}\.bin$/.test(name))
    .map(name => name.slice(0, -4));

  function admission(req) {
    const options = policy.options(req, scenarioId, ["local"]);
    const accountId = supabase.account(req);
    if (!accountId || !options.signedIn) return { signedIn: false, modes: [] };
    const seat = seats.find(key => players[key] === accountId);
    return { signedIn: true, modes: seat ? options.modes : [], seat,
      principal: id => ({ accountId, seatKey: seatKeyFor(id, seat, accountId) }) };
  }

  function games(req) {
    const player = admission(req);
    if (!player.modes.length) return [];
    const result = [];
    for (const id of ids()) {
      try {
        result.push(rooms.summary(id, player.principal(id)));
      } catch (error) {
        if (error.message !== "Room unavailable") throw error;
      }
    }
    return result;
  }

  async function dispatch(req, res, route, pathname, { body, json, framePolicy }) {
    const read = req.method === "GET";
    const write = req.method === "POST";
    const page = read && /^\/partida\/([a-f0-9]{24})$/.exec(pathname);
    const match = /^\/api\/partida\/([a-f0-9]{24})\/(estado|orden)$/.exec(pathname);
    const create = write && pathname === "/api/partidas";
    const state = read && match?.[2] === "estado";
    const submit = write && match?.[2] === "orden";
    const reject = (status, error) => json(res, status, { error });
    if (page || create || state || submit) {
      // Re-read both the session and the individual grant after the last
      // byte. The remaining steps through atomic replacement are synchronous.
      const input = write ? await body(req) : null;
      const player = admission(req);
      if (!player.signedIn) return reject(401, "access");
      if (!player.modes.length) return reject(403, "access");
      if (create) {
        if (input?.scenarioId !== scenarioId) return reject(404, "scenario");
        if (!same(input, { scenarioId, mode: "local" })) return reject(400, "invalid");
        if (ids().length >= 50) return reject(429, "limit");
        const { roomId } = rooms.create(route, { mode: "local", players });
        return json(res, 201, { id: roomId, scenario: route.current.format.metadata.scenario });
      }
      const id = page ? page[1] : match[1];
      const principal = player.principal(id);
      try {
        if (page) rooms.summary(id, principal);
        else {
          const view = state ? rooms.open(id, principal) : rooms.submit(id, principal, input);
          return json(res, 200, { ...view, seat: player.seat });
        }
      } catch (error) {
        if (error.message === "Room unavailable") return reject(404, "missing");
        if (error.message === "Command rejected") return reject(409, "rejected");
        throw error;
      }
    }
    if (page || (read && pathname === "/")) {
      if (!client) return reject(503, "client_unavailable");
      res.setHeader("Content-Security-Policy", framePolicy);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(client.html.replaceAll(marker, route.base));
    }
    const asset = read && client?.files.get(pathname);
    if (!asset) return reject(404, "missing");
    res.writeHead(200, { "Content-Type": asset.type });
    const colors = route.current.scenario.colors;
    if (pathname === "/visual.css" && colors) {
      const variables = palette => Object.entries(palette).map(([key, value]) => "--" + key + ":" + value + ";").join("");
      return res.end(":root{" + variables(colors.ui) + "}:root.contrast{" + variables(colors.contrast) + "}\n" + asset.bytes);
    }
    return res.end(asset.bytes);
  }

  return { admission, games, dispatch };
}

// These descriptors are trusted Core code. Neither a catalog nor a request
// can select a roster, save directory, client package or seat namespace.
function definePilot(config) {
  return {
    scenarioId: config.scenarioId,
    pilotPlayers: env => pilotPlayers(env, config),
    create: options => createLocalPilot(config, options)
  };
}

module.exports = { definePilot, localRequest };
