"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { account, seatKey, serverOperations, makeRoom, replayPayload, writeRoom, summarize } =
  require("./measure-midway-rooms.cjs");
const { clock, heartbeatMs } = require("./a10b-server-probe.cjs");
const { limitBytes } = require("./a10c-replay-probe.cjs");

const profiles = { smoke: 1, standard: 4 };
const hash = data => createHash("sha256").update(data).digest("hex");
const host = { account, reference: "b3".repeat(32), seat: seatKey };
const guest = { account: "a10c-guest", reference: "b4".repeat(32), seat: "b5".repeat(24) };

function permissions(file, revoked = false) {
  const expiresAt = Date.now() + 3_600_000;
  const store = { schemaVersion: 1, accounts: {}, references: {} };
  for (const user of [host, guest]) {
    store.accounts[user.account] = { enabled: true, subscriptions: { "midway-1942": { status: "approved", expiresAt } } };
    store.references[hash(user.reference)] = { accountId: user.account, expiresAt, revoked: revoked && user === host };
  }
  fs.writeFileSync(file, JSON.stringify(store));
}

function prepare(library, saves) {
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  const now = Date.now();
  const live = makeRoom(catalog, capture, 1642, 0, 2, now, {});
  live.paused = true;
  live.pauseReason = "manual";
  const replay = makeRoom(catalog, capture, 1645, 3, "finish", now, {});
  // Use A10's simulation loop with a real two-human initial state for
  // recipient checks. Both seats are bound before the save is written.
  const { engine, format } = catalog.main.current;
  const pvp = { engine: { create: () => engine.create(), start: engine.start, tick: engine.tick }, format };
  const shared = makeRoom({ main: { current: pvp } }, capture, 1643, 1, "finish", now, {});
  shared.mode = "pvp";
  shared.players.jp = guest.account;
  shared.seats.jp = { hash: hash(guest.seat), revision: 1, recent: [] };
  shared.ready.jp = true;
  function save(room, seed) {
    const bytes = writeRoom(ops, saves, room, {});
    const info = { id: room.id, seed, bytes, version: room.version, definition: room.definition,
      minute: room.state.time, frames: room.history.length, phase: room.state.phase };
    if (room === live) return info;
    assert.equal(room.state.phase, "end");
    const json = JSON.stringify(replayPayload(ops, catalog, room));
    return { ...info, jsonBytes: Buffer.byteLength(json), sha256: hash(json) };
  }
  return { live: save(live, 1642), replay: save(replay, 1645), shared: save(shared, 1643) };
}

function fingerprints(saves) {
  return Object.fromEntries(fs.readdirSync(saves).map(file => {
    const name = path.join(saves, file);
    return [file, { sha256: hash(fs.readFileSync(name)), modified: fs.statSync(name).mtimeMs }];
  }));
}

function receive(port, agent, room, user) {
  const cookie = "eskivoski_access=" + user.reference + "; midway_seat=" + user.seat;
  const digest = createHash("sha256");
  const client = { start: clock(), bytes: 0 };
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, agent, path: "/api/partida/" + room.id + "/repeticion",
      headers: { Cookie: cookie }, signal: AbortSignal.timeout(30_000) }, res => {
      client.headers = clock();
      client.status = res.statusCode;
      client.noStore = res.headers["cache-control"];
      client.contentType = res.headers["content-type"];
      res.on("data", chunk => {
        client.bytes += chunk.length;
        digest.update(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        client.end = clock();
        client.complete = res.complete;
        client.sha256 = digest.digest("hex");
        resolve(client);
      });
    });
    req.on("error", reject);
  });
}

function metrics({ client, server: s }) {
  const hit = s.result === "hit";
  const stages = [s.before, s.projected, s.encoded, s.prepared, s.queued, s.drained, s.after];
  return {
    responseMs: client.end - client.start, headersMs: client.headers - client.start,
    routingAndAccessMs: s.authorized - s.start, lookupMs: s.projectionStart - s.authorized,
    projectionMs: hit ? 0 : s.projectionEnd - s.projectionStart,
    jsonMs: hit ? 0 : s.jsonEnd - s.jsonStart,
    prepareMs: s.result === "miss" ? s.prepareEnd - s.prepareStart : 0,
    endMs: s.sendReturn - s.sendStart, synchronousMs: s.sendReturn - s.start,
    flushMs: s.finish - s.sendStart, receiveMs: client.end - s.sendStart,
    maxDelayMs: Math.max(...s.delaysMs),
    sampledRssGrowth: Math.max(...stages.map(m => m.rss)) - s.before.rss,
    sampledHeapGrowth: Math.max(...stages.map(m => m.heapUsed)) - s.before.heapUsed,
    retainedBytes: s.retainedBytes
  };
}

async function trial(mode, library, saves, access, fixtures, validate) {
  const temp = os.tmpdir();
  const start = clock();
  const child = fork(require.resolve("./a10c-replay-probe.cjs"), [mode], {
    execArgv: ["--expose-gc"], stdio: ["ignore", "ignore", "pipe", "ipc"],
    env: { HOST: "127.0.0.1", PORT: "0", LIBRARY_DIR: library, DATA_DIR: saves,
      MIDWAY_ACCESS_FILE: access, TEMP: temp, TMP: temp, TMPDIR: temp }
  });
  const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  const closed = once(child, "close");
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  const timeout = setTimeout(() => child.kill("SIGKILL"), 90_000);
  async function message(command) {
    const pending = once(child, "message");
    if (command) child.send(command);
    return Promise.race([pending.then(([data]) => data), closed.then(() => {
      throw new Error("Probe closed before replying");
    })]);
  }
  try {
    const ready = await message();
    assert.ok(ready.port > 0 && start <= ready.ready && ready.ready <= clock());
    const { live, replay, shared } = fixtures;
    async function get(room, user, result, status = 200, error) {
      const client = await receive(ready.port, agent, room, user);
      const server = await message("drained");
      assert.ok(client.complete);
      assert.equal(client.status, status);
      assert.equal(client.noStore, "no-store");
      assert.equal(client.contentType, "application/json; charset=utf-8");
      const expected = error && JSON.stringify({ error });
      assert.equal(client.bytes, error ? Buffer.byteLength(expected) : room.jsonBytes);
      assert.equal(client.sha256, error ? hash(expected) : room.sha256);
      assert.equal(server.result, result);
      assert.ok(server.retainedBytes <= limitBytes);
      if (mode === "current") assert.equal(server.retainedBytes, 0);
      else if (!error) assert.equal(server.retainedBytes, room.jsonBytes);
      return { client, server };
    }
    // Warm the connection and the policy read, never the successful path.
    const warm = await get(live, host, "bypass", 403, "unfinished");
    const first = await get(replay, host, mode === "slot" ? "miss" : "current");
    const repeat = await get(replay, host, mode === "slot" ? "hit" : "current");
    const checks = [];
    async function check(name, ...args) {
      const { client, server } = await get(...args);
      checks.push({ name, status: client.status, sha256: client.sha256, result: server.result });
    }
    if (validate) {
      await check("missing seat", replay, { ...host, seat: "" }, "bypass", 401, "seat");
      await check("missing grant", replay, { ...host, reference: "" }, "bypass", 403, "access");
      await check("wrong account", replay, { ...guest, seat: host.seat }, "bypass", 403, "access");
      permissions(access, true);
      await check("revoked", replay, host, "bypass", 403, "access");
      permissions(access);
      await check("unfinished", live, host, "bypass", 403, "unfinished");
      await check("restored", replay, host, "hit");
      await check("different room", shared, host, "miss");
      await check("other seat", shared, guest, "miss");
      await check("same guest", shared, guest, "hit");
      await check("previous room", replay, host, "miss");
    }
    agent.destroy();
    const shutdown = clock();
    const release = await message("close");
    const [exitCode, signal] = await closed;
    const shutdownMs = clock() - shutdown;
    assert.equal(signal, null);
    assert.equal(exitCode, 0);
    assert.equal(release.listening, false);
    assert.equal(release.retainedBytes, 0);
    assert.equal(errors, "");
    return { mode, startupMs: ready.ready - start, ready, warm, first, repeat, checks,
      release, shutdownMs, exitCode };
  } catch (error) {
    if (errors) error.message += "\n" + errors;
    throw error;
  } finally {
    clearTimeout(timeout);
    agent.destroy();
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await closed;
  }
}

function comparison(trials, mode, phase) {
  const rows = trials.filter(t => t.mode === mode).map(t => metrics(t[phase]));
  return Object.fromEntries(Object.keys(rows[0]).map(key => {
    const values = rows.map(row => row[key]);
    return [key, { ...summarize(values), max: Math.max(...values) }];
  }));
}

async function run(library, profile) {
  const startedAt = new Date().toISOString();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "a10c-"));
  try {
    const saves = path.join(root, "saves");
    const access = path.join(root, "access.json");
    fs.mkdirSync(saves);
    permissions(access);
    const start = clock();
    const fixtures = prepare(library, saves);
    const fixtureMs = clock() - start;
    const originals = fingerprints(saves);
    const trials = [];
    for (let round = 0; round < profiles[profile]; round++) {
      for (const mode of round % 2 ? ["slot", "current"] : ["current", "slot"]) {
        trials.push(await trial(mode, library, saves, access, fixtures, false));
        assert.deepEqual(fingerprints(saves), originals);
      }
    }
    const validation = await trial("slot", library, saves, access, fixtures, true);
    assert.deepEqual(fingerprints(saves), originals);
    const summary = {};
    for (const mode of ["current", "slot"]) {
      summary[mode] = { first: comparison(trials, mode, "first"), repeat: comparison(trials, mode, "repeat") };
    }
    return { schemaVersion: 1, startedAt, profile, heartbeatMs, limitBytes, fixtureMs, fixtures, originals,
      environment: { node: process.version, v8: process.versions.v8, os: os.release(), platform: process.platform,
        architecture: process.arch, cpu: os.cpus()[0].model, logicalCpus: os.cpus().length }, summary, trials, validation };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    library: { type: "string" }, profile: { type: "string", default: "smoke" }
  } });
  if (!values.library || !Object.hasOwn(profiles, values.profile)) {
    throw new Error("Usage: node scripts/a10c-replay-study.cjs --library PATH [--profile smoke|standard]");
  }
  console.log(JSON.stringify(await run(path.resolve(values.library), values.profile), null, 2));
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

module.exports = { metrics };
