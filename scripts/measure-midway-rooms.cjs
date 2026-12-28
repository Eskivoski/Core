"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { performance } = require("node:perf_hooks");
const { parseArgs } = require("node:util");
const v8 = require("node:v8");
const { compileFunction } = require("node:vm");
const grouping = require("../server/adapters/midway-1942/operational-groups.cjs");
const organization = require("../server/rooms/midway-organization.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { roomMetadata } = require("../server/room-format.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");

const profiles = {
  smoke: { minutes: [2, 8], rooms: [1, 2], samples: 3 },
  standard: { minutes: [30, 120, 360, "finish"], rooms: [1, 4, 8], samples: 11 }
};
const defaultSeed = 1642;
const account = "a10-synthetic-host";
const seatKey = "a1".repeat(24);
const digest = value => createHash("sha256").update(value).digest("hex");
const serverFile = require.resolve("../server/server.cjs");

// These routines are private to the server. Compile only the named top-level
// blocks from the local Core checkout, with explicit bindings and no listener.
function serverOperations({ groupingEnabled = false } = {}) {
  const source = fs.readFileSync(serverFile, "utf8").replaceAll("\r\n", "\n");
  function block(header) {
    const anchor = "\n" + header;
    const start = source.indexOf(anchor);
    assert.ok(start >= 0 && start === source.lastIndexOf(anchor), "Server block changed: " + header);
    const end = source.indexOf("\n}", start + anchor.length);
    assert.ok(end >= 0, "Missing server block end: " + header);
    return source.slice(start + 1, end + 2);
  }
  const compile = (body, parameters) => compileFunction('"use strict";\n' + body, parameters, {
    filename: serverFile,
    contextExtensions: [{ grouping, groupingEnabled, organization }]
  });
  const response = source.match(/^    return json\(res, 200, roomReplay\(context\.scenario, room\)\);$/gm);
  assert.equal(response?.length, 1, "Server replay response changed");
  return {
    // Only exercise map commands that need no live account or clock.
    mapAction(contextOf) {
      const action = compile(block("function validId(id) {") + "\n" + block("function action(room, side, cmd) {") +
        "\nreturn action;", ["contextOf"])(contextOf);
      return (room, side, cmd) => {
        assert.ok(["deploy", "patrolSetup", "restoreDeployment", "course"].includes(cmd.kind));
        return action(room, side, cmd);
      };
    },
      visible: compile(source.slice(source.indexOf("const fields = (object, keys)"), source.indexOf("function capture(room) {")) +
        "\nreturn visibleState;", ["contextOf", "projectCounters", "projectClassifications", "createHmac"]),
      capture: compile(block("function deckOccupancy(M, s, b) {") + "\n" + block("function capture(room) {") +
        "\nreturn capture;", ["contextOf"]),
    persist: compile(block("function persist(room) {") + "\nreturn persist(room);", ["room", "dataDir", "fs", "v8", "path"]),
    load: compile(block("function pauseForDisconnect(room) {") + "\n" +
      block('for (const name of fs.readdirSync(dataDir).filter(name => /^[a-f0-9]{24}\\.bin$/.test(name))) {'),
    ["dataDir", "fs", "v8", "path", "catalog", "rooms", "unavailable", "lifetime", "console", "installed"]),
    replay: compile(block("function replayCounters(scenario, frame, partNumbers) {") + "\n" +
      block("function roomReplay(scenario, room) {") + "\n" + response[0],
      ["room", "context", "projectCounters", "projectClassifications", "roomMetadata", "json", "res"])
  };
}

function measure(times, key, work) {
  const start = performance.now();
  const value = work();
  times[key] = (times[key] ?? 0) + performance.now() - start;
  return value;
}

function makeRoom(catalog, capture, seed, index, minutes, activeAt, times) {
  const { engine, format } = catalog.main.current;
  const room = measure(times, "createAndStartMs", () => {
    const state = engine.create({ human: "us", computerSide: "jp" });
    state.randomState = seed;
    assert.ok(engine.start(state));
    return {
      id: (index + 1).toString(16).padStart(24, "0"), hostSide: "us", secret: "a2".repeat(24), invitation: null,
      mode: "ai", players: { us: account }, ...format.metadata, seats: { us: { hash: digest(seatKey), revision: 1, recent: [] } },
      ready: { us: true, jp: false }, pauseVote: null, paused: false, pauseReason: null, speed: 1,
      version: 1, clock: 0, activeAt, seen: { us: activeAt }, history: [], state
    };
  });
  measure(times, "captureMs", () => capture(room));
  while (room.state.phase === "play" && (minutes === "finish" || room.state.time < minutes)) {
    measure(times, "tickMs", () => engine.tick(room.state));
    room.version++;
    if (room.state.phase === "end" || room.state.time % 1 === 0) measure(times, "captureMs", () => capture(room));
  }
  return room;
}

function replayPayload(ops, catalog, room) {
  return ops.replay(room, catalog.context(room), projectCounters, projectClassifications, roomMetadata, (_, status, payload) => {
    assert.equal(status, 200);
    return payload;
  });
}

function writeRoom(ops, dataDir, room, times) {
  let bytes;
  const disk = {
    writeFileSync: (...args) => measure(times, "writeMs", () => fs.writeFileSync(...args)),
    renameSync: (...args) => measure(times, "renameMs", () => fs.renameSync(...args))
  };
  const codec = {
    serialize(value) {
      const buffer = measure(times, "serializeMs", () => v8.serialize(value));
      bytes = buffer.length;
      return buffer;
    }
  };
  measure(times, "saveMs", () => ops.persist(room, dataDir, disk, codec, path));
  return bytes;
}

function recoverRooms(ops, catalog, dataDir, times) {
  let bytes = 0;
  const rooms = new Map(), unavailable = new Map();
  const errors = { error: (...args) => assert.fail(args.join(" ")) };
  const disk = {
    readdirSync: file => measure(times, "listMs", () => fs.readdirSync(file)),
    readFileSync(file) {
      const buffer = measure(times, "readMs", () => fs.readFileSync(file));
      bytes += buffer.length;
      return buffer;
    }
  };
  const codec = { deserialize: buffer => measure(times, "deserializeMs", () => v8.deserialize(buffer)) };
  const recovery = { recover: (...args) => measure(times, "catalogRecoverMs", () => catalog.recover(...args)) };
  const { engine } = catalog.main.current;
  const attachRandom = engine.attachRandom;
  engine.attachRandom = state => measure(times, "attachRandomMs", () => attachRandom(state));
  try {
    // The production expiry branch must never run for the newly written fixtures.
    const lifetime = 7 * 24 * 3600_000;
    // Match the standalone server entry point used by A10B.
    const installed = false;
    measure(times, "startupRecoveryMs", () =>
      ops.load(dataDir, disk, codec, path, recovery, rooms, unavailable, lifetime, errors, installed));
  } finally {
    engine.attachRandom = attachRandom;
  }
  return { rooms, bytes };
}

function verifyRoom(engine, original, recovered) {
  const { rng: originalRandom, ...state } = original.state;
  const { rng, ...restored } = recovered.state;
  const expected = { ...original, seen: {}, clock: 0, state };
  if (state.phase === "play") {
    Object.assign(expected, { paused: true, pauseReason: "disconnect", pauseVote: null, version: original.version + 1 });
  }
  assert.deepEqual({ ...recovered, state: restored }, expected);
  assert.equal(typeof originalRandom, "function");
  const referenceRandom = engine.attachRandom({ randomState: state.randomState }).rng;
  for (let i = 0; i < 4; i++) assert.equal(rng(), referenceRandom());
}

function sample(ops, catalog, dataDir, fixtures) {
  const times = {};
  const v8Bytes = fixtures.reduce((bytes, { room }) => bytes + writeRoom(ops, dataDir, room, times), 0);
  const recovered = recoverRooms(ops, catalog, dataDir, times);
  assert.equal(recovered.rooms.size, fixtures.length);
  assert.equal(recovered.bytes, v8Bytes);
  const { engine } = catalog.main.current;
  let replayBytes = 0;
  for (const { room, replayHash } of fixtures) {
    const restored = recovered.rooms.get(room.id);
    assert.ok(restored, "Missing recovered room " + room.id);
    const replay = measure(times, "replayProjectMs", () => replayPayload(ops, catalog, restored));
    const json = measure(times, "replayStringifyMs", () => JSON.stringify(replay));
    replayBytes += Buffer.byteLength(json);
    const parsed = measure(times, "replayParseMs", () => JSON.parse(json));
    measure(times, "verificationMs", () => {
      assert.equal(digest(json), replayHash);
      assert.equal(parsed.frames.length, room.history.length);
      assert.equal(parsed.frames.at(-1).time, room.state.time);
      verifyRoom(engine, room, restored);
    });
  }
  times.savePreparationAndOverheadMs = times.saveMs - times.serializeMs - times.writeMs - times.renameMs;
  times.resolveAndValidateMs = times.catalogRecoverMs - times.attachRandomMs;
  times.startupOtherMs = times.startupRecoveryMs - times.listMs - times.readMs - times.deserializeMs - times.catalogRecoverMs;
  return { v8Bytes, replayBytes, times };
}

function summarize(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  const n = sorted.length;
  const i = Math.floor(n / 2);
  return { n, median: n % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2,
    p90: sorted[Math.ceil(n * .9) - 1], p95: sorted[Math.ceil(n * .95) - 1] };
}

function benchmarkCase(ops, catalog, dataDir, { minutes, rooms, samples, seed, activeAt }) {
  const capture = ops.capture(catalog.context);
  const preparation = {};
  const originals = measure(preparation, "totalMs", () => Array.from({ length: rooms }, (_, index) =>
    makeRoom(catalog, capture, (seed + index) >>> 0, index, minutes, activeAt, preparation)));
  const fixtures = originals.map(room => ({ room, replayHash: digest(JSON.stringify(replayPayload(ops, catalog, room))) }));
  // Prime the files so that all reported writes replace a prior save.
  sample(ops, catalog, dataDir, fixtures);
  const raw = Array.from({ length: samples }, () => sample(ops, catalog, dataDir, fixtures));
  return {
    minutes, rooms, preparation,
    fixtures: fixtures.map(({ room, replayHash }, index) => ({
      seed: (seed + index) >>> 0, phase: room.state.phase, endMinute: room.state.time, frames: room.history.length,
      reports: room.state.reports.length, auditEntries: room.state.audit.length, replaySha256: replayHash
    })),
    raw,
    summary: {
      v8Bytes: summarize(raw.map(entry => entry.v8Bytes)), replayBytes: summarize(raw.map(entry => entry.replayBytes)),
      times: Object.fromEntries(Object.keys(raw[0].times).map(key => [key, summarize(raw.map(entry => entry.times[key]))]))
    }
  };
}

function run(library, profile, seed) {
  const activeAt = Date.now();
  const catalogTimes = {};
  const catalog = measure(catalogTimes, "catalogLoadMs", () => createCatalog({ library }));
  const ops = serverOperations();
  const { minutes, rooms, samples } = profiles[profile];
  const cases = [];
  for (const stopAt of minutes) {
    for (const count of rooms) {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a10-midway-"));
      try {
        cases.push(benchmarkCase(ops, catalog, dir, { minutes: stopAt, rooms: count, samples, seed, activeAt }));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
  return {
    schemaVersion: 1, profile, seed, startedAt: new Date(activeAt).toISOString(),
    environment: { node: process.version, v8: process.versions.v8, platform: process.platform, architecture: process.arch,
      osRelease: os.release(), cpu: os.cpus()[0]?.model, logicalCpus: os.cpus().length, memoryBytes: os.totalmem() },
    ...catalog.main.current.format.metadata, ...catalogTimes, cases
  };
}

function main() {
  const { values } = parseArgs({ options: {
    library: { type: "string" }, profile: { type: "string", default: "smoke" },
    seed: { type: "string", default: String(defaultSeed) }, help: { type: "boolean" }
  } });
  if (values.help) {
    console.log("Usage: node scripts/measure-midway-rooms.cjs --library PATH [--profile smoke|standard] [--seed UINT32]");
    return;
  }
  const seed = Number(values.seed);
  if (!values.library || !Object.hasOwn(profiles, values.profile) ||
      !/^\d+$/.test(values.seed) || seed > 0xffffffff) throw new Error("Run with --help for valid arguments");
  console.log(JSON.stringify(run(path.resolve(values.library), values.profile, seed), null, 2));
}

if (require.main === module) {
  try {
    main();
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}

module.exports = { account, seatKey, serverOperations, makeRoom, replayPayload, writeRoom, summarize };
