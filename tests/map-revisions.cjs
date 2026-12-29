"use strict";

// Opt-in integration test. LIBRARY_DIR is the previous Midway release and
// M04_LIBRARY_DIR is the candidate with the chart (two complete roots).
// M04_B01_SERVER additionally compares the same room with the prior Core.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { library, midway, fixture } = require("./scenario-fixture.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");

assert.ok(process.env.M04_LIBRARY_DIR && process.env.MIDWAY_LEGACY_SERVER,
  "Set M04_LIBRARY_DIR to the chart release and MIDWAY_LEGACY_SERVER to IC 004");
const active = path.resolve(process.env.M04_LIBRARY_DIR);
const previous = process.env.M04_B01_SERVER;
const original = "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd";
const candidate = loadScenario(active, midway);
const current = definitionFor(candidate).sha256;
const demo = { mode: "demo", side: "us", speed: 4 };
const api = id => "/pilot/api/partida/" + id;

async function restart(p, libraryDir, ...previousLibraries) {
  fs.writeFileSync(path.join(p.root, "catalog.json"), JSON.stringify([
    { id: midway, launchBase: "./", libraryDir, previousLibraries }
  ]));
  await p.start();
}

test("the IC 004 binary needs its original Library even with the new chart active", async t => {
  const p = await fixture(t, { legacy: true });
  const { data: { id }, cookie } = await p.request("/old/api/partidas", null, demo, 201);
  p.store.legacyRooms = { [id]: { us: p.hostId } };
  p.saveStore();
  await p.stop();
  const file = path.join(p.saves, id + ".bin");
  const bytes = fs.readFileSync(file);
  await restart(p, active);
  const player = await p.login("host") + "; " + cookie.split(";")[0];
  await p.request(api(id) + "/estado", player, undefined, 409);
  assert.deepEqual(fs.readFileSync(file), bytes);
  await restart(p, active, library);
  const { data } = await p.request(api(id) + "/estado", player);
  assert.equal(data.definition.sha256, original);
  assert.equal(data.game.human, demo.side);
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test("play and replay keep their map across activation, missing archives and rollback", async t => {
  assert.ok(candidate.map.chart);
  assert.equal(definitionFor(loadScenario(library, midway)).sha256, original);
  assert.notEqual(current, original);
  const p = await fixture(t);
  if (previous) await p.start({ coreServer: previous });
  const host = await p.login("host");
  const create = async () => (await p.request("/pilot/api/partidas", host, demo, 201)).data.id;
  const state = async id => (await p.request(api(id) + "/estado", host)).data;
  const order = async (id, cmd) => {
    const { epoch, revision } = await state(id);
    return (await p.request(api(id) + "/orden", host, { cmd, epoch, revision, id: randomUUID() })).data;
  };
  const boundMap = async id => {
    const { data } = await p.request(api(id) + "/midway-configuration.js", host);
    return JSON.parse(data.split("const MidwayUnitConfiguration = ")[1].slice(0, -2)).map;
  };
  const file = id => path.join(p.saves, id + ".bin");
  const old = await create();
  await order(old, { kind: "ready" });
  await order(old, { kind: "pause", paused: false });
  const reference = await boundMap(old);
  await p.stop();
  const bytes = fs.readFileSync(file(old));
  await restart(p, active);
  await p.request(api(old) + "/estado", host, undefined, 409);
  assert.deepEqual(fs.readFileSync(file(old)), bytes);
  await restart(p, active, library);
  const fresh = await create();
  const live = new Map();
  for (const id of [old, fresh]) {
    const snapshot = id === old ? await state(id) : await order(id, { kind: "ready" });
    assert.equal(snapshot.game.phase, "play");
    assert.equal(snapshot.definition.sha256, id === old ? original : current);
    assert.equal(snapshot.game.bases.akagi, undefined);
    await p.request(api(id) + "/repeticion", host, undefined, 403);
    live.set(id, await boundMap(id));
  }
  assert.deepEqual(live.get(old), reference);
  assert.deepEqual(live.get(fresh).chart, candidate.map.chart);
  await p.stop();
  for (const id of live.keys()) {
    // As in the T04B fixture, let Core execute the last tick of each local copy.
    const room = v8.deserialize(fs.readFileSync(file(id)));
    room.state.time = candidate.objectives.demoMinutes - 0.25;
    fs.writeFileSync(file(id), v8.serialize(room));
  }
  await restart(p, library, active);
  assert.equal((await state(await create())).definition.sha256, original);
  async function checkReplay(id, expected) {
    const { data: replay } = await p.request(api(id) + "/repeticion", host);
    assert.equal(replay.definition.sha256, id === fresh ? current : original);
    assert.equal(replay.frames.at(-1).time, candidate.objectives.demoMinutes);
    assert.deepEqual(await boundMap(id), expected);
  }
  for (const [id, expected] of live) {
    await order(id, { kind: "pause", paused: true });
    for (let n = 0; n < 80 && (await state(id)).game.phase !== "end"; n++) await delay(50);
    await checkReplay(id, expected);
  }
  if (previous) {
    await p.start({ coreServer: previous });
    await checkReplay(old, reference);
  }
});
