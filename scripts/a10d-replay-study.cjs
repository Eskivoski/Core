"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once, on } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const { createRequire } = require("node:module");
const os = require("node:os");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { compileFunction } = require("node:vm");
const { makeRoom, summarize } = require("./measure-midway-rooms.cjs");
const { clock, heartbeatMs } = require("./a10b-server-probe.cjs");
const { limitBytes } = require("./a10c-replay-probe.cjs");

const profiles = { smoke: 1, local: 2, standard: 4 };
const pollMs = 20;
const maxPolls = 32;

// Reuse A10C's private fixture builders without running its CLI. The smoke
// profile samples three frames before both the save and reference hash.
function fixturesFromA10C(short) {
  const filename = require.resolve("./a10c-replay-study.cjs");
  const source = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
  const parts = source.split("\nfunction receive(");
  assert.equal(parts.length, 2, "Review A10C fixture boundary");
  const local = createRequire(filename);
  function sampledRoom(...args) {
    const room = makeRoom(...args);
    if (room.state.phase === "end") {
      const frames = room.history;
      room.history = [frames[0], frames[Math.floor(frames.length / 2)], frames.at(-1)];
    }
    return room;
  }
  return compileFunction(parts[0] + "\nreturn { host, guest, prepare, permissions, fingerprints, hash };",
    ["require"], { filename })(name => short && name === "./measure-midway-rooms.cjs"
      ? { ...local(name), makeRoom: sampledRoom } : local(name));
}
const { host, guest, prepare, permissions, fingerprints, hash } = fixturesFromA10C();

function request(port, agent, id, room, user, signal, state = false) {
  const digest = createHash("sha256");
  const chunks = [];
  const client = { id, start: clock(), bytes: 0 };
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, agent, signal,
      path: "/api/partida/" + room.id + (state ? "/estado" : "/repeticion"),
      headers: { "X-A10D": id, Cookie: "eskivoski_access=" + user.reference + "; midway_seat=" + user.seat }
    }, res => {
      client.headers = clock();
      client.status = res.statusCode;
      client.noStore = res.headers["cache-control"];
      client.contentType = res.headers["content-type"];
      res.on("data", chunk => {
        client.bytes += chunk.length;
        digest.update(chunk);
        if (state) chunks.push(chunk);
      });
      res.on("error", reject);
      res.on("end", () => {
        client.end = clock();
        client.complete = res.complete;
        client.sha256 = digest.digest("hex");
        resolve({ client, stateBody: state && Buffer.concat(chunks) });
      });
    });
    req.on("error", reject);
  });
}

function metrics({ client, server: s, polls, snapshot }) {
  const w = s.worker;
  const firstBlock = (w ? s.posted : s.returned) - s.start;
  const lastBlock = w ? s.returned - s.resume : 0;
  const memory = [s.before, s.queuedMemory, snapshot.drained, snapshot.after];
  if (w) memory.push(w.before, w.after);
  const overlap = polls.filter(p => p.start <= client.end && p.end >= client.start);
  return {
    responseMs: client.end - client.start, headersMs: client.headers - client.start,
    routingAndAccessMs: s.authorized - s.start, queueMs: s.wait ? s.admitted - s.wait : 0,
    projectionMs: s.projected - s.project, startupMs: s.launch ? w.ready - s.launch : 0,
    postMs: w ? s.posted - s.post : 0, inputMs: w ? w.received - s.post : 0,
    jsonMs: w ? w.encoded - w.start : s.send - s.jsonStart,
    utf8Ms: w ? w.prepared - w.encoded : 0, transferCallMs: w ? w.sent - w.transfer : 0,
    transferMs: w ? s.arrival - w.transfer : 0, receiptMs: w ? s.resume - w.transfer : 0,
    endMs: s.returned - s.send, flushMs: s.finish - s.send, receiveMs: client.end - s.send,
    mainBusyMs: firstBlock + lastBlock + (w ? s.accepted - s.arrival : 0),
    longestBlockMs: Math.max(firstBlock, lastBlock, w ? s.accepted - s.arrival : 0),
    maxDelayMs: Math.max(...s.delaysMs),
    overlappingPolls: overlap.length, maxPollMs: overlap.length ? Math.max(...overlap.map(p => p.end - p.start)) : null,
    sampledPeakRss: Math.max(...memory.map(m => m.rss)), afterRss: snapshot.after.rss,
    highWaterKiB: snapshot.after.highWaterKiB
  };
}

async function trial(mode, library, saves, access, fixtures, profile) {
  const temp = os.tmpdir();
  const start = clock();
  const child = fork(require.resolve("./a10d-replay-probe.cjs"), [mode], {
    execArgv: ["--expose-gc"], stdio: ["ignore", "ignore", "pipe", "ipc"],
    env: { HOST: "127.0.0.1", PORT: "0", LIBRARY_DIR: library, DATA_DIR: saves,
      MIDWAY_ACCESS_FILE: access, TEMP: temp, TMP: temp, TMPDIR: temp }
  });
  const messages = on(child, "message", { close: ["close"] });
  const closed = once(child, "close");
  const replayAgent = new http.Agent({ keepAlive: true, maxSockets: mode === "validate" ? 3 : 1 });
  const pollAgent = new http.Agent({ keepAlive: true, maxSockets: 1 });
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  const timeout = setTimeout(() => child.kill("SIGKILL"), 90_000);
  async function message(command, expected) {
    if (command) child.send(command);
    const { value, done } = await messages.next();
    assert.ok(!done, "Child closed before replying");
    if (expected) assert.equal(value[0], expected);
    return value[0];
  }
  try {
    const ready = await message();
    assert.ok(ready.port > 0 && start <= ready.ready && ready.ready <= clock());
    const { live, replay } = fixtures;
    async function get(id, room = replay, user = host, status = 200, error, signal) {
      const state = id.startsWith("poll");
      const { client, stateBody } = await request(ready.port, state ? pollAgent : replayAgent, id, room, user,
        signal ?? AbortSignal.timeout(45_000), state);
      assert.ok(client.complete);
      assert.equal(client.status, status, id);
      assert.equal(client.noStore, "no-store");
      assert.equal(client.contentType, "application/json; charset=utf-8");
      if (state) {
        const data = JSON.parse(stateBody);
        assert.equal(data.roomId, live.id);
        assert.equal(data.version, live.version);
        assert.equal(data.game.time, live.minute);
        assert.ok(data.paused);
      } else {
        const expected = error && JSON.stringify({ error });
        assert.equal(client.bytes, error ? Buffer.byteLength(expected) : room.jsonBytes, id);
        assert.equal(client.sha256, error ? hash(expected) : room.sha256, id);
      }
      return client;
    }
    async function measure(id) {
      const polls = [];
      let slots = 0, pending, busy = false;
      function poll() {
        if (slots >= maxPolls) return;
        slots++;
        if (busy) return;
        busy = true;
        pending = get("poll-" + slots, live).then(result => {
          polls.push(result);
          busy = false;
        });
        pending.catch(() => {}); // Await the failed poll after draining the replay.
      }
      const response = get(id);
      response.catch(() => {});
      await message(null, "started");
      poll();
      const timer = setInterval(poll, pollMs);
      let client;
      try {
        client = await response;
      } finally {
        clearInterval(timer);
        await pending;
      }
      const snapshot = await message("snapshot");
      const { events } = snapshot;
      delete snapshot.events;
      const server = events.find(e => e.id === id);
      assert.equal(events.length, polls.length + 1);
      assert.ok(server.delaysMs.length && server.finish && server.start >= client.start && server.start <= client.end);
      for (const p of polls) {
        p.server = events.find(e => e.id === p.id);
        assert.ok(p.server.start >= p.start && p.server.start <= p.end);
      }
      if (mode === "worker") {
        assert.equal(server.worker.detached, true);
        assert.equal(server.worker.size, client.bytes);
        assert.equal(server.worker.sequence, id === "first" ? 1 : 2);
        assert.equal(snapshot.starts, 1);
      } else assert.equal(snapshot.starts, 0);
      return { client, server, polls, slots, skipped: slots - polls.length, snapshot };
    }
    const warm = await get("warm", live, host, 403, "unfinished");
    const baseline = await get("poll-warm", live);
    const idle = await message("snapshot");
    assert.equal(idle.starts, 0);
    const result = mode === "validate" ? await validate(get, message, fixtures, access, profile) :
      { first: await measure("first"), repeat: await measure("repeat") };
    replayAgent.destroy();
    pollAgent.destroy();
    const shutdown = clock();
    const release = await message("close");
    const [exitCode, signal] = await closed;
    const shutdownMs = clock() - shutdown;
    assert.equal(signal, null);
    assert.equal(exitCode, 0);
    assert.equal(errors, "");
    assert.ok(!release.listening && !release.active && !release.waiting);
    assert.equal(release.workers, 0);
    assert.equal(release.starts, release.exits);
    return { mode, startupMs: ready.ready - start, ready, warm, baseline, idle, ...result,
      release, shutdownMs, exitCode };
  } catch (error) {
    if (errors) error.message += "\n" + errors;
    throw error;
  } finally {
    clearTimeout(timeout);
    replayAgent.destroy();
    pollAgent.destroy();
    if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    await closed;
    await messages.return();
  }
}

async function validate(get, message, { live, replay, shared }, access, profile) {
  const checks = [];
  const snapshots = [];
  function check(...args) {
    const pending = get(...args).then(client => checks.push(client));
    pending.catch(() => {}); // The controller can be waiting for a worker event.
    return pending;
  }
  async function snapshot() {
    const state = await message("snapshot");
    assert.ok(!state.active && !state.waiting);
    snapshots.push(state);
    return state;
  }
  const control = command => message(command, "ok");
  const event = expected => message(null, expected);
  await check("missing seat", replay, { ...host, seat: "" }, 401, "seat");
  await check("missing grant", replay, { ...host, reference: "" }, 403, "access");
  await check("mismatch", shared, { ...guest, seat: host.seat }, 403, "access");
  await check("unfinished", live, host, 403, "unfinished");
  assert.equal((await snapshot()).starts, 0);

  await control("hold");
  const active = new AbortController();
  const waiting = new AbortController();
  function cancelled(id, controller) {
    const pending = assert.rejects(get(id, replay, host, 200, undefined, controller.signal), { name: "AbortError" });
    pending.catch(() => {});
    return pending;
  }
  const first = cancelled("cancel active", active);
  await event("held");
  const second = cancelled("cancel waiting", waiting);
  await event("waiting");
  await check("overflow", shared, guest, 503, "busy");
  waiting.abort();
  await second;
  await event("removed");
  active.abort();
  await first;
  await event("cancelled");
  assert.equal((await snapshot()).workers, 0);

  await control("hold");
  const failed = check("crash", replay, host, 503, "worker");
  await event("held");
  const recovered = check("queued guest", shared, guest);
  await event("waiting");
  await control("fail");
  await Promise.all([failed, recovered]);
  const recovery = await snapshot();
  assert.equal(recovery.starts, 3);
  assert.equal(recovery.exits, 2);
  assert.equal(recovery.events.find(e => e.id === "crash").failure, "A10D injected worker failure");

  await control("hold");
  const revoked = check("revoked during work", shared, host, 403, "access");
  await event("held");
  const denied = check("revoked in queue", replay, host, 403, "access");
  await event("waiting");
  permissions(access, true);
  await check("revoked at entry", replay, host, 403, "access");
  await control("continue");
  await Promise.all([revoked, denied]);
  permissions(access);
  await snapshot();

  await control("hold");
  const stale = check("changed revision", replay, host, 403, "stale");
  await event("held");
  await control("revise");
  await control("continue");
  await stale;
  await check("new revision", replay);
  await check("other room", shared);
  await check("other seat", shared, guest);
  await snapshot();

  // An unforced burst complements the deterministic queue exercises.
  if (profile !== "smoke") {
    await Promise.all([check("burst host", replay), check("burst guest", shared, guest)]);
    await snapshot();
  }
  const events = snapshots.flatMap(s => s.events);
  for (const e of events) if (e.admitted) e.queueMs = e.wait ? e.admitted - e.wait : 0;
  for (const c of checks.filter(c => c.status === 200)) {
    const s = events.find(e => e.id === c.id);
    assert.equal(s.worker.id, c.id);
    assert.equal(s.worker.size, c.bytes);
    assert.ok(s.worker.detached);
  }
  const burst = checks.filter(c => c.id.startsWith("burst ")).map(c => {
    const e = events.find(event => event.id === c.id);
    return { id: c.id, responseMs: c.end - c.start, beforeEntryMs: e.start - c.start, queueMs: e.queueMs };
  });
  return { checks, snapshots, burst };
}

function comparison(trials, mode, phase) {
  const samples = trials.filter(t => t.mode === mode).map(t => t[phase]);
  const rows = samples.map(metrics);
  function stats(values) {
    return values.length ? { ...summarize(values), max: Math.max(...values) } : { n: 0 };
  }
  const summary = Object.fromEntries(Object.keys(rows[0]).map(key =>
    [key, stats(rows.map(row => row[key]).filter(v => v !== null))]));
  summary.pollMs = stats(samples.flatMap(({ polls, client }) =>
    polls.filter(p => p.start <= client.end && p.end >= client.start).map(p => p.end - p.start)));
  return summary;
}

function load() {
  const cpus = os.cpus();
  const times = cpus.reduce((result, cpu) => {
    for (const [key, value] of Object.entries(cpu.times)) result[key] = (result[key] || 0) + value;
    return result;
  }, {});
  return { at: clock(), times, freeBytes: os.freemem() };
}

async function run(library, profile) {
  const startedAt = new Date().toISOString();
  const before = load();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "a10d-"));
  try {
    const saves = path.join(root, "saves");
    const access = path.join(root, "access.json");
    fs.mkdirSync(saves);
    permissions(access);
    const start = clock();
    const fixtures = (profile === "smoke" ? fixturesFromA10C(true).prepare : prepare)(library, saves);
    assert.equal(fixtures.replay.frames, profile === "smoke" ? 3 : 421);
    const fixtureMs = clock() - start;
    const originals = fingerprints(saves);
    const trials = [];
    async function sample(mode) {
      const initial = load();
      const result = await trial(mode, library, saves, access, fixtures, profile);
      const final = load();
      assert.deepEqual(fingerprints(saves), originals);
      return { ...result, savesUnchanged: true, load: { initial, final } };
    }
    for (let round = 0; round < profiles[profile]; round++) {
      for (const mode of round % 2 ? ["worker", "current"] : ["current", "worker"]) {
        trials.push(await sample(mode));
      }
    }
    const validation = await sample("validate");
    const summary = {};
    for (const mode of ["current", "worker"]) {
      summary[mode] = { first: comparison(trials, mode, "first"), repeat: comparison(trials, mode, "repeat") };
    }
    return { schemaVersion: 1, startedAt, profile, heartbeatMs, limitBytes, pollMs, maxPolls, fixtureMs,
      fixtures, originals, environment: { node: process.version, v8: process.versions.v8, os: os.release(),
        platform: process.platform, architecture: process.arch, cpu: os.cpus()[0].model, logicalCpus: os.cpus().length,
        totalBytes: os.totalmem(), before, after: load() }, summary, trials, validation };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    library: { type: "string" }, profile: { type: "string", default: "smoke" }
  } });
  if (!values.library || !Object.hasOwn(profiles, values.profile)) {
    throw new Error("Usage: node scripts/a10d-replay-study.cjs --library PATH [--profile smoke|local|standard]");
  }
  console.log(JSON.stringify(await run(path.resolve(values.library), values.profile), null, 2));
}

if (require.main === module) main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

module.exports = { metrics };
