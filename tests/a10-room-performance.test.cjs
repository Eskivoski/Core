"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { digest } = require("../server/authorization/policy.cjs");
const { account, seatKey, serverOperations, makeRoom, replayPayload, writeRoom, summarize } =
  require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a10-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("A10 reports median and nearest-rank percentiles with the sample count", () => {
  assert.deepEqual(summarize([4, 1, 3, 2]), { n: 4, median: 2.5, p90: 4, p95: 4 });
  assert.deepEqual(summarize([11, 6, 1, 2, 4, 7, 9, 8, 3, 5, 10]), { n: 11, median: 6, p90: 10, p95: 11 });
});

test("A10 smoke runs round-trip all fixtures and give repeatable sizes and replay fingerprints", t => {
  const temp = directory(t);
  const run = () => {
    const result = spawnSync(process.execPath, [require.resolve("../scripts/measure-midway-rooms.cjs"),
      "--library", library, "--profile", "smoke", "--seed", "1642"], {
      encoding: "utf8", timeout: 30_000, env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  const first = run(), second = run();
  assert.deepEqual(fs.readdirSync(temp), []);
  assert.equal(first.schemaVersion, 1);
  assert.equal(first.seed, 1642);
  assert.equal(first.scenario.id, "midway-1942");
  assert.deepEqual(first.cases.map(item => [item.minutes, item.rooms]), [[2, 1], [2, 2], [8, 1], [8, 2]]);
  const sizes = report => report.cases.map(item => ({
    fixtures: item.fixtures, v8: item.summary.v8Bytes, replay: item.summary.replayBytes
  }));
  assert.deepEqual(sizes(first), sizes(second));
  assert.ok(first.cases[2].summary.v8Bytes.median > first.cases[0].summary.v8Bytes.median);
  assert.ok(first.cases[3].summary.replayBytes.median > first.cases[2].summary.replayBytes.median);
  for (const item of first.cases) {
    assert.equal(item.raw.length, 3);
    assert.equal(item.fixtures.length, item.rooms);
    assert.ok(item.fixtures.every(fixture => fixture.frames === item.minutes + 1 && fixture.phase === "play"));
    for (const [phase, stats] of Object.entries(item.summary.times)) {
      const observations = item.raw.map(entry => entry.times[phase]);
      assert.ok(observations.every(value => Number.isFinite(value) && value >= 0));
      assert.deepEqual(stats, summarize(observations));
    }
  }
});

test("A10 offline recovery preserves invitations in standalone mode and clears them in installed mode", t => {
  const saves = directory(t);
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const room = makeRoom(catalog, ops.capture(catalog.context), 1642, 0, 2, Date.now(), {});
  room.invitation = "a4".repeat(24);
  writeRoom(ops, saves, room, {});

  for (const installed of [false, true]) {
    const rooms = new Map(), unavailable = new Map();
    const errors = { error: (...args) => assert.fail(args.join(" ")) };
    ops.load(saves, fs, v8, path, catalog, rooms, unavailable, 7 * 24 * 3600_000, errors, installed);
    assert.equal(unavailable.size, 0);
    const recovered = rooms.get(room.id);
    assert.ok(recovered);
    assert.equal(recovered.invitation, installed ? null : room.invitation);
    assert.equal(recovered.pauseReason, "disconnect");
  }
});

test("A10 replay projection honors the grouping policy and hides raw wave membership", () => {
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const room = makeRoom(catalog, ops.capture(catalog.context), 1642, 0, 2, Date.now(), {});
  const frame = room.history[0];
  const flights = frame.flights.filter(flight => flight.side === "us").slice(0, 2);
  assert.equal(flights.length, 2);
  for (const flight of flights) flight.pos = { x: 20, y: 30 };
  const memberIds = flights.map(flight => flight.id).sort();
  frame.activeWaves = new Map(memberIds.map(id => [id, 1]));
  frame.taskForces = [{ id: 1, memberIds: [frame.ships[0].id] }];

  const [standalone] = replayPayload(ops, catalog, room).frames;
  assert.equal(Object.hasOwn(standalone, "activeWaves"), false);
  assert.equal(Object.hasOwn(standalone, "operationalGroups"), false);
  assert.equal(Object.hasOwn(standalone, "taskForces"), false);

  const [grouped] = replayPayload(serverOperations({ groupingEnabled: true }), catalog, room).frames;
  assert.equal(Object.hasOwn(grouped, "activeWaves"), false);
  assert.deepEqual(grouped.operationalGroups, [{ side: "us", memberIds }]);
  assert.deepEqual(grouped.taskForces, frame.taskForces);
});

test("the unmodified server recovers A10 files and serves exactly the finished replay", async t => {
  const root = directory(t);
  const saves = path.join(root, "saves");
  fs.mkdirSync(saves);
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  const now = Date.now();
  const live = makeRoom(catalog, capture, 1642, 0, 8, now, {});
  const finished = makeRoom(catalog, capture, 1643, 1, "finish", now, {});
  assert.equal(finished.state.phase, "end");
  for (const room of [live, finished]) {
    const size = writeRoom(ops, saves, room, {});
    const file = path.join(saves, room.id + ".bin");
    const { state, history, seen } = v8.deserialize(fs.readFileSync(file));
    assert.equal(size, fs.statSync(file).size);
    assert.equal(seen, undefined);
    assert.equal(state.rng, undefined);
    assert.deepEqual(history, room.history);
  }
  const access = path.join(root, "access.json");
  const reference = "a3".repeat(32);
  const expiresAt = now + 60_000;
  fs.writeFileSync(access, JSON.stringify({
    schemaVersion: 1,
    accounts: { [account]: { enabled: true, subscriptions: { "midway-1942": { status: "approved", expiresAt } } } },
    references: { [digest(reference)]: { accountId: account, expiresAt } }
  }));
  const child = spawn(process.execPath, [require.resolve("../server/server.cjs")], {
    env: { HOST: "127.0.0.1", PORT: "0", LIBRARY_DIR: library, DATA_DIR: saves, MIDWAY_ACCESS_FILE: access },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const closed = once(child, "close");
  try {
    let errors = "";
    child.stderr.setEncoding("utf8").on("data", chunk => { errors += chunk; });
    const [output] = await once(child.stdout, "data", { signal: AbortSignal.timeout(10_000) });
    const url = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    assert.ok(url, errors);
    const headers = { cookie: "eskivoski_access=" + reference + "; midway_seat=" + seatKey };
    const get = (room, endpoint) => fetch(url + "/api/partida/" + room.id + "/" + endpoint,
      { headers, signal: AbortSignal.timeout(10_000) });
    const state = await get(live, "estado");
    assert.equal(state.status, 200);
    assert.deepEqual((await state.json()).definition, live.definition);
    const rejected = await get(live, "repeticion");
    assert.equal(rejected.status, 403);
    assert.deepEqual(await rejected.json(), { error: "unfinished" });
    const replay = await get(finished, "repeticion");
    assert.equal(replay.status, 200);
    assert.equal(await replay.text(), JSON.stringify(replayPayload(ops, catalog, finished)));
    assert.doesNotMatch(errors, /recovery failed/);
  } finally {
    child.kill();
    await closed;
  }
});
