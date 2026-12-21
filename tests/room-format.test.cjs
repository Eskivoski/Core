"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { digest } = require("../server/authorization/policy.cjs");
const { createRoomFormat, definitionFor, roomMetadata } = require("../server/room-format.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");

const { library, legacyLibrary } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const scenario = loadScenario(library, "midway-1942");
const { restore } = createSimulation(scenario);
const format = createRoomFormat(scenario, restore);
const hex = size => randomBytes(size).toString("hex");

function directory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "room-format-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("the common loader resolves typed instances without Midway zones, objectives or artwork", t => {
  const root = directory(t);
  const folder = path.join(root, "scenarios", "sample");
  fs.mkdirSync(folder, { recursive: true });
  fs.mkdirSync(path.join(root, "units", "sample"), { recursive: true });
  fs.writeFileSync(path.join(root, "units", "sample", "unit.json"), JSON.stringify({ schemaVersion: 1, id: "type" }));
  const manifest = { schemaVersion: 1, id: "sample", version: 1, ruleset: "sample", rulesVersion: 2, modes: ["ai"] };
  for (const kind of ["map", "objectives", "balance", "deployment"]) {
    const ref = manifest[kind] = { id: "sample." + kind, file: kind + ".json" };
    const asset = { schemaVersion: 1, id: ref.id };
    if (kind === "deployment") asset.entries = [{ id: "first", typeId: "type" }];
    fs.writeFileSync(path.join(folder, ref.file), JSON.stringify(asset));
  }
  const file = path.join(folder, "scenario.json");
  fs.writeFileSync(file, JSON.stringify(manifest));
  const read = () => loadScenario(root, "sample", {
    instances: deployment => deployment.entries, overrideFields: new Set(), loadArtwork: () => ({})
  });
  const sample = read();
  assert.equal(sample.elements.get("sample.instance.first"), "type");
  assert.throws(() => createSimulation(sample), /Unsupported ruleset/);
  fs.writeFileSync(file, JSON.stringify({ ...manifest, rulesVersion: 0 }));
  assert.throws(read, /Invalid rules version/);
  fs.writeFileSync(file, JSON.stringify({ ...manifest, version: 0 }));
  assert.throws(read, /Invalid scenario version/);
});

test("Midway owns the original map, time limit, mode and rules checks", () => {
  for (const [change, error] of [
    [s => s.map.width = 0, /map dimensions/],
    [s => s.map.anchor.x = -1, /map anchor/],
    [s => s.map.zones.us.inner = 200, /deployment zone/],
    [s => delete s.map.zones.jp, /deployment sides/],
    [s => s.objectives.demoMinutes = 500, /time limits/],
    [s => s.manifest.modes = ["ai"], /scenario modes/],
    [s => s.manifest.rulesVersion = 999, /Unsupported ruleset/]
  ]) {
    const copy = structuredClone(scenario);
    change(copy);
    assert.throws(() => createSimulation(copy), error);
  }
});

test("content identity is stable across key ordering and detects unversioned content drift", () => {
  const { definition } = format.metadata;
  assert.equal(definition.schemaVersion, 1);
  assert.match(definition.sha256, /^[a-f0-9]{64}$/);
  const copy = structuredClone(scenario);
  copy.manifest = Object.fromEntries(Object.entries(copy.manifest).reverse());
  assert.deepEqual(definitionFor(copy), definition);
  for (const change of [
    s => s.units["ww2-pacific.e13a"].fuel--,
    s => s.artwork.carrier += " Z",
    s => s.deployment.groups.reverse(),
    s => s.balance.surface.initialHull++,
    s => s.map.width++
  ]) {
    const altered = structuredClone(scenario);
    change(altered);
    assert.notEqual(definitionFor(altered).sha256, definition.sha256);
  }
});

function oldRoom(engine) {
  const { rng, ...state } = engine.create({ human: "us", computerSide: "jp", demo: true });
  return { id: hex(12), hostSide: "us", mode: "demo", seats: { us: {} }, activeAt: Date.now(),
    version: 39, state, history: [] };
}

test("IC 004 and the previous pilot resume only against the known definition and retain RNG state", t => {
  const { engine, format, scenario } = createCatalog({ library: legacyLibrary(t) }).main.current;
  const old = oldRoom(engine);
  const pilot = { ...oldRoom(engine), scenario: format.metadata.scenario, players: { us: "host" } };
  for (const saved of [old, pilot, { ...pilot, ...format.metadata }]) {
    const recovered = format.recover(structuredClone(saved), saved.id);
    assert.deepEqual(roomMetadata(recovered), format.metadata);
    assert.equal(recovered.version, 39);
    assert.equal(recovered.state.rng(), engine.attachRandom(structuredClone(saved.state)).rng());
  }
  for (const change of [
    s => s.manifest.id = "different",
    s => s.manifest.version++,
    s => s.balance.surface.initialHull++
  ]) {
    const changed = structuredClone(scenario);
    change(changed);
    const other = createRoomFormat(changed, createSimulation(changed).restore);
    assert.throws(() => other.recover(structuredClone(old), old.id), /original IC 004/);
    assert.throws(() => other.recover(structuredClone(pilot), pilot.id), /Incompatible scenario|original IC 004/);
    const current = { ...pilot, ...format.metadata };
    assert.throws(() => other.recover(current, current.id), /Incompatible scenario|Incompatible definition/);
  }
  assert.throws(() => format.recover({ ...old, players: {} }, old.id), /Incompatible scenario/);
  assert.throws(() => format.recover({ ...old, scenario: null }, old.id), /Incompatible scenario/);
  delete old.state.bases.akagi;
  assert.throws(() => format.recover(old, old.id), /Invalid Midway/);
});

async function pilot(t, root = library) {
  const dir = directory(t);
  const reference = hex(32), other = hex(32);
  const store = path.join(dir, "accounts.json");
  const expiresAt = Date.now() + 3600000;
  fs.writeFileSync(store, JSON.stringify({
    schemaVersion: 1, accounts: { host: { enabled: true }, other: { enabled: true } },
    references: { [digest(reference)]: { accountId: "host", expiresAt }, [digest(other)]: { accountId: "other", expiresAt } }
  }));
  let child, url, seat, errors;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
  t.after(stop);
  async function start(contentDir = root) {
    errors = "";
    child = spawn(process.execPath, [require.resolve("../server/server.cjs")], {
      env: { HOST: "127.0.0.1", PORT: "0", PREVIOUS_BASE_PATHS: "/old",
        LIBRARY_DIR: contentDir, SCENARIO_ID: scenario.manifest.id,
        MIDWAY_ACCESS_FILE: store, DATA_DIR: dir }, stdio: ["ignore", "pipe", "pipe"]
    });
    child.stderr.on("data", chunk => { errors += chunk; });
    const [output] = await once(child.stdout, "data", { signal: AbortSignal.timeout(5000) });
    url = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    assert.ok(url, errors);
  }
  async function request(route, data, account = reference) {
    const headers = { cookie: ["eskivoski_access=" + account, seat].filter(Boolean).join("; ") };
    if (data) Object.assign(headers, { "content-type": "application/json", "x-midway": "1" });
    return fetch(url + route, { headers, method: data ? "POST" : "GET",
      body: data && JSON.stringify(data), signal: AbortSignal.timeout(3000) });
  }
  await start();
  const response = await request("/api/partidas", { mode: "demo", side: "us", speed: 4 });
  assert.equal(response.status, 201);
  seat = response.headers.get("set-cookie").split(";")[0];
  const { id } = await response.json();
  const api = "/api/partida/" + id;
  const order = (snapshot, cmd) => request(api + "/orden", {
    cmd, epoch: snapshot.epoch, revision: snapshot.revision, id: randomUUID()
  });
  return { dir, id, api, file: path.join(dir, id + ".bin"), start, stop, request, order, other, errors: () => errors };
}

test("restarting with different content under the same manifest preserves the original room for rollback", async t => {
  const p = await pilot(t);
  await p.stop();
  const bytes = fs.readFileSync(p.file);
  const copy = directory(t);
  for (const name of ["units", "scenarios", "assets"]) {
    const from = path.join(library, name);
    if (fs.existsSync(from)) fs.cpSync(from, path.join(copy, name), { recursive: true });
  }
  const file = path.join(copy, "scenarios", scenario.manifest.id, "deployment", "balance.json");
  const balance = JSON.parse(fs.readFileSync(file));
  balance.surface.initialHull++;
  fs.writeFileSync(file, JSON.stringify(balance));
  await p.start(copy);
  assert.equal((await p.request(p.api + "/estado")).status, 409);
  assert.match(p.errors(), /Incompatible definition/);
  const created = await p.request("/api/partidas", { mode: "demo", side: "us", speed: 1 });
  assert.equal(created.status, 201);
  const secondFile = path.join(p.dir, (await created.json()).id + ".bin");
  await p.stop();
  const second = fs.readFileSync(secondFile);
  assert.notDeepEqual(v8.deserialize(second).definition, format.metadata.definition);
  assert.deepEqual(fs.readFileSync(p.file), bytes);
  await p.start();
  const original = await p.request(p.api + "/estado");
  assert.equal(original.status, 200);
  assert.deepEqual(roomMetadata(await original.json()), format.metadata);
  assert.match(p.errors(), /Incompatible definition/);
  assert.deepEqual(fs.readFileSync(secondFile), second);
});

test("incompatible files survive expiry and writes to a neighbouring room without leaking private data", async t => {
  const p = await pilot(t);
  await p.stop();
  const saved = fs.readFileSync(p.file);
  const blocked = new Map();
  for (const change of [
    r => r.scenario.id = "another-scenario",
    r => r.scenario.version++,
    r => r.scenario.rulesVersion++,
    r => r.scenario.ruleset = "another.ruleset",
    r => r.definition.schemaVersion++,
    r => r.definition.sha256 = "0".repeat(64),
    r => r.saveVersion++,
    r => r.historyVersion++,
    r => delete r.scenario,
    r => delete r.saveVersion,
    r => delete r.historyVersion,
    r => delete r.definition,
    r => r.history = null
  ]) {
    const room = v8.deserialize(saved);
    room.id = hex(12);
    room.activeAt = 0;
    change(room);
    const buffer = v8.serialize(room);
    fs.writeFileSync(path.join(p.dir, room.id + ".bin"), buffer);
    blocked.set(room.id, buffer);
  }
  const expired = { ...v8.deserialize(saved), id: hex(12), activeAt: 0 };
  const expiredPath = path.join(p.dir, expired.id + ".bin");
  fs.writeFileSync(expiredPath, v8.serialize(expired));
  await p.start();
  assert.equal(fs.existsSync(expiredPath), false);
  for (const key of ["scenario", "definition", "saveVersion", "historyVersion"]) {
    assert.match(p.errors(), new RegExp("preserved, recovery failed: Incompatible " + key));
  }
  for (const id of blocked.keys()) {
    const api = "/api/partida/" + id;
    const response = await p.request(api + "/estado");
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.deepEqual(Object.keys(body).sort(), ["error", "message"]);
    assert.equal(body.error, "incompatible_room");
    assert.match(body.message, /preserved/);
    assert.equal((await p.request(api + "/estado", undefined, p.other)).status, 404);
  }
  const api = "/api/partida/" + blocked.keys().next().value;
  for (const [route, data] of [[api + "/repeticion"], [api + "/entrar", {}], [api + "/orden", {}],
    ["/old" + api + "/migrar", {}]]) {
    assert.equal((await p.request(route, data)).status, 409);
  }
  const state = await (await p.request(p.api + "/estado")).json();
  assert.equal((await p.order(state, { kind: "ready" })).status, 200);
  await p.stop();
  assert.equal(v8.deserialize(fs.readFileSync(p.file)).state.phase, "play");
  for (const [id, bytes] of blocked) assert.deepEqual(fs.readFileSync(path.join(p.dir, id + ".bin")), bytes);
});

test("a pilot history upgrades on write, keeps both assignments and replays identically after restart", async t => {
  const root = legacyLibrary(t);
  const { engine, format } = createCatalog({ library: root }).main.current;
  const p = await pilot(t, root);
  const state = await (await p.request(p.api + "/estado")).json();
  assert.deepEqual(roomMetadata(state), format.metadata);
  assert.deepEqual(roomMetadata(v8.deserialize(fs.readFileSync(p.file))), format.metadata);
  assert.equal((await p.order(state, { kind: "ready" })).status, 200);
  assert.equal((await p.request(p.api + "/repeticion")).status, 403);
  await p.stop();

  // Start one tick from the time limit. The earlier capture predates home/origin.
  const saved = v8.deserialize(fs.readFileSync(p.file));
  for (const field of ["definition", "saveVersion", "historyVersion"]) delete saved[field];
  saved.state.time = engine.DEMO_LIMIT - 0.25;
  const groupId = "yorktown-wildcat-1";
  Object.assign(saved.state.flights[groupId], { base: "midway", home: "midway" });
  for (const frame of saved.history) for (const group of frame.flights) {
    delete group.home;
    delete group.origin;
  }
  const previous = v8.serialize(saved);
  fs.writeFileSync(p.file, previous);
  await p.start();
  const resumed = await (await p.request(p.api + "/estado")).json();
  assert.deepEqual(roomMetadata(resumed), format.metadata);
  assert.equal(resumed.paused, true);
  assert.deepEqual(fs.readFileSync(p.file), previous);
  assert.equal((await p.order(resumed, { kind: "pause", paused: true })).status, 200);
  const route = p.api + "/repeticion";
  let response;
  for (let i = 0; i < 100; i++) {
    response = await p.request(route);
    if (response.status !== 403) break;
    await delay(50);
  }
  assert.equal(response.status, 200, p.errors());
  const replay = await response.json();
  assert.deepEqual(roomMetadata(replay), format.metadata);
  const group = frame => frame.flights.find(g => g.id === groupId);
  assert.equal(group(replay.frames[0]).base, "yorktown");
  const last = replay.frames.at(-1);
  assert.equal(last.time, engine.DEMO_LIMIT);
  assert.equal(group(last).origin, "yorktown");
  assert.equal(group(last).home, "midway");
  assert.equal((await p.request(route, undefined, p.other)).status, 403);
  await p.stop();
  const upgraded = v8.deserialize(fs.readFileSync(p.file));
  assert.deepEqual(roomMetadata(upgraded), format.metadata);
  assert.deepEqual(upgraded.history.slice(0, saved.history.length), saved.history);
  await p.start();
  assert.deepEqual(await (await p.request(route)).json(), replay);
});
