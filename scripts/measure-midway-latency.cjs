"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { parseArgs } = require("node:util");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { account, seatKey, serverOperations, makeRoom, replayPayload, writeRoom, summarize } =
  require("./measure-midway-rooms.cjs");
const { clock, heartbeatMs } = require("./a10b-server-probe.cjs");

const seed = 1642;
const reference = "b3".repeat(32);
const digest = value => createHash("sha256").update(value).digest("hex");
const savePeriodMs = 5000;
const cases = { baseline: [false, false], saves: [true, false], replay: [false, true], combined: [true, true] };
const profiles = {
  smoke: {
    backgroundRooms: 1, backgroundMinute: 2, beforeMs: 180, afterMs: 360, probeMs: 45, commandMs: 120,
    replayOffsets: [35], orders: [["baseline", "saves", "replay", "combined"]]
  },
  standard: {
    backgroundRooms: 2, backgroundMinute: 360, beforeMs: 300, afterMs: 650, probeMs: 20, commandMs: 65,
    replayOffsets: [-15, 55, 120],
    orders: [["baseline", "saves", "replay", "combined"], ["combined", "replay", "saves", "baseline"],
      ["saves", "combined", "baseline", "replay"]]
  }
};

function prepare(library, root, profile) {
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  const activeAt = Date.now();
  const make = (index, minutes) => makeRoom(catalog, capture, seed + index, index, minutes, activeAt, {});
  const probe = make(0, 2);
  probe.paused = true;
  probe.pauseReason = "manual";
  const background = Array.from({ length: profile.backgroundRooms }, (_, i) => make(i + 1, profile.backgroundMinute));
  const finished = make(background.length + 1, "finish");
  assert.equal(finished.state.phase, "end");
  const json = JSON.stringify(replayPayload(ops, catalog, finished));
  const originalDir = path.join(root, "originals");
  fs.mkdirSync(originalDir);
  const rooms = [probe, ...background, finished].map(room => ({
    id: room.id, minute: room.state.time, phase: room.state.phase, initialVersion: room.version,
    frames: room.history.length, bytes: writeRoom(ops, originalDir, room, {}), definition: room.definition
  }));
  const access = path.join(root, "access.json");
  const expiresAt = activeAt + 3_600_000;
  fs.writeFileSync(access, JSON.stringify({
    schemaVersion: 1,
    accounts: { [account]: { enabled: true, subscriptions: { "midway-1942": { status: "approved", expiresAt } } } },
    references: { [digest(reference)]: { accountId: account, expiresAt } }
  }));
  return {
    originalDir, access, probe: rooms[0], background: rooms.slice(1, -1), rooms,
    replay: { ...rooms.at(-1), sha256: digest(json), jsonBytes: Buffer.byteLength(json) }
  };
}

async function withServer(library, dataDir, access, work) {
  const temp = os.tmpdir();
  const child = fork(require.resolve("./a10b-server-probe.cjs"), {
    execArgv: [], env: { HOST: "127.0.0.1", PORT: "0", LIBRARY_DIR: library, DATA_DIR: dataDir,
      MIDWAY_ACCESS_FILE: access, TEMP: temp, TMP: temp, TMPDIR: temp },
    stdio: ["ignore", "ignore", "pipe", "ipc"]
  });
  const closed = once(child, "close");
  const message = async () => (await Promise.race([
    once(child, "message", { signal: AbortSignal.timeout(10_000) }),
    // See the stderr collected through close if the child exits early.
    closed.then(([code, signal]) => { throw new Error("Server closed: " + (signal ?? code)); })
  ]))[0];
  const agents = Array.from({ length: 3 }, () => new http.Agent({ keepAlive: true, maxSockets: 1 }));
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
  let pendingId = 0;
  function request(port, kind, url, body) {
    const id = String(++pendingId);
    const input = body === undefined ? undefined : JSON.stringify(body);
    const observation = { id, kind, start: clock(), bytes: 0 };
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: "127.0.0.1", port, path: url, agent: agents[kind === "replay" ? 2 : kind === "order" ? 1 : 0],
        method: input === undefined ? "GET" : "POST", signal: AbortSignal.timeout(10_000),
        headers: { Cookie: "eskivoski_access=" + reference + "; midway_seat=" + seatKey, "X-A10B-Probe": id,
          ...(input === undefined ? {} : { "Content-Type": "application/json", "X-Midway": "1" }) }
      }, res => {
        observation.headers = clock();
        const chunks = [];
        const hash = kind === "replay" ? createHash("sha256") : null;
        res.on("data", chunk => {
          observation.bytes += chunk.length;
          if (hash) hash.update(chunk);
          else chunks.push(chunk);
        });
        res.on("error", reject);
        res.on("end", () => {
          observation.end = clock();
          if (res.statusCode !== 200 || !res.complete) {
            reject(new Error(url + " returned " + res.statusCode + " " + Buffer.concat(chunks).toString()));
            return;
          }
          resolve({ observation, sha256: hash?.digest("hex"), body: hash ? undefined : Buffer.concat(chunks) });
        });
      });
      req.once("finish", () => { observation.sent = clock(); });
      req.on("error", reject);
      req.end(input);
    });
  }
  try {
    const ready = await message();
    assert.ok(ready.port > 0);
    async function sample(command) {
      const pending = message();
      const sent = clock();
      child.send(command);
      const result = await pending;
      const received = clock();
      assert.ok(sent <= result.time && result.time <= received, "Driver and server monotonic clocks differ");
      return { ...result, roundTripMs: received - sent };
    }
    const result = await work({
      ready: ready.time, sample, request: (kind, url, body) => request(ready.port, kind, url, body)
    });
    assert.equal(errors, "", errors);
    return result;
  } catch (error) {
    if (errors) error.message += "\n" + errors;
    throw error;
  } finally {
    for (const agent of agents) agent.destroy();
    child.kill();
    await closed;
  }
}

const route = (room, endpoint) => "/api/partida/" + room.id + "/" + endpoint;

async function state(server, room) {
  const response = await server.request("state", route(room, "estado"));
  const data = JSON.parse(response.body);
  assert.equal(data.roomId, room.id);
  assert.deepEqual(data.definition, room.definition);
  assert.equal(data.game.phase, room.phase);
  assert.equal(data.game.time, room.minute, "A background room advanced during the save window");
  return { ...response, data };
}

async function order(server, room, view, cmd) {
  const response = await server.request("order", route(room, "orden"), {
    id: randomUUID(), epoch: view.epoch, revision: view.revision, cmd
  });
  const data = JSON.parse(response.body);
  assert.equal(data.revision, view.revision + 1);
  return { ...response, data };
}

async function replay(server, finished) {
  const { observation, sha256 } = await server.request("replay", route(finished, "repeticion"));
  assert.equal(observation.bytes, finished.jsonBytes);
  assert.equal(sha256, finished.sha256);
  return { ...observation, sha256 };
}

async function verifyRooms(server, fixtures) {
  const verified = [];
  for (const room of fixtures.rooms) {
    const { data } = await state(server, room);
    verified.push({ roomId: room.id, minute: data.game.time, phase: data.game.phase,
      version: data.version, revision: data.revision, paused: data.paused, pauseReason: data.pauseReason });
  }
  return verified;
}

const overlapMs = (aStart, aEnd, bStart, bEnd) => Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart));
const intersects = (...intervals) => overlapMs(...intervals) > 0;
const stats = values => values.length ? { ...summarize(values), max: Math.max(...values) } : { n: 0 };

function describe(probes, heartbeats, periodic, orderSaves, gc) {
  const summary = {};
  for (const kind of ["state", "order", "replay"]) {
    const reads = probes.filter(probe => probe.kind === kind);
    summary[kind] = {
      latencyMs: stats(reads.map(read => read.end - read.start)),
      untilHeadersMs: stats(reads.map(read => read.headers - read.start)),
      untilServerEntryMs: stats(reads.map(read => read.server.start - read.start)),
      ...Object.fromEntries(["pendingDuringSave", "beforeServerEntryDuringSave", "pendingDuringReplay",
        "beforeServerEntryDuringReplayWork"].map(key => {
        const exposed = reads.filter(read => read[key]);
        return [key, stats(exposed.map(read => read.end - read.start))];
      }))
    };
  }
  summary.eventLoopDelayMs = stats(heartbeats.map(tick => tick.delayMs));
  summary.periodicSaveMs = stats(periodic.map(save => save.end - save.start));
  summary.periodicSerializeMs = stats(periodic.map(save => save.serializedAt - save.start));
  summary.periodicWriteMs = stats(periodic.map(save => save.writtenAt - save.writeStartedAt));
  summary.periodicRenameMs = stats(periodic.map(save => save.end - save.renameStartedAt));
  summary.orderSaveMs = stats(orderSaves.map(save => save.end - save.start));
  const replaySpans = probes.filter(probe => probe.kind === "replay").map(probe => probe.server);
  summary.replayBeforeJsonMs = stats(replaySpans.map(span => span.jsonStartedAt - span.start));
  summary.replayJsonMs = stats(replaySpans.map(span => span.endCalledAt - span.jsonStartedAt));
  summary.replayEndMs = stats(replaySpans.map(span => span.end - span.endCalledAt));
  summary.gcMs = stats(gc.map(entry => entry.durationMs));
  return summary;
}

async function measureWindow(server, fixtures, profile, name, round) {
  const [saveEnabled, replayEnabled] = cases[name];
  const startup = await verifyRooms(server, fixtures);
  const probe = fixtures.probe;
  let view = (await state(server, probe)).data;
  for (const room of fixtures.background) {
    const { data } = await state(server, room);
    assert.equal(data.paused, true);
    const speed = await order(server, room, data, { kind: "speed", speed: .5 });
    if (saveEnabled) {
      const resumed = await order(server, room, speed.data, { kind: "pause", paused: true });
      assert.equal(resumed.data.paused, false);
    }
  }
  // Warm the order connection and path before taking samples in every case.
  view = (await order(server, probe, view, { kind: "speed", speed: 1 })).data;
  const target = profile === profiles.smoke && !saveEnabled ? clock() + profile.beforeMs + 85 : server.ready + savePeriodMs;
  const start = target - profile.beforeMs;
  const end = target + profile.afterMs;
  await sleep(Math.max(0, start - 60 - clock()));
  const before = await server.sample("clock");

  const observations = [];
  const skipped = { state: 0, order: 0, replay: 0 };
  const active = {};
  const jobs = [];
  for (let due = start; due < end; due += profile.probeMs) jobs.push({ due, kind: "state" });
  for (let due = start + 7; due < end; due += profile.commandMs) jobs.push({ due, kind: "order" });
  if (replayEnabled) jobs.push({ due: target + profile.replayOffsets[round], kind: "replay" });
  jobs.sort((a, b) => a.due - b.due);

  async function runJob({ due, kind }) {
    if (active[kind] || clock() >= end) {
      skipped[kind]++;
      return;
    }
    active[kind] = true;
    try {
      let result;
      if (kind === "replay") result = await replay(server, fixtures.replay);
      else if (kind === "state") result = (await state(server, probe)).observation;
      else {
        const response = await order(server, probe, view, { kind: "speed", speed: 1 });
        assert.ok(response.data.paused && response.data.speed === 1);
        view = response.data;
        result = response.observation;
      }
      observations.push({ ...result, due });
    } finally {
      active[kind] = false;
    }
  }
  const pending = [];
  try {
    for (const job of jobs) {
      await sleep(Math.max(0, job.due - clock()));
      pending.push(runJob(job).then(value => ({ value }), error => ({ error })));
    }
  } finally {
    const completed = await Promise.all(pending);
    for (const { error } of completed) if (error) throw error;
  }
  await sleep(Math.max(0, end + heartbeatMs * 2 - clock()));
  const after = await server.sample("collect");
  const backgroundIds = new Set(fixtures.background.map(room => room.id));
  const periodic = after.saves.filter(save => backgroundIds.has(save.roomId) && save.start >= start);
  const orderSaves = after.saves.filter(save => save.roomId === probe.id && save.start >= start);
  assert.equal(periodic.length, saveEnabled ? backgroundIds.size : 0, "Expected one real maintenance save per active room");
  assert.equal(orderSaves.length, observations.filter(entry => entry.kind === "order").length);
  assert.equal(observations.filter(entry => entry.kind === "replay").length, Number(replayEnabled));
  const heartbeats = after.heartbeats.filter(tick => intersects(tick.start, tick.end, start, end));
  const gc = after.gc.filter(entry => intersects(entry.start, entry.start + entry.durationMs, start, end));
  const serverSpans = new Map(after.requests.map(span => [span.id, span]));
  const probes = observations.sort((a, b) => a.start - b.start).map(entry => {
    const span = serverSpans.get(entry.id);
    assert.ok(span?.end && span.finishedAt && entry.sent, "Missing server or client observation");
    return { ...entry, server: span };
  });
  const reading = probes.find(probe => probe.kind === "replay");
  for (const probe of probes) {
    const intersectsSave = (start, end) => periodic.some(save => intersects(start, end, save.start, save.end));
    probe.pendingDuringSave = intersectsSave(probe.sent, probe.end);
    probe.beforeServerEntryDuringSave = intersectsSave(probe.sent, probe.server.start);
    probe.pendingDuringReplay = Boolean(reading && reading !== probe &&
      intersects(probe.sent, probe.end, reading.sent, reading.end));
    probe.beforeServerEntryDuringReplayWork = Boolean(reading && reading !== probe &&
      intersects(probe.sent, probe.server.start, reading.server.start, reading.server.end));
  }
  const saveDuringReplay = reading ? periodic.map(save => ({
    roomId: save.roomId,
    waitingForServerMs: overlapMs(save.start, save.end, reading.sent, reading.server.start),
    serverWorkMs: overlapMs(save.start, save.end, reading.server.start, reading.server.end),
    afterServerWorkMs: overlapMs(save.start, save.end, reading.server.end, reading.end)
  })) : [];
  const cpu = { userMs: (after.resources.cpu.user - before.resources.cpu.user) / 1000,
    systemMs: (after.resources.cpu.system - before.resources.cpu.system) / 1000 };
  return {
    name, round: round + 1, window: { start, end, target }, clockChecksMs: [before.roundTripMs, after.roundTripMs],
    resources: { start: before.time, end: after.time, cpu,
      loopActiveMs: after.resources.loop.active - before.resources.loop.active,
      loopIdleMs: after.resources.loop.idle - before.resources.loop.idle },
    startup, probeRevision: view.revision, skipped, probes, heartbeats, periodic, orderSaves, gc, saveDuringReplay
  };
}

async function run(library, profileName) {
  const profile = profiles[profileName];
  assert.ok(profile, "Unknown profile");
  const startedAt = new Date().toISOString();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "a10b-midway-"));
  try {
    const fixtures = prepare(library, root, profile);
    const trials = [];
    for (const [round, names] of profile.orders.entries()) {
      for (const name of names) {
        const saves = path.join(root, (round + 1) + "-" + name);
        fs.cpSync(fixtures.originalDir, saves, { recursive: true });
        const trial = await withServer(library, saves, fixtures.access,
          server => measureWindow(server, fixtures, profile, name, round));
        trial.restart = await withServer(library, saves, fixtures.access, async server => {
          const rooms = await verifyRooms(server, fixtures);
          const measured = rooms[0];
          assert.equal(measured.revision, trial.probeRevision);
          assert.equal(measured.version, fixtures.probe.initialVersion + measured.revision - 1);
          assert.equal(measured.pauseReason, "manual");
          const [saveEnabled] = cases[name];
          for (const [index, room] of fixtures.background.entries()) {
            const recovered = rooms[index + 1];
            assert.equal(recovered.roomId, room.id);
            assert.equal(recovered.revision, 2 + Number(saveEnabled));
            assert.equal(recovered.version, room.initialVersion + 2 + 2 * Number(saveEnabled));
            assert.ok(recovered.paused && recovered.pauseReason === "disconnect");
          }
          return { rooms, sha256: (await replay(server, fixtures.replay)).sha256 };
        });
        trials.push(trial);
        fs.rmSync(saves, { recursive: true, force: true, maxRetries: 5 });
      }
    }
    const comparison = Object.fromEntries(Object.keys(cases).map(name => {
      const group = trials.filter(trial => trial.name === name);
      return [name, describe(...["probes", "heartbeats", "periodic", "orderSaves", "gc"]
        .map(key => group.flatMap(trial => trial[key])))];
    }));
    return {
      schemaVersion: 1, profile: profileName, startedAt, seed, heartbeatMs, savePeriodMs, workload: profile,
      environment: { node: process.version, v8: process.versions.v8, platform: process.platform, architecture: process.arch,
        osRelease: os.release(), cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length },
      fixtures: { rooms: fixtures.rooms, replay: fixtures.replay }, comparison, trials
    };
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    library: { type: "string" }, profile: { type: "string", default: "smoke" }, help: { type: "boolean" }
  } });
  if (values.help) {
    console.log("Usage: node scripts/measure-midway-latency.cjs --library PATH [--profile smoke|standard]");
    return;
  }
  if (!values.library || !Object.hasOwn(profiles, values.profile)) throw new Error("Run with --help for valid arguments");
  console.log(JSON.stringify(await run(path.resolve(values.library), values.profile), null, 2));
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
