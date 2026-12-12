"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize, serialize } = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { fixture, library, legacyLibrary, midway, synthetic, temporary, variant } = require("./scenario-fixture.cjs");

const circuit = "t05a-circuit";
const gliders = path.join(__dirname, "fixtures/t05a");
const home = { id: midway, launchBase: "./", libraryDir: library };
const air = { id: circuit, launchBase: "circuit/", libraryDir: gliders };
const demo = { mode: "demo", side: "us", speed: 1 };
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const mixed = file => createCatalog({ file, basePath: "/pilot" }, { enableTestCircuit: true });

function configure(root, ...entries) {
  const file = path.join(root, "mixed.json");
  write(file, entries);
  return file;
}

function newCircuit(context) {
  return { id: "c".repeat(24), activeAt: 1, ...context.format.metadata, ...context.engine.create("local") };
}

test("only trusted code enables T05A and unknown rules fail before deployment in every revision", t => {
  const root = temporary(t);
  const copy = path.join(root, "copy");
  fs.cpSync(gliders, copy, { recursive: true });
  const manifest = path.join(copy, "scenarios", circuit, "scenario.json");
  const data = JSON.parse(fs.readFileSync(manifest));
  const hints = { enableTestCircuit: true, adapter: "./missing.cjs", createSimulation: "other" };
  write(manifest, { ...data, ...hints });
  const file = configure(root, { ...air, ...hints, libraryDir: copy }, home);
  const unsupported = /Unsupported ruleset or version/;
  assert.throws(() => createCatalog({ library: copy, singleId: circuit }), unsupported);
  assert.throws(() => createCatalog({ file, ...hints }), unsupported);
  assert.throws(() => createCatalog({ file }, { enableTestCircuit: "true" }), unsupported);
  assert.deepEqual(mixed(file).resolve("/circuit/").route.current.modes, ["local"]);
  assert.throws(() => createCatalog({ file }), unsupported);

  configure(root, home, { ...air, previousLibraries: [copy] });
  for (const change of [{ ruleset: "unknown" }, { rulesVersion: 2 }, { ruleset: "aeronaval.midway" }]) {
    write(manifest, { ...data, ...change, deployment: null });
    assert.throws(() => mixed(file), unsupported);
  }
  write(manifest, { ...data, modes: ["demo"] });
  assert.throws(() => mixed(file), /local mode only/);

  const alt = variant(root, "variant", 2, 2);
  const variantFile = path.join(alt, "scenarios", synthetic, "scenario.json");
  write(variantFile, { ...JSON.parse(fs.readFileSync(variantFile)), ruleset: data.ruleset });
  configure(root, home, { id: synthetic, launchBase: "alt/", libraryDir: alt });
  assert.throws(() => mixed(file), unsupported);
});

test("one catalog keeps Midway, its variant and the circuit on separate routes and engines", t => {
  const root = temporary(t);
  const alt = variant(root, "variant", 2, 2);
  const catalog = mixed(configure(root, air, home, { id: synthetic, launchBase: "alt/", libraryDir: alt }));
  const main = catalog.main.current;
  const other = catalog.resolve("/alt/").route.current;
  const { route, path: rest } = catalog.resolve("/circuit/room");
  const flight = route.current;
  assert.deepEqual(catalog.bases, { [midway]: "/pilot", [synthetic]: "/pilot/alt", [circuit]: "/pilot/circuit" });
  assert.equal(rest, "/room");
  assert.equal(catalog.resolve("/circuit-extra/room").route, catalog.main);
  assert.equal(catalog.resolve("/room").route, catalog.main);
  assert.deepEqual(main.format.metadata.definition, definitionFor(loadScenario(library, midway)));
  assert.deepEqual(createCatalog({ library }).main.current.format.metadata, main.format.metadata);
  assert.deepEqual(createCatalog({ library: alt, singleId: synthetic }).main.current.format.metadata,
    other.format.metadata);
  assert.equal(new Set([main, other, flight].map(c => c.format.metadata.definition.sha256)).size, 3);
  assert.deepEqual(main.modes, ["demo", "ai", "pvp"]);
  assert.deepEqual(flight.modes, ["local"]);
  assert.throws(() => flight.engine.create("demo"), /Unsupported mode/);
  assert.match(main.art, /^const MidwayUnitArt = /);
  assert.match(main.clientScript, /^const MidwayUnitConfiguration = /);
  for (const key of ["sides", "art", "clientScript", "projectCounters"]) assert.ok(!Object.hasOwn(flight, key));
  assert.deepEqual(Object.keys(flight.scenario.deployment).sort(), ["aircraft", "id", "schemaVersion"]);

  const options = { human: "us", computerSide: "jp", demo: true };
  const game = main.engine.create(options);
  const room = newCircuit(flight);
  const alternate = other.engine.create(options);
  assert.equal(alternate.bases.yorktown.hp, 72);
  assert.equal(game.bases.yorktown.hp, 100);
  assert.equal(main.engine.start(game), true);
  flight.engine.act(room, "luna", { action: "advance", target: "nube" });
  const view = flight.engine.project(room, "sol");
  assert.equal(view.scenarioId, circuit);
  assert.deepEqual(view.aircraft.map(unit => unit.score), [1, 0]);
  assert.deepEqual(view.aircraft[0].actions, []);
  assert.equal(game.time, 0);
  main.engine.tick(game);
  assert.ok(game.time > 0);
  assert.deepEqual(flight.engine.project(room, "sol"), view);
  for (const [context, state] of [[main, game], [other, alternate]]) {
    const counters = context.projectCounters([state.bases.yorktown], []);
    if (context.scenario.counters.size) assert.equal(counters.get("yorktown").scenarioId, context.route.id);
    else assert.equal(counters.size, 0); // Library revisions before historical counters.
  }
  assert.equal(catalog.context(room), flight);
});

// Use a real server capture so the test never has to synthesize a Midway frame.
async function savedDemo(t) {
  const server = await fixture(t);
  const host = await server.login("host");
  const { data: { id } } = await server.request("/pilot/api/partidas", host, demo, 201);
  const api = "/pilot/api/partida/" + id;
  const { data: { epoch, revision } } = await server.request(api + "/estado", host);
  await server.request(api + "/orden", host, { id: randomUUID(), epoch, revision, cmd: { kind: "ready" } });
  await server.stop();
  return { id, saves: server.saves, root: server.root };
}

test("a fresh process resumes both files and completes the original circuit after the route changes", async t => {
  const { id, saves, root } = await savedDemo(t);
  const file = configure(root, home, air);
  const catalog = mixed(file);
  const flight = catalog.resolve("/circuit/").route.current;
  const room = newCircuit(flight);
  flight.engine.act(room, "luna", { action: "advance", target: "nube" });
  flight.engine.act(room, "sol", { action: "circle" });
  const saved = path.join(saves, room.id + ".bin");
  fs.writeFileSync(saved, serialize(room));
  const original = fs.readFileSync(path.join(saves, id + ".bin"));

  const next = path.join(root, "next");
  fs.cpSync(gliders, next, { recursive: true });
  const objectives = path.join(next, "scenarios", circuit, "objectives.json");
  write(objectives, { ...JSON.parse(fs.readFileSync(objectives)), route: ["arco", "nube"] });
  const changed = { ...air, libraryDir: next };
  configure(root, changed, home);
  assert.throws(() => mixed(file).recover(deserialize(fs.readFileSync(saved)), room.id), /Incompatible definition/);
  configure(root, { ...changed, previousLibraries: [gliders] }, home);
  const child = spawnSync(process.execPath, [path.join(__dirname, "fixtures/t05d/resume.cjs"), file, saves, id, room.id],
    { timeout: 10000, encoding: "utf8" });
  assert.equal(child.status, 0, child.stderr);

  const restarted = mixed(file);
  const finished = deserialize(fs.readFileSync(saved));
  restarted.recover(finished, room.id);
  const context = restarted.context(finished);
  assert.deepEqual(context.format.metadata, flight.format.metadata);
  const view = context.engine.project(finished, "luna");
  assert.equal(view.phase, "finished");
  assert.deepEqual(view.result, { outcome: "victory", winner: "luna", reason: "more-beacons" });
  assert.deepEqual(view.aircraft.map(unit => unit.score), [2, 1]);
  assert.equal(view.history.length, 4);
  assert.deepEqual(view.history.slice(0, 2), room.history);
  assert.throws(() => context.engine.act(finished, "luna", { action: "circle" }), /finished/);
  assert.deepEqual(fs.readFileSync(path.join(saves, id + ".bin")), original);
});

test("a foreign fingerprint, state or nonempty history fails recovery in both directions", async t => {
  const { id, saves, root } = await savedDemo(t);
  const catalog = mixed(configure(root, air, home));
  const flight = catalog.resolve("/circuit/").route.current;
  const room = newCircuit(flight);
  flight.engine.act(room, "luna", { action: "circle" });
  const naval = deserialize(fs.readFileSync(path.join(saves, id + ".bin")));
  assert.ok(naval.history.length);
  for (const [own, foreign, state, history] of [
    [room, naval, /Inconsistent circuit state/, /Out of turn/],
    [naval, room, /Invalid Midway room or state/, /Invalid Midway replay history/]
  ]) {
    for (const [field, error] of Object.entries({ definition: /Incompatible scenario/, state, history })) {
      const crossed = structuredClone({ ...own, [field]: foreign[field] });
      assert.throws(() => catalog.recover(crossed, own.id), error);
    }
    catalog.recover(structuredClone(own), own.id);
  }
});

test("only a compatible Midway revision can resume an IC 004 binary in a mixed catalog",
  { skip: !process.env.MIDWAY_LEGACY_SERVER }, async t => {
    const server = await fixture(t, { legacy: true });
    const { data: { id } } = await server.request("/old/api/partidas", null, demo, 201);
    await server.stop();
    const bytes = fs.readFileSync(path.join(server.saves, id + ".bin"));
    const previous = legacyLibrary(t);
    const file = configure(server.root, air, home);
    if (previous !== library) {
      assert.throws(() => mixed(file).recover(deserialize(bytes), id), /original IC 004/);
      configure(server.root, air, { ...home, previousLibraries: [previous] });
    }
    const catalog = mixed(file);
    const recovered = deserialize(bytes);
    catalog.recover(recovered, id);
    assert.equal(catalog.context(recovered).route, catalog.main);
    assert.deepEqual(recovered.definition, definitionFor(loadScenario(previous, midway)));
    assert.equal(typeof recovered.state.rng, "function");
    const local = newCircuit(catalog.resolve("/circuit/").route.current);
    const { definition, historyVersion, saveVersion, ...unversioned } = local;
    assert.throws(() => catalog.recover(unversioned, local.id), /Incompatible scenario/);
    delete unversioned.scenario;
    assert.throws(() => catalog.recover(unversioned, local.id), /Invalid Midway room or state/);
    assert.deepEqual(fs.readFileSync(path.join(server.saves, id + ".bin")), bytes);
  });
