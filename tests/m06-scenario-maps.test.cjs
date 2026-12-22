"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { serialize, deserialize } = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { temporary } = require("./scenario-fixture.cjs");
const { source: library, midway, air, digests, copyLibrary } = require("./e11-fixture.cjs");
const { circuit } = require("./fixtures/t07/pilot.cjs");

const pilots = { enableHistoricalPilot: true, enableTestCircuit: true };
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} != ${expected}`);

function copy(t, id) {
  const root = id === circuit ? temporary(t) : copyLibrary(temporary(t));
  if (id === circuit) fs.cpSync(path.join(__dirname, "fixtures/t05a"), root, { recursive: true });
  const folder = path.join(root, "scenarios", id);
  const manifest = path.join(folder, "scenario.json");
  const asset = key => path.join(folder, read(manifest)[key].file);
  function edit(key, change) {
    const file = key === "manifest" ? manifest : asset(key);
    const data = read(file);
    change(data);
    write(file, data);
  }
  const load = () => loadScenarioWithAdapter(root, id, identity => selectAdapter(identity, pilots));
  const simulate = () => {
    const { scenario, adapter } = load();
    return adapter.createSimulation(scenario);
  };
  return { root, asset, edit, load, simulate };
}

test("M06 resolves the local map reference through the selected rules and preserves all three definitions", t => {
  const midwayHashes = {
    1: digests[midway],
    4: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279"
  };
  const hashes = {
    [air]: digests[air],
    [circuit]: "04792bf78c5fccb67993491d06124af38b5ddd18f66b7d0eb39eefb76e700639"
  };
  for (const id of [midway, air, circuit]) {
    const { root, asset, edit, load, simulate } = copy(t, id);
    if (id !== midway) {
      assert.throws(() => loadScenarioWithAdapter(root, id, selectAdapter), /Unsupported ruleset or version/);
    }
    const { scenario } = load();
    const expectedHash = id === midway ? midwayHashes[scenario.manifest.version] : hashes[id];
    assert.ok(expectedHash, "Missing pinned definition for " + id + " v" + scenario.manifest.version);
    assert.deepEqual(scenario.map, read(asset("map")));
    assert.equal(definitionFor(scenario).sha256, expectedHash);
    const original = asset("map");
    edit("manifest", data => { data.map.file = "local.json"; });
    fs.renameSync(original, asset("map"));
    const relocated = load().scenario;
    assert.deepEqual(relocated.map, scenario.map);
    assert.notEqual(definitionFor(relocated).sha256, expectedHash);
    simulate();
    edit("map", map => { map.id = "other.map"; });
    assert.throws(load, /Data ID does not match manifest/);
    edit("map", map => { map.id = scenario.map.id; map.schemaVersion++; });
    assert.throws(load, /Unsupported data schema/);
    edit("manifest", data => { data.map.file = "../map.json"; });
    assert.throws(load, /Invalid scenario data reference/);
    edit("manifest", data => { data.ruleset = "unknown"; });
    assert.throws(load, /Unsupported ruleset or version/);
  }
});

test("M06 Midway uses the scenario plane, zone angles, ranges and ship speed in full and demo play", t => {
  const { edit, load, simulate } = copy(t, midway);
  edit("map", map => {
    map.width = 310;
    map.height = 240;
    map.anchor = { x: 150, y: 120 };
    map.zones.us = { axisDegrees: 12, halfDegrees: 30, inner: 60, outer: 120 };
  });
  // The fixed unit still comes from deployment until the scenario moves it too.
  const separate = simulate().engine.create();
  assert.deepEqual(separate.bases.midway.pos, { x: 137.5, y: 100 });
  close(separate.bases.yorktown.pos.x, 150 + 98);
  close(separate.bases.yorktown.pos.y, 120);
  edit("deployment", data => {
    data.surface.find(entry => entry.id === "midway").fixed = { x: 150, y: 120 };
    const carrier = data.surface.find(entry => entry.id === "yorktown");
    carrier.start.range = 90;
    carrier.demo.range = 75;
    data.unitOverrides = { [carrier.typeId]: { speed: 24 } };
  });
  const { scenario } = load();
  const { engine, clientScript } = simulate();
  const config = JSON.parse(clientScript.slice("const MidwayUnitConfiguration = ".length, -2));
  assert.deepEqual(config.map, { dimensions: { width: 310, height: 240 }, anchor: scenario.map.anchor,
    zones: { jp: { axis: Math.PI, half: Math.PI / 4, inner: 65, outer: 115 },
      us: { axis: 12 * Math.PI / 180, half: 30 * Math.PI / 180, inner: 60, outer: 120 } },
    chart: scenario.map.chart });
  assert.deepEqual(engine.MAP, config.map.dimensions);
  assert.deepEqual(engine.ZONES, config.map.zones);
  assert.equal(engine.inMap({ x: 310, y: 240 }), true);
  assert.equal(engine.inMap({ x: 310, y: 241 }), false);
  for (const demo of [false, true]) {
    const state = engine.create({ human: "us", demo });
    const ship = state.bases.yorktown;
    const island = state.bases.midway;
    assert.deepEqual(island.pos, scenario.map.anchor);
    assert.equal(ship.speed, 24);
    assert.equal(state.flights["yorktown-wildcat-1"].base, ship.id);
    // Fraction 0.3 in the modified sector gives 12 + (2 * 0.3 - 1) * 30 = 0 degrees.
    close(ship.pos.x, 150 + (demo ? 75 : 90));
    close(ship.pos.y, 120);
    assert.equal(engine.inZone("jp", ship.pos), false);
    assert.equal(engine.deploy(state, ship, { x: 209, y: 120 }), false);
    assert.equal(engine.deploy(state, ship, { x: 271, y: 120 }), false);
    assert.equal(engine.deploy(state, ship, { x: 150, y: 200 }), false);
    assert.equal(engine.deploy(state, ship, { x: 210, y: 120 }), true);
    assert.equal(engine.deploy(state, ship, { x: 270, y: 120 }), true);
    assert.equal(engine.start(state), true);
    assert.equal(engine.setCourse(state, ship, [{ x: 311, y: 120 }]), false);
    assert.equal(engine.setCourse(state, ship, [{ x: 310, y: 120 }]), true);
    const start = { ...ship.pos };
    engine.tick(state);
    assert.equal(state.time, 0.25);
    close(engine.distance(start, ship.pos), ship.speed * state.time / 60);
    close(ship.pos.x, 270 + ship.speed * state.time / 60);
    close(ship.pos.y, 120);
  }
});

test("M06 geographic changes follow the assigned base and sector IDs without changing the scoring rule", t => {
  const { edit, simulate } = copy(t, air);
  edit("map", map => {
    Object.assign(map.bases[0], { id: "home", lat: 51.62, lon: -0.2 });
    Object.assign(map.sectors[0], { id: "first", lat: 51.3, lon: 0.4 });
  });
  assert.throws(simulate, /Invalid group base/);
  edit("deployment", data => { data.aircraft.find(unit => unit.side === "raf").base = "home"; });
  const { engine } = simulate();
  const room = engine.create("local");
  const view = seat => engine.project(room, seat);
  assert.deepEqual(view("raf").bases, [{ id: "home", label: "Hendon", lat: 51.62, lon: -0.2, side: "raf" }]);
  assert.equal(view("raf").units[0].base, "home");
  assert.doesNotMatch(JSON.stringify(view("lw")), /Hendon|home|raf-504/);
  assert.doesNotMatch(JSON.stringify(view("raf")), /Calais|calais|lw-kg76/);
  assert.deepEqual(view("lw").sectors, view("raf").sectors);
  assert.deepEqual(view("raf").sectors[0], { id: "first", label: "London", lat: 51.3, lon: 0.4 });
  const play = (seat, sectorId) => engine.act(room, seat, view(seat).actions.find(a => a.sectorId === sectorId));
  assert.throws(() => engine.act(room, "lw", { ...view("lw").actions[0], sectorId: "london" }), /Invalid order/);
  play("lw", "first");
  const alternative = engine.create("local");
  engine.act(alternative, "lw", engine.project(alternative, "lw").actions.find(a => a.sectorId === "kent"));
  assert.deepEqual(view("raf"), engine.project(alternative, "raf"));
  assert.deepEqual(view("raf").history, []);
  assert.equal(Object.hasOwn(view("raf"), "pending"), false);
  play("raf", "first");
  assert.deepEqual(view("lw").scores, { raf: 1, lw: 0 });
  play("lw", "first");
  play("raf", "kent");
  assert.deepEqual(view("raf").scores, { raf: 1, lw: 1 });
});

test("M06 rejects incompatible references, limits and map shapes at the existing v1 boundaries", t => {
  const sea = copy(t, midway);
  const sky = copy(t, air);
  const exercise = copy(t, circuit);
  const check = (fixture, key, change, error, stage = "simulation") => {
    const file = fixture.asset(key);
    const original = read(file);
    fixture.edit(key, change);
    if (stage === "load") {
      assert.throws(fixture.load, error);
    } else {
      const { scenario, adapter } = fixture.load();
      assert.throws(() => adapter.createSimulation(scenario), error);
    }
    write(file, original);
  };
  check(sea, "map", m => { m.chart.origin.latitude = 91; }, /Invalid chart origin/, "load");
  check(sea, "map", m => { m.anchor.x = m.width + 1; }, /Invalid chart map dimensions/, "load");
  check(sea, "map", m => { delete m.chart; m.anchor.x = m.width + 1; }, /Invalid map anchor/);
  check(sea, "map", m => { m.zones.jp.outer = 1; }, /Invalid deployment zone/);
  check(sea, "deployment", d => { d.groups[0].base = "missing"; }, /Invalid aircraft type or base/);
  check(sky, "map", m => { m.bases[0].side = "lw"; }, /Invalid group base/);
  check(sky, "map", m => { m.bases[0].lat = 91; }, /Invalid coordinates/);
  check(sky, "map", m => { m.sectors[0].lon = -181; }, /Invalid coordinates/);
  check(sky, "map", m => { m.sectors[1].id = m.sectors[0].id; }, /Duplicate location/);
  check(exercise, "map", m => { m.beacons.pop(); }, /Invalid beacon route/);
  for (const [target, other, error] of [[sea, sky, /Invalid map dimensions/], [sky, sea, /Expected distinct bases/]]) {
    const original = read(target.asset("map"));
    write(target.asset("map"), { ...other.load().scenario.map, id: original.id });
    const { scenario, adapter } = target.load();
    assert.throws(() => adapter.createSimulation(scenario), error);
    write(target.asset("map"), original);
  }
});

test("M06 map-only revisions pin both saved rooms without changing rules or disclosing a pending choice", t => {
  const sea = copy(t, midway);
  const sky = copy(t, air);
  const file = path.join(temporary(t), "catalog.json");
  function catalog(seaRoot, skyRoot, previousLibraries = []) {
    write(file, [
      { id: midway, launchBase: "./", libraryDir: seaRoot, previousLibraries },
      { id: air, launchBase: "britain/", libraryDir: skyRoot, previousLibraries }
    ]);
    return createCatalog({ file }, pilots);
  }
  const initial = catalog(library, library);
  const naval = initial.main.current;
  const sector = initial.resolve("/britain/").route.current;
  const { rng, ...state } = naval.engine.create({ human: "us", demo: true, computerSide: "jp" });
  const first = { id: "a".repeat(24), activeAt: 1, mode: "demo", hostSide: "us", seats: { us: {} },
    ...naval.format.metadata, state, history: [] };
  const second = { id: "b".repeat(24), activeAt: 1, ...sector.format.metadata, ...sector.engine.create("local") };
  sector.engine.act(second, "lw", sector.engine.project(second, "lw").actions[0]);
  const saved = [first, second].map(room => serialize(room));

  sea.edit("map", map => { map.chart.graticule.minSpacingPx += 8; });
  sky.edit("map", map => { map.sectors[0].lat += 0.05; });
  const missing = catalog(sea.root, sky.root);
  for (const bytes of saved) {
    const room = deserialize(bytes);
    assert.throws(() => missing.recover(room, room.id), /Incompatible definition/);
  }

  const restarted = catalog(sea.root, sky.root, [library]);
  const [oldSea, oldAir] = saved.map(bytes => {
    const room = deserialize(bytes);
    restarted.recover(room, room.id);
    const previous = restarted.context(room);
    assert.deepEqual(previous.format.metadata.scenario, previous.route.current.format.metadata.scenario);
    assert.notDeepEqual(previous.format.metadata.definition, previous.route.current.format.metadata.definition);
    return { room, previous, current: previous.route.current };
  });
  assert.equal(oldSea.previous.clientScript, naval.clientScript);
  assert.notEqual(oldSea.current.clientScript, naval.clientScript);
  const next = oldSea.current.engine.create({ human: "us", demo: true, computerSide: "jp" });
  assert.deepEqual(next.bases, oldSea.room.state.bases);
  assert.deepEqual(next.flights, oldSea.room.state.flights);
  const before = oldAir.previous.engine.project(oldAir.room, "raf");
  assert.deepEqual(before, sector.engine.project(second, "raf"));
  const current = oldAir.current.engine;
  const fresh = current.create("local");
  current.act(fresh, "lw", current.project(fresh, "lw").actions[0]);
  const after = current.project(fresh, "raf");
  assert.notDeepEqual(before.sectors, after.sectors);
  assert.deepEqual({ ...before, sectors: after.sectors }, after);
  oldAir.previous.engine.act(oldAir.room, "raf", before.actions[0]);
  current.act(fresh, "raf", after.actions[0]);
  assert.deepEqual(oldAir.room.state.scores, fresh.state.scores);
});
