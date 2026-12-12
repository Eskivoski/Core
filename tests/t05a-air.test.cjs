"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const content = require("../server/adapters/air-navigation/content.cjs");
const { createSimulation } = require("../server/adapters/air-navigation/simulation.cjs");

const fixture = path.join(__dirname, "fixtures", "t05a");
const id = "t05a-circuit";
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

test("T05A loader accepts structural data that the adapter rejects before the first turn", t => {
  const root = copyFixture(t);
  const folder = path.join(root, "scenarios", id);
  const { deployment, objectives } = read(root);
  for (const route of [[], ["nube", "nube"], ["nube", "missing"]]) {
    fs.writeFileSync(path.join(folder, "objectives.json"), JSON.stringify({ ...objectives, route }));
    const sample = read(root);
    assert.deepEqual(sample.objectives.route, route);
    assert.throws(() => createSimulation(sample), /Invalid beacon route/);
  }
  fs.writeFileSync(path.join(folder, "objectives.json"), JSON.stringify(objectives));
  deployment.aircraft.pop();
  fs.writeFileSync(path.join(folder, "deployment.json"), JSON.stringify(deployment));
  const solo = read(root);
  assert.throws(() => createSimulation(solo), /Two aircraft required/);
});

test("T05A uses the loaded route and requires the declared flight capabilities", () => {
  const sample = read();
  sample.objectives.route.reverse();
  const { engine } = createSimulation(sample);
  const game = engine.create();
  assert.throws(() => engine.act(game, "luna", { action: "advance", target: "nube" }), /Invalid action/);
  engine.act(game, "luna", { action: "advance", target: "arco" });
  assert.equal(engine.project(game, "luna").aircraft[0].score, 1);
  sample.units["test.glider"].capabilities = ["circle"];
  assert.throws(() => createSimulation(sample), /Invalid flight capabilities/);
});

test("T05A waits for both final turns and rejects invalid orders without advancing", () => {
  const { engine } = createSimulation(read());
  const game = engine.create();
  const nube = { action: "advance", target: "nube" };
  const arco = { action: "advance", target: "arco" };
  const initial = structuredClone(game);
  assert.throws(() => engine.act(game, "sol", nube), /Out of turn/);
  for (const order of [{ action: "advance" }, arco, { action: "land" }, { action: "circle", target: "nube" },
    { ...nube, actor: "sol" }, null]) {
    assert.throws(() => engine.act(game, "luna", order), /Invalid action/);
  }
  assert.deepEqual(game, initial);
  engine.act(game, "luna", nube);
  assert.equal(game.state.active, "sol");
  engine.act(game, "sol", { action: "circle" });
  const halfway = structuredClone(game);
  assert.throws(() => engine.act(game, "luna", nube), /Invalid action/);
  assert.deepEqual(game, halfway);
  engine.act(game, "luna", arco);
  assert.deepEqual(game.state, { phase: "play", round: 2, active: "sol", progress: { luna: 2, sol: 0 }, result: null });
  engine.act(game, "sol", nube);
  const final = structuredClone(game);
  assert.equal(game.state.active, null);
  assert.deepEqual(game.state.result, { outcome: "victory", winner: "luna", reason: "more-beacons" });
  assert.deepEqual(engine.project(game, "sol").aircraft.map(entry => entry.score), [2, 1]);
  assert.throws(() => engine.act(game, "sol", arco), /Circuit finished/);
  assert.deepEqual(game, final);
});

test("T05A awards the second pilot a win or records a draw even at zero", () => {
  const { engine } = createSimulation(read());
  for (const [a, b, winner] of [[1, 2, "sol"], [2, 2, null], [0, 0, null]]) {
    const game = engine.create();
    for (const [index, target] of ["nube", "arco"].entries()) {
      engine.act(game, "luna", index < a ? { action: "advance", target } : { action: "circle" });
      engine.act(game, "sol", index < b ? { action: "advance", target } : { action: "circle" });
    }
    const view = engine.project(game, "luna");
    assert.equal(view.phase, "finished");
    assert.equal(view.active, null);
    assert.deepEqual(view.aircraft.map(entry => entry.score), [a, b]);
    assert.deepEqual(view.result, winner ? { outcome: "victory", winner, reason: "more-beacons" }
      : { outcome: "draw", winner: null, reason: "equal-beacons" });
  }
});
