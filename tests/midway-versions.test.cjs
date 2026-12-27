"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize, serialize } = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { readCapabilities } = require("../server/scenario-capabilities.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { definitionFor, roomMetadata } = require("../server/room-format.cjs");
const organization = require("../server/rooms/midway-organization.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library, midway, copyMidwayContent, legacyLibrary, temporary } = require("./scenario-fixture.cjs");

const catalog = createCatalog({ library });
const current = catalog.main.current;
const e01 = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279";

test("Midway catalog, simulation and capabilities require a supported scenario and rules pair", t => {
  const root = copyMidwayContent(temporary(t));
  const file = path.join(root, "scenarios", midway, "scenario.json");
  const config = path.join(root, "catalog.json");
  const { scenario } = current;
  assert.equal(current.format.metadata.definition.sha256, e01);
  assert.equal(current.engine.draftMissions, true);
  assert.equal(current.scenario.colors.ui.ocean, "#c9e0ed");
  assert.equal(current.scenario.colors.counterPalettes.usAir.face, "#102e48");
  assert.equal(current.scenario.colors.counterPalettes.jpAir.face, "#123d38");
  for (const [version, rulesVersion] of [[1, 2], [2, 3], [3, 3], [4, 2], [5, 3], [5, 4], [6, 5], [99, 1]]) {
    const manifest = { ...scenario.manifest, version, rulesVersion };
    const crossed = { ...scenario, manifest };
    assert.throws(() => createSimulation(crossed), /Unsupported ruleset or version/);
    assert.throws(() => readCapabilities({ ...current, scenario: crossed }), /Unsupported capability/);
    // Reject even before resolving a broken asset, in either catalog position.
    fs.writeFileSync(file, JSON.stringify({ ...manifest, map: null }));
    for (const [libraryDir, archive] of [[root, library], [library, root]]) {
      fs.writeFileSync(config, JSON.stringify([{ id: midway, launchBase: "./", libraryDir, previousLibraries: [archive] }]));
      assert.throws(() => createCatalog({ file: config }), /Unsupported ruleset or version/);
    }
  }
});

test("The registered Midway reader keeps its resolved inputs and definition across room creation", () => {
  const { scenario, format } = current;
  for (const edit of [
    () => { catalog.main.current = null; },
    () => { current.format = null; },
    () => { format.metadata.definition.sha256 = "0".repeat(64); },
    () => { scenario.manifest.rulesVersion++; },
    () => { scenario.units["ww2-pacific.e13a"].fuel--; },
    () => { scenario.balance.surface.initialHull++; },
    () => { scenario.deployment.groups.reverse(); },
    () => { scenario.map.width++; },
    () => { current.engine.TYPES.zero.speed++; },
    () => { current.engine.MAP.width++; },
    () => { current.engine.ZONES.us.inner++; },
    () => { scenario.objectives.fullMinutes--; },
    () => { scenario.counters.clear(); }
  ]) assert.throws(edit, TypeError);
  const a = current.engine.create(), b = current.engine.create();
  a.flights["akagi-zero-1"].count--;
  assert.notEqual(a.flights["akagi-zero-1"].count, b.flights["akagi-zero-1"].count);
  assert.equal(definitionFor(scenario).sha256, e01);
  assert.equal(catalog.context(format.metadata), current);
  assert.equal(catalog.context({ definition: format.metadata.definition }), undefined);
  assert.deepEqual(catalog.definitionInfo(e01), { id: midway, current: true, legacy: false });
});

function sample(source, organized) {
  const context = source.main.current;
  const { engine, format } = context;
  const room = { ...format.metadata, id: "1".repeat(24), activeAt: 1, mode: "pvp", hostSide: "us",
    seats: { us: { revision: 1 }, jp: { revision: 1 } }, state: engine.create(), history: [] };
  const capture = serverOperations().capture(source.context);
  if (organized) organization.configure({ MIDWAY_PILOT_ORGANIZATION: "1" },
    { host: "127.0.0.1" }).initialize(context, room, capture);
  room.state.randomState = 1642;
  assert.ok(engine.start(room.state));
  capture(room);
  delete room.state.rng;
  return serialize(room);
}

for (const organized of [false, true]) {
  const recover = room => organized ? organization.recover(catalog.context(room), room, room.id, true) :
    catalog.recover(room, room.id);

  test("Reject mismatched headers before touching a " + (organized ? "2/2" : "1/1") + " room", () => {
    const bytes = sample(catalog, organized);
    const valid = deserialize(bytes);
    assert.equal(valid.saveVersion, organized ? 2 : 1);
    const metadata = roomMetadata(valid);
    recover(valid);
    assert.equal(catalog.context(valid), current);
    assert.deepEqual(roomMetadata(valid), metadata);
    assert.equal(typeof valid.state.rng, "function");
    for (const edit of [
      r => r.scenario.version++, r => r.scenario.rulesVersion--, r => r.scenario.id = "test-aeronaval",
      r => r.scenario.ruleset = "air.sector", r => r.scenario.extra = 1,
      r => r.definition.schemaVersion++, r => r.definition.sha256 = "0".repeat(64),
      r => r.definition.extra = 1, r => delete r.scenario, r => delete r.definition,
      r => r.historyVersion++, r => r.saveVersion++, r => delete r.historyVersion, r => delete r.saveVersion,
      r => { r.saveVersion = r.historyVersion = organized ? 1 : 2; },
      r => { if (organized) delete r.organization; else r.organization = true; }
    ]) {
      const room = deserialize(bytes);
      edit(room);
      const before = structuredClone(room);
      assert.equal(catalog.context(room), undefined);
      assert.throws(() => recover(room), /Incompatible|matching definition|organization data/);
      assert.deepEqual(room, before);
    }
  });
}

test("A rejected IC 004 replay cannot acquire mode, format or RNG state", t => {
  const source = createCatalog({ library: legacyLibrary(t) });
  const { mode, scenario, definition, saveVersion, historyVersion, ...legacy } = deserialize(sample(source, false));
  const good = structuredClone(legacy);
  legacy.history[0].flights.pop();
  const before = structuredClone(legacy);
  assert.throws(() => source.recover(legacy, legacy.id), /Invalid Midway replay/);
  assert.deepEqual(legacy, before);
  source.recover(good, good.id);
  assert.equal(good.mode, "pvp");
  assert.equal(good.state.randomState, legacy.state.randomState);
  assert.deepEqual(roomMetadata(good), source.main.current.format.metadata);
});
