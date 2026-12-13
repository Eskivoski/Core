"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { isDeepStrictEqual: same } = require("node:util");
const { deserialize } = require("node:v8");
const { localServer, midway } = require("./scenario-fixture.cjs");
const { inventory, read, verify } = require("./v06-copies.cjs");

const circuit = "t05a-circuit";
const air = "battle-of-britain-1940";
const accounts = ["host", "one", "two"];
const list = "/pilot/api/partidas";
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

function stage(source, scratch, historical) {
  const { Core, Website, Library } = source;
  const name = historical ? "historical" : "family";
  const website = path.join(scratch, name);
  const script = path.join(Website, "scripts", "stage-" + name + "-pilot.cjs");
  execFileSync(process.execPath, [script, website], { cwd: Website, timeout: 30000,
    env: { TEMP: scratch, TMP: scratch, TMPDIR: scratch } });
  const catalogFile = path.join(scratch, name + ".json");
  const entries = [
    { id: midway, launchBase: "./", libraryDir: Library },
    { id: circuit, launchBase: "circuit/", libraryDir: path.join(Core, "tests/fixtures/t05a") }
  ];
  if (historical) entries.push({ id: air, launchBase: "britain/", libraryDir: Library });
  write(catalogFile, entries);
  return { serverFile: path.join(Core, "server/server.cjs"), website, catalogFile, historical, Library };
}

// Keep scenario IDs and version numbers. Withdraw the actual revisions,
// then supply them again from the intact export via previousLibraries.
function alternate(target, scratch, restore) {
  const entries = read(target.catalogFile);
  for (const entry of entries.slice(1)) {
    const original = entry.libraryDir;
    entry.libraryDir = path.join(scratch, entry.id);
    if (restore) {
      entry.previousLibraries = [original];
      continue;
    }
    fs.cpSync(original, entry.libraryDir, { recursive: true, errorOnExist: true, force: false });
    const dir = path.join(entry.libraryDir, "scenarios", entry.id);
    const file = path.join(dir, entry.id === air ? "deployment/balance.json" : "objectives.json");
    const data = read(file);
    if (entry.id === air) data.pointsPerRound++;
    else data.route.reverse();
    write(file, data);
  }
  const catalogFile = path.join(scratch, restore ? "restored.json" : "missing.json");
  write(catalogFile, entries);
  return { ...target, catalogFile };
}

async function start(t, previous) {
  const server = await localServer(t, { serverFile: previous.serverFile, payments: true,
    prepare({ root, users, host, store }) {
      const account = name => "supabase:" + users[name + "@example.test"];
      const grant = host.subscriptions[midway];
      host.subscriptions = { [midway]: grant, [circuit]: { ...grant }, [air]: { ...grant } };
      store.accounts[account("one")] = { enabled: true, subscriptions: { [air]: { ...grant } } };
      store.accounts[account("two")] = { enabled: true, subscriptions: { [circuit]: { ...grant } } };
      const roster = path.join(root, "circuit.json");
      write(roster, { luna: account("host"), sol: account("two") });
      write(path.join(root, "air.json"), { raf: account("host"), lw: account("one") });
      return { website: previous.website, catalogFile: previous.catalogFile,
        settings: { CIRCUIT_PILOT_PLAYERS_FILE: roster, MIDWAY_PILOT_ORGANIZATION: "1" } };
    }
  });
  return connect(server, server.root, previous);
}

async function connect(server, root, target) {
  const settings = (await server.request("/pilot/web/pilot-settings.js")).data;
  assert.equal(settings, fs.readFileSync(path.join(target.website, "pilot-settings.js"), "utf8"));
  assert.ok(settings.includes(target.historical ? "historicalPilot = true" : circuit));
  const cookies = {};
  for (const name of accounts) cookies[name] = await server.login(name);
  async function request(name, url, body, status) {
    return (await server.request(url, cookies[name], body, status)).data;
  }
  // Interrupt a real request after Core accepts its headers, with its last
  // byte still unsent. Never wait for a graceful shutdown on an open body.
  async function interrupt({ room, name, input }) {
    const body = Buffer.from(JSON.stringify(input));
    const req = http.request(server.origin + room.url("orden"), {
      method: "POST", signal: AbortSignal.timeout(6000),
      headers: { Cookie: cookies[name], "X-Midway": "1", "Content-Type": "application/json",
        Expect: "100-continue", "Content-Length": body.length }
    });
    await once(req, "continue");
    const closed = new Promise(resolve => req.once("close", resolve));
    let failure;
    req.on("error", error => { failure = error; });
    try {
      await new Promise((resolve, reject) => req.write(body.subarray(0, -1), error => error ? reject(error) : resolve()));
      const stopping = server.stop();
      req.destroy();
      await Promise.all([stopping, closed]);
      assert.ok(!failure || failure.code === "ECONNRESET", "Unexpected request failure during stop");
    } finally {
      req.destroy();
    }
  }
  return { server, root, request, interrupt, target };
}

const routes = {
  [midway]: { base: "", folder: "", seats: { host: "us", one: "jp" } },
  [circuit]: { base: "/circuit", folder: "circuit/", seats: { host: "luna", two: "sol" } },
  [air]: { base: "/britain", folder: "historical-air/", seats: { host: "raf", one: "lw" } }
};

async function create(p, scenarioId, speed = 1) {
  const { base, folder, seats } = routes[scenarioId];
  const api = "/pilot" + base + "/api";
  const query = "?scenarioId=" + scenarioId;
  const options = scenarioId === midway ? { mode: "pvp", side: "us", speed } : { mode: "local" };
  const { id } = await p.request("host", api + "/partidas" + query, { scenarioId, ...options }, 201);
  assert.match(id, /^[a-f0-9]{24}$/);
  const url = endpoint => api + "/partida/" + id + "/" + endpoint + query;
  if (scenarioId === midway) {
    const { invite } = await p.request("host", url("estado"));
    await p.request("one", url("entrar"), { invite });
  }
  return { id, scenarioId, seats, file: "saves/" + folder + id + ".bin", url };
}

const state = (p, room, name) => p.request(name, room.url("estado"));
const turn = ({ epoch, revision }, order) => ({ epoch, revision, order });
async function play(p, room, name, action) {
  const view = await state(p, room, name);
  const input = room.scenarioId === midway
    ? { epoch: view.epoch, revision: view.revision, cmd: action, id: randomUUID() }
    : turn(view, action ?? view.game.actions[0]);
  const next = await p.request(name, room.url("orden"), input);
  assert.equal(next.revision, view.revision + 1);
  return next;
}

function revokeSol(p) {
  const file = path.join(p.root, "access.json");
  const store = read(file);
  const { sol } = read(path.join(p.root, "circuit.json"));
  store.accounts[sol].subscriptions[circuit].status = "revoked";
  write(file, store);
}

// Wait for the next full minute (a replay sample) on the real server
// clock. Both seats agree to pause before taking a checkpoint.
async function advanceMidway(p, room) {
  const before = await state(p, room, "host");
  const command = before.game.phase === "setup" ? { kind: "ready" } : { kind: "pause", paused: true };
  await play(p, room, "host", command);
  let running = await play(p, room, "one", command);
  const signal = AbortSignal.timeout(12000);
  const sample = Math.floor(before.game.time) + 1;
  while (running.game.time < sample) {
    assert.ok(running.game.phase === "play" && !running.paused);
    await delay(100, null, { signal });
    running = await state(p, room, "host");
  }
  const pause = { kind: "pause", paused: false };
  await play(p, room, "host", pause);
  const frozen = await play(p, room, "one", pause);
  assert.ok(frozen.game.phase === "play" && frozen.paused && frozen.pauseReason === "agreed");
  assert.ok(frozen.game.time >= running.game.time);
  return frozen.game.time;
}

// Only use the pre-stop room inventory to decide what must reopen. My Games
// silently omits inaccessible rooms, so probe those routes directly too.
async function inspect(p, rooms, recovering) {
  const listings = {};
  for (const name of accounts) {
    const rows = (await p.request(name, list)).games;
    assert.ok(rows.every(row => rooms.some(room => room.id === row.id)), "Unexpected game after restart");
    assert.equal(new Set(rows.map(row => row.id)).size, rows.length, "Duplicate listing");
    listings[name] = rows;
  }
  const result = [];
  const missing = [];
  for (const room of rooms) {
    const { scenarioId, seats, url } = room;
    const views = {};
    const summaries = {};
    for (const name of accounts) {
      const row = listings[name].find(entry => entry.id === room.id);
      if (!seats[name] || room.revoked === name) {
        assert.ok(!row, "Unexpected game listing");
        const unavailable = (scenarioId === air && !p.target.historical) ||
          (scenarioId === midway && p.target.disableOrganization);
        const status = unavailable ? 404 : scenarioId === midway ? 401 : 403;
        await p.request(name, url("estado"), undefined, status);
        await p.request(name, url("orden"), {}, status);
        continue;
      }
      if (!row) {
        const status = scenarioId === midway ? 409 : 404;
        const denial = await p.request(name, url("estado"), undefined, status);
        if (status === 409) assert.equal(denial.error, "incompatible_room");
        await p.request(name, url("orden"), {}, status);
        missing.push(scenarioId + "/" + seats[name]);
        continue;
      }
      const view = await state(p, room, name);
      assert.ok(row.scenario.id === scenarioId && row.phase === view.game.phase && row.side === seats[name]);
      assert.ok(view.roomId === room.id && (view.seat ?? view.game.human) === seats[name]);
      if (scenarioId === midway && name === "host") {
        assert.equal(view.invitationQuota.used, 1);
        assert.equal(view.invitationQuota.scenarioUsed, true);
      }
      if (recovering) {
        assert.ok(same(row, room.summaries[name]), "Changed game listing");
        const prior = room.views[name];
        assert.ok(prior.epoch !== view.epoch, "Reused command epoch");
        const expected = { ...prior, epoch: view.epoch };
        if (scenarioId === midway) expected.rivalConnected = view.rivalConnected;
        assert.ok(same(view, expected), "Changed state or permissions for " + scenarioId + " " + seats[name]);
      }
      views[name] = view;
      summaries[name] = row;
    }
    result.push({ ...room, views, summaries });
  }
  if (missing.length) throw new Error("Unavailable: " + missing.join(", "));
  return result;
}

const bytes = (p, room) => fs.readFileSync(path.join(p.root, room.file));

async function stop(p, rooms, incomplete) {
  const reports = await inspect(p, rooms, false);
  // No clock is running. All complete orders returned and the fixture waits
  // for child close. A graceful SIGTERM may reserialize Midway on POSIX.
  const before = rooms.map(room => bytes(p, room));
  if (incomplete) await p.interrupt(incomplete);
  else await p.server.stop();
  rooms.forEach((room, i) => {
    const after = bytes(p, room);
    assert.ok(before[i].equals(after) || (room.scenarioId === midway &&
      same(deserialize(before[i]), deserialize(after))), "Changed room on stop");
  });
  const snapshot = { root: p.root, rooms: reports, files: inventory(p.root) };
  verify(snapshot);
  return snapshot;
}

async function reopen(server, target, snapshot) {
  verify(snapshot);
  const { root, rooms } = snapshot;
  Object.assign(server.overrides, {
    LIBRARY_DIR: target.Library, SCENARIO_CATALOG_FILE: target.catalogFile,
    MIDWAY_WEBSITE_PREVIEW_DIR: target.website, DATA_DIR: path.join(root, "saves"),
    MIDWAY_PILOT_ORGANIZATION: target.disableOrganization ? "" : "1",
    MIDWAY_SESSION_SECRET_FILE: path.join(root, "auth.key"), MIDWAY_ACCESS_FILE: path.join(root, "access.json"),
    MIDWAY_PAYMENTS_FILE: path.join(root, "p1.json"), CIRCUIT_PILOT_PLAYERS_FILE: path.join(root, "circuit.json"),
    HISTORICAL_PILOT_PLAYERS_FILE: target.historical ? path.join(root, "air.json") : ""
  });
  try {
    await server.start({ coreServer: target.serverFile });
    const p = await connect(server, root, target);
    await inspect(p, rooms, true);
    verify(snapshot);
    return p;
  } catch (error) {
    await server.stop();
    throw error;
  }
}

module.exports = { stage, alternate, start, create, midway, circuit, air, state, turn, play, advanceMidway,
  revokeSol, bytes, stop, reopen };
