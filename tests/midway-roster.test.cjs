"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");

const library = process.env.LIBRARY_DIR || path.resolve(__dirname, "../../Library");
const scenario = loadScenario(library, "midway-1942");

function copyLibrary(t) {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "midway-roster-"));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  for (const dir of ["units", "scenarios", "assets"]) {
    if (fs.existsSync(path.join(library, dir))) {
      fs.cpSync(path.join(library, dir), path.join(copy, dir), { recursive: true });
    }
  }
  return copy;
}

function checkStartupFailure(library, error) {
  const server = spawnSync(process.execPath, [require.resolve("../server/server.cjs")], {
    env: { ...process.env, LIBRARY_DIR: library, SCENARIO_ID: "midway-1942", SCENARIO_CATALOG_FILE: "",
      MIDWAY_ACCESS_FILE: "", DATA_DIR: path.join(library, "saves"), HOST: "127.0.0.1", PORT: "0" },
    encoding: "utf8", timeout: 5000
  });
  assert.equal(server.status, 1, server.stderr);
  assert.match(server.stderr, error);
  assert.doesNotMatch(server.stdout, /listening/);
  assert.equal(fs.existsSync(path.join(library, "saves")), false);
}

test("Midway with only the airfield and its 12 groups fails before server startup", t => {
  const copy = copyLibrary(t);
  const { surface, groups, ...deployment } = structuredClone(scenario.deployment);
  deployment.surface = surface.filter(entry => entry.id === "midway");
  deployment.groups = groups.filter(group => group.base === "midway");
  assert.equal(deployment.groups.length, 12);
  const directory = path.join(copy, "scenarios/midway-1942/deployment");
  fs.writeFileSync(path.join(directory, "units.json"), JSON.stringify(deployment));
  const roleFile = path.join(directory, "roles.json");
  if (fs.existsSync(roleFile)) {
    const roles = JSON.parse(fs.readFileSync(roleFile, "utf8"));
    if (roles.instanceOverrides) {
      const retained = new Set([...deployment.surface, ...deployment.groups].map(entry => entry.id));
      for (const { id } of [...surface, ...groups]) {
        if (!retained.has(id)) delete roles.instanceOverrides[id];
      }
      fs.writeFileSync(roleFile, JSON.stringify(roles));
    }
  }

  // Previously every([]) gave US victory and both scores were NaN at minute 0.25.
  const loaded = loadScenario(copy, "midway-1942");
  const error = /Midway full .*requires a carrier for jp/;
  assert.throws(() => createSimulation(loaded), error);
  checkStartupFailure(copy, error);
});

test("Midway rejects a role override for a missing instance before server startup", t => {
  const copy = copyLibrary(t);
  const catalog = path.join(copy, "units/roles.json");
  if (!fs.existsSync(catalog)) {
    fs.writeFileSync(catalog, JSON.stringify({ schemaVersion: 1, families: {}, models: {} }));
  }
  const file = path.join(copy, "scenarios/midway-1942/deployment/roles.json");
  const roles = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) :
    { schemaVersion: 1, scenarioId: "midway-1942" };
  const id = "missing-test-instance";
  assert.ok(!scenario.elements.has("midway-1942.instance." + id));
  roles.instanceOverrides = { ...roles.instanceOverrides, [id]: { primaryRole: "reconnaissance" } };
  fs.writeFileSync(file, JSON.stringify(roles));

  const error = /Unknown role instance: missing-test-instance\b/;
  assert.throws(() => loadScenario(copy, "midway-1942"), error);
  checkStartupFailure(copy, error);
});

for (const side of ["jp", "us"]) {
  for (const demo of [false, true]) {
    const mode = demo ? "demo" : "full";
    test("Midway " + mode + " needs carriers and aircraft for " + side, () => {
      const missingCarriers = structuredClone(scenario);
      const { surface, groups } = missingCarriers.deployment;
      const carriers = new Set(surface.filter(entry => entry.side === side &&
        scenario.units[entry.typeId].kind === "carrier").map(entry => entry.id));
      if (demo) {
        for (const entry of surface) if (carriers.has(entry.id)) delete entry.demo;
        for (const group of groups) if (carriers.has(group.base)) delete group.demoCount;
      } else {
        missingCarriers.deployment.surface = surface.filter(entry => !carriers.has(entry.id));
        missingCarriers.deployment.groups = groups.filter(group => !carriers.has(group.base));
      }
      assert.throws(() => createSimulation(missingCarriers),
        new RegExp("Midway " + mode + " .*requires a carrier for " + side));

      const missingAircraft = structuredClone(scenario);
      const roster = missingAircraft.deployment;
      const bases = new Set(roster.surface.filter(entry => entry.side === side).map(entry => entry.id));
      if (demo) {
        for (const group of roster.groups) if (bases.has(group.base)) delete group.demoCount;
      } else {
        roster.groups = roster.groups.filter(group => !bases.has(group.base));
      }
      assert.throws(() => createSimulation(missingAircraft),
        new RegExp("Midway " + mode + " .*requires an aircraft group for " + side));
    });
  }
}

test("Midway checks the airfield, sides, starting health and demo positions", () => {
  function reject(change, message) {
    const copy = structuredClone(scenario);
    change(copy, copy.deployment.surface.find(entry => entry.id === "midway"));
    assert.throws(() => createSimulation(copy), message);
  }
  reject(copy => { copy.objectives.airfieldVictoryTarget = "other"; }, /airfield victory target/);
  reject((copy, island) => { island.typeId = "ww2-pacific.tone"; }, /fixed US island/);
  reject((copy, island) => {
    delete island.demo;
    for (const group of copy.deployment.groups) if (group.base === island.id) delete group.demoCount;
  }, /demo requires the fixed US island/);
  reject(copy => { copy.deployment.surface[0].side = "other"; }, /Invalid Midway side/);
  reject(copy => { copy.balance.surface.initialHull = 0; }, /positive initial hull/);
  reject(copy => { copy.deployment.surface[0].demo = true; }, /demo position for akagi/);
  reject(copy => { delete copy.deployment.surface[0].demo; }, /Invalid demo base or count for akagi/);
});

test("a reduced Midway fleet plays in all modes and retains both victory conditions", () => {
  const copy = structuredClone(scenario);
  const keep = new Set(["akagi", "yorktown", "midway"]);
  copy.deployment.surface = copy.deployment.surface.filter(entry => keep.has(entry.id));
  copy.deployment.groups = copy.deployment.groups.filter(group => keep.has(group.base));
  const { engine } = createSimulation(copy);
  for (const [demo, human, computerSide, winner] of [
    [false, "us", null, "us"], [false, "us", "jp", "jp"], [false, "jp", "us", "us"],
    [true, "us", "jp", "us"], [true, "jp", "us", "jp"]
  ]) {
    const game = engine.create({ human, computerSide, demo });
    game.randomState = 1642;
    assert.ok(engine.start(game));
    engine.tick(game);
    assert.equal(game.phase, "play");
    assert.equal(game.time, 0.25);
    game.bases.yorktown.hp = 0;
    engine.tick(game);
    assert.equal(game.phase, "play");
    game.bases[winner === "us" ? "akagi" : "midway"].hp = 0;
    engine.tick(game);
    assert.equal(game.results.winner, winner);
    assert.ok(game.results.decidedByObjectives);
    assert.ok(Number.isFinite(game.results.jp) && Number.isFinite(game.results.us));
  }
});
