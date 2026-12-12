"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");

const fixture = path.join(__dirname, "fixtures", "t05a");
const id = "t05a-circuit";
const content = {
  instances: deployment => deployment.aircraft,
  overrideFields: new Set(),
  loadArtwork: () => ({})
};
const read = (root = fixture) => loadScenario(root, id, content);

function copyFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t05a-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(fixture, root, { recursive: true });
  return root;
}

test("T05A loader resolves two distinct aircraft from one type without bases or artwork", () => {
  const { manifest, deployment, elements, units, artwork, counters } = read();
  assert.equal(manifest.id, id);
  assert.deepEqual(Object.keys(deployment).sort(), ["aircraft", "id", "schemaVersion"]);
  for (const aircraft of deployment.aircraft) assert.deepEqual(Object.keys(aircraft).sort(), ["id", "typeId"]);
  assert.deepEqual([...elements], [
    ["t05a-circuit.instance.luna", "test.glider"],
    ["t05a-circuit.instance.sol", "test.glider"]
  ]);
  assert.deepEqual(units, { "test.glider": { kind: "air", capabilities: ["advance", "circle"] } });
  assert.deepEqual(artwork, {});
  assert.equal(counters.size, 0);
});

test("T05A loader rejects unknown types, duplicate instances and forbidden overrides", t => {
  const root = copyFixture(t);
  const file = path.join(root, "scenarios", id, "deployment.json");
  const original = read(root).deployment;
  for (const [change, error] of [
    [d => d.aircraft[1].typeId = "test.missing", /Unknown unit ID: test\.missing/],
    [d => d.aircraft[1].id = "luna", /Duplicate content ID: t05a-circuit\.instance\.luna/],
    [d => d.unitOverrides = { "test.glider": { kind: 1 } }, /Invalid unit override: test\.glider\.kind/]
  ]) {
    const deployment = structuredClone(original);
    change(deployment);
    fs.writeFileSync(file, JSON.stringify(deployment));
    assert.throws(() => read(root), error);
  }
});

// Test-only scorecard for one circuit. Core loads the data, but has no such game mode.
function start({ manifest, deployment, units, map, objectives, balance }) {
  assert.equal(manifest.ruleset, "test.air-navigation");
  assert.equal(manifest.rulesVersion, 1);
  assert.deepEqual(manifest.modes, ["local"]);
  const pilots = deployment.aircraft;
  assert.equal(pilots.length, 2, "Two aircraft required");
  for (const { typeId } of pilots) {
    assert.equal(units[typeId].kind, "air");
    for (const action of ["advance", "circle"]) {
      assert.ok(units[typeId].capabilities.includes(action), "Missing capability: " + action);
    }
  }
  const { route, rounds } = objectives;
  assert.equal(rounds, 2);
  assert.ok(Array.isArray(route) && Array.isArray(map.beacons) &&
    route.length === rounds && new Set(route).size === rounds &&
    route.every(point => typeof point === "string" && point && map.beacons.includes(point)), "Invalid beacon route");
  assert.equal(balance.pointsPerBeacon, 1);

  const [first, second] = pilots.map(pilot => pilot.id);
  const scores = { [first]: 0, [second]: 0 };
  let turn = 0;
  function snapshot() {
    const finished = turn === pilots.length * rounds;
    const active = finished ? null : pilots[turn % pilots.length].id;
    let result = null;
    if (finished) {
      result = scores[first] === scores[second] ? "draw" : scores[first] > scores[second] ? first : second;
    }
    return { active, scores: { ...scores }, result };
  }
  function act(pilot, action, target) {
    const { active } = snapshot();
    assert.ok(active, "Circuit finished");
    assert.equal(pilot, active, "Out of turn");
    if (action === "advance") {
      const visited = scores[pilot] / balance.pointsPerBeacon;
      assert.equal(target, route[visited], "Expected next beacon");
      scores[pilot] += balance.pointsPerBeacon;
    } else {
      assert.ok(action === "circle" && target === undefined, "Invalid action");
    }
    turn++;
    return snapshot();
  }
  return { snapshot, act };
}

test("T05A loader accepts structural data that the scorecard rejects before the first turn", t => {
  const root = copyFixture(t);
  const folder = path.join(root, "scenarios", id);
  const { deployment, objectives } = read(root);
  for (const route of [[], ["nube", "nube"], ["nube", "missing"]]) {
    fs.writeFileSync(path.join(folder, "objectives.json"), JSON.stringify({ ...objectives, route }));
    const sample = read(root);
    assert.deepEqual(sample.objectives.route, route);
    assert.throws(() => start(sample), /Invalid beacon route/);
  }
  fs.writeFileSync(path.join(folder, "objectives.json"), JSON.stringify(objectives));
  deployment.aircraft.pop();
  fs.writeFileSync(path.join(folder, "deployment.json"), JSON.stringify(deployment));
  const solo = read(root);
  assert.throws(() => start(solo), /Two aircraft required/);
});

test("T05A scorecard requires the declared flight capabilities and follows the loaded route", () => {
  const sample = read();
  sample.objectives.route.reverse();
  const { act } = start(sample);
  assert.throws(() => act("luna", "advance", "nube"), /Expected next beacon/);
  assert.equal(act("luna", "advance", "arco").scores.luna, 1);
  sample.units["test.glider"].capabilities = ["circle"];
  assert.throws(() => start(sample), /Missing capability: advance/);
});

test("T05A scorecard waits for both final turns and rejects invalid orders without advancing", () => {
  const { act, snapshot } = start(read());
  const initial = { active: "luna", scores: { luna: 0, sol: 0 }, result: null };
  assert.deepEqual(snapshot(), initial);
  assert.throws(() => act("sol", "advance", "nube"), /Out of turn/);
  assert.throws(() => act("luna", "advance"), /Expected next beacon/);
  assert.throws(() => act("luna", "advance", "arco"), /Expected next beacon/);
  assert.throws(() => act("luna", "land"), /Invalid action/);
  assert.throws(() => act("luna", "circle", "nube"), /Invalid action/);
  assert.deepEqual(snapshot(), initial);
  assert.deepEqual(act("luna", "advance", "nube"), { active: "sol", scores: { luna: 1, sol: 0 }, result: null });
  act("sol", "circle");
  assert.throws(() => act("luna", "advance", "nube"), /Expected next beacon/);
  assert.deepEqual(act("luna", "advance", "arco"), { active: "sol", scores: { luna: 2, sol: 0 }, result: null });
  const final = act("sol", "advance", "nube");
  assert.deepEqual(final, { active: null, scores: { luna: 2, sol: 1 }, result: "luna" });
  assert.throws(() => act("sol", "advance", "arco"), /Circuit finished/);
  assert.deepEqual(snapshot(), final);
});

test("T05A scorecard awards the second pilot a win or records a draw even at zero", () => {
  for (const [a, b, result] of [[1, 2, "sol"], [2, 2, "draw"], [0, 0, "draw"]]) {
    const { act, snapshot } = start(read());
    for (const [index, beacon] of ["nube", "arco"].entries()) {
      if (index < a) act("luna", "advance", beacon);
      else act("luna", "circle");
      if (index < b) act("sol", "advance", beacon);
      else act("sol", "circle");
    }
    assert.deepEqual(snapshot(), { active: null, scores: { luna: a, sol: b }, result });
  }
});
