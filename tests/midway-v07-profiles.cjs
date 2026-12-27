"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { loadCandidateProfiles, profilePath } = require("../scripts/validate-midway-v07-profiles.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { createRoomFormat } = require("../server/room-format.cjs");
const { copyMidwayContent, library, temporary } = require("./scenario-fixture.cjs");

assert.ok(process.env.M07_BASELINE_LIBRARY_DIR, "Set M07_BASELINE_LIBRARY_DIR to the M07-05 Library export");
const baseline = path.resolve(process.env.M07_BASELINE_LIBRARY_DIR);
const coordination = process.env.M07_COORDINATION_DIR || path.resolve(__dirname, "../../Coordination");
const referenceBlob = "5a5550ce98019eaea69ff3766c5f40f0a3d224cb";

test("v.07 aircraft profiles and deck limits match the audit reference by stable ID", () => {
  const html = execFileSync("git", ["cat-file", "blob", referenceBlob], {
    cwd: coordination, encoding: "utf8", maxBuffer: 2_000_000
  });
  function reference(name) {
    const match = html.match(new RegExp("const " + name + " = (\\{[\\s\\S]*?\\});"));
    assert.ok(match, "Missing " + name + " in the pinned reference");
    // Evaluate the audited object literal only, never the standalone game.
    return JSON.parse(JSON.stringify(runInNewContext("(" + match[1] + ")", {}, { timeout: 1000 })));
  }
  const { flightProfiles, deckCapacity } = loadCandidateProfiles(library);
  const aliases = { kateScout: "kate-scout", sbdScout: "sbd-scout" };
  const roles = {
    Caza: "fighter", Picado: "dive-bomber", Torpedero: "torpedo-bomber", Explorador: "reconnaissance",
    "Hidroavión explorador": "reconnaissance-seaplane", "Bombardeo horizontal": "level-bomber"
  };
  const expected = Object.fromEntries(Object.entries(reference("TYPES")).map(([alias, type]) => {
    const { cruise, speed, fuel, service, sea, air, role, scout, defense } = type;
    const damage = Object.fromEntries(["fighter", "strike", "land"].filter(key => key in type)
      .map(key => [key, type[key]]));
    const id = "ww2-pacific." + (aliases[alias] ?? alias);
    return [id, { alias, cruiseKnots: cruise, maxKnots: speed, fuelNm: fuel, serviceMinutes: service,
      seaDetectionNm: sea, airDetectionNm: air, role: roles[role], scout: Boolean(scout), defense, damage }];
  }));
  assert.equal(Object.keys(expected).length, 16);
  assert.deepEqual(flightProfiles, expected);
  const limits = reference("CARRIER_CAPACITY");
  assert.equal(Object.keys(limits).length, 7);
  assert.deepEqual(deckCapacity, { unit: "aircraft", byCarrierId: limits });
});

test("The explicit candidate preflight rejects invalid profiles and mixed capacity units", t => {
  const root = copyMidwayContent(temporary(t));
  const file = path.join(root, profilePath);
  const good = loadCandidateProfiles(root);
  const zero = "ww2-pacific.zero";
  assert.deepEqual(good, loadCandidateProfiles(library));
  const cases = [
    ["missing profile", data => delete data.flightProfiles[zero], /Missing aircraft profile: ww2-pacific\.zero/],
    ["duplicate alias", data => { data.flightProfiles[zero].alias = "kateScout"; }, /Duplicate aircraft alias: kateScout/],
    ["zero cruise", data => { data.flightProfiles[zero].cruiseKnots = 0; }, /Invalid cruiseKnots/],
    ["negative maximum", data => { data.flightProfiles[zero].maxKnots = -1; }, /Invalid maxKnots/],
    ["numeric string", data => { data.flightProfiles[zero].maxKnots = "225"; }, /Invalid maxKnots/],
    ["inverted speeds", data => { data.flightProfiles[zero].maxKnots = 140; }, /Cruise exceeds maximum/],
    ["group capacity", data => { data.deckCapacity.unit = "groups"; }, /require a single aircraft unit/],
    ["mixed units", data => { data.deckCapacity.byCarrierId.akagi = { unit: "groups", count: 8 }; },
      /Expected a positive aircraft count for akagi/],
    ["missing deck", data => delete data.deckCapacity.byCarrierId.akagi, /Missing carrier capacity: akagi/],
    ["cruiser deck", data => { data.deckCapacity.byCarrierId.tone = 4; }, /Unexpected carrier capacity: tone/]
  ];
  for (const [label, change, error] of cases) {
    const data = structuredClone(good);
    change(data);
    fs.writeFileSync(file, JSON.stringify(data));
    assert.throws(() => loadCandidateProfiles(root), error, label);
  }
  const script = path.join(__dirname, "../scripts/validate-midway-v07-profiles.cjs");
  const invalid = spawnSync(process.execPath, [script, root], { encoding: "utf8" });
  assert.equal(invalid.status, 1, invalid.stderr);
  assert.match(invalid.stderr, /Unexpected carrier capacity: tone/);
  const valid = spawnSync(process.execPath, [script, library], { encoding: "utf8" });
  assert.equal(valid.status, 0, valid.stderr);
  assert.match(valid.stdout, /Validated 16 aircraft profiles and 7 aircraft deck limits/);
});

test("E01 retains its identity, palette, group limits and deterministic outcomes", () => {
  assert.ok(!fs.existsSync(path.join(baseline, profilePath)), "The control must precede M07-07");
  const original = createCatalog({ library: baseline }).main.current;
  const candidate = createCatalog({ library }).main.current;
  assert.deepEqual(candidate.format.metadata, original.format.metadata);
  const { scenario, definition } = candidate.format.metadata;
  assert.equal(scenario.version, 4);
  assert.equal(scenario.rulesVersion, 3);
  assert.equal(definition.sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
  assert.deepEqual(candidate.scenario.colors, original.scenario.colors);
  assert.deepEqual(candidate.scenario.unitColors, original.scenario.unitColors);
  assert.deepEqual(candidate.engine.TYPES, original.engine.TYPES);
  assert.deepEqual(candidate.scenario.balance.surface.carrierCapacity,
    { akagi: 8, kaga: 9, soryu: 8, hiryu: 7, enterprise: 8, hornet: 8, yorktown: 8 });

  function play(engine, human) {
    const state = engine.create({ human, computerSide: engine.other(human) });
    assert.equal(Object.values(state.flights).reduce((total, flight) => total + flight.count, 0), 558);
    state.randomState = 1642;
    assert.ok(engine.start(state));
    for (let step = 0; step < 1680 && state.phase === "play"; step++) engine.tick(state);
    assert.equal(state.phase, "end");
    assert.equal(state.time, 420);
    const { rng, ...end } = state;
    return end;
  }
  for (const [human, results] of [
    ["us", { jp: 28, us: 0, winner: "jp" }],
    ["jp", { jp: 0, us: 37, winner: "us" }]
  ]) {
    const played = play(candidate.engine, human);
    assert.deepEqual(played, play(original.engine, human));
    assert.deepEqual(played.results, results);
  }
});

test("Battle of Britain loads and plays identically against the M07-05 Library baseline", () => {
  function play(root) {
    const { scenario, adapter } = loadScenarioWithAdapter(root, "battle-of-britain-1940",
      identity => selectAdapter(identity, { enableHistoricalPilot: true }));
    const { engine, restore } = adapter.createSimulation(scenario);
    const room = engine.create();
    const views = [];
    for (let turn = 0; turn < scenario.objectives.rounds * 2; turn++) {
      const { active } = room.state;
      const view = engine.project(room, active);
      views.push(view);
      engine.act(room, active, view.actions.at(-1));
    }
    assert.equal(room.state.phase, "finished");
    return { scenario, room, views, metadata: createRoomFormat(scenario, restore).metadata };
  }
  assert.deepEqual(play(library), play(baseline));
});
