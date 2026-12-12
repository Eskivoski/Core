"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { serialize, deserialize } = require("node:v8");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createRoomFormat } = require("../server/room-format.cjs");
const content = require("../server/adapters/air-navigation/content.cjs");
const { createSimulation, loadCircuit } = require("../server/adapters/air-navigation/simulation.cjs");

const fixture = path.join(__dirname, "fixtures", "t05a");
const read = () => loadScenario(fixture, "t05a-circuit", content);
const { engine, format } = loadCircuit(fixture);
const createRoom = () => ({ id: "exercise", activeAt: 1, ...format.metadata, ...engine.create() });
const advance = { action: "advance", target: "nube" };
const circle = { action: "circle" };

test("T05B rejects incompatible rules, compositions and objectives before returning an engine", () => {
  const sample = read();
  for (const [change, error] of [
    [s => s.manifest.ruleset = "test.other", /ruleset/],
    [s => s.manifest.rulesVersion++, /ruleset/],
    [s => s.manifest.modes.push("demo"), /local mode/],
    [s => s.deployment.aircraft.push({ id: "extra", typeId: "test.glider" }), /Two aircraft/],
    [s => s.deployment.aircraft.reverse(), /turn order/],
    [s => s.deployment.aircraft[0].count = 2, /individual glider/],
    [s => s.deployment.other = [], /deployment field/],
    [s => s.units["test.glider"].kind = "other", /Invalid glider/],
    [s => s.units["test.glider"].capabilities = "advance circle", /capabilities/],
    [s => s.units["test.glider"].capabilities.push("land"), /capabilities/],
    [s => s.map.beacons = ["nube", "nube"], /route/],
    [s => s.map.beacons.push("extra"), /route/],
    [s => s.objectives.rounds++, /rounds/],
    [s => s.balance.pointsPerBeacon = 0, /point per beacon/]
  ]) {
    const invalid = structuredClone(sample);
    change(invalid);
    assert.throws(() => createSimulation(invalid), error);
  }
  assert.throws(() => engine.create("demo"), /Unsupported mode/);
});

test("T05B shares the route, progress and accepted orders, but offers only the viewer's own actions", () => {
  const room = createRoom();
  const first = engine.project(room, "luna");
  assert.equal(first.scenarioId, "t05a-circuit");
  assert.equal(first.mode, "local");
  assert.equal(first.phase, "play");
  assert.equal(first.round, 1);
  assert.equal(first.active, "luna");
  assert.deepEqual(first.route, ["nube", "arco"]);
  assert.deepEqual(first.capabilities, {
    modules: ["map", "selection", "orders", "scoreboard", "history", "result"],
    actions: ["advance", "circle"]
  });
  const available = [advance, circle].map(order => ({ order, enabled: true, reason: null }));
  assert.deepEqual(first.aircraft, ["luna", "sol"].map(id => ({
    id, typeId: "test.glider", traceId: "t05a-circuit.instance." + id, visited: 0,
    position: null, next: "nube", score: 0, actions: id === "luna" ? available : []
  })));
  assert.throws(() => engine.project(room, "other"), /Unknown participant/);
  const waiting = engine.project(room, "sol");
  assert.deepEqual(waiting.aircraft[0].actions, []);
  assert.deepEqual(waiting.aircraft[1].actions,
    [advance, circle].map(order => ({ order, enabled: false, reason: "waiting-for-turn" })));
  assert.throws(() => engine.act(room, "sol", waiting.aircraft[1].actions[0].order), /Out of turn/);

  const submitted = first.aircraft[0].actions[0].order;
  engine.act(room, "luna", submitted);
  submitted.target = "arco";
  first.route.reverse();
  first.capabilities.actions.pop();
  const second = engine.project(room, "sol");
  assert.deepEqual(second.history, [{ actor: "luna", order: advance }]);
  assert.deepEqual(second.aircraft[1].actions, available);
  second.history.length = 0;
  engine.act(room, "sol", advance);
  const together = engine.project(room, "luna");
  assert.equal(together.history.length, 2);
  assert.deepEqual(together.capabilities.actions, ["advance", "circle"]);
  assert.deepEqual(together.aircraft.map(unit => [unit.id, unit.position, unit.next]),
    [["luna", "nube", "arco"], ["sol", "nube", "arco"]]);
  assert.deepEqual(engine.create(), { mode: "local", state: {
    phase: "play", round: 1, active: "luna", progress: { luna: 0, sol: 0 }, result: null
  }, history: [] });
});

test("T05B all 16 paths match uninterrupted play after a T03 round trip at every turn", () => {
  const fresh = loadCircuit(fixture);
  const actors = ["luna", "sol", "luna", "sol"];
  const outcomes = { luna: 0, sol: 0, draw: 0 };
  for (let mask = 0; mask < 16; mask++) {
    const original = createRoom();
    let restored = deserialize(serialize(original));
    for (const [turn, actor] of actors.entries()) {
      restored = fresh.format.recover(restored, original.id);
      assert.deepEqual(restored, original);
      const view = fresh.engine.project(restored, actor);
      assert.equal(view.active, actor);
      assert.equal(view.round, turn < 2 ? 1 : 2);
      assert.equal(view.result, null);
      if (turn === 3) assert.deepEqual(fresh.engine.project(restored, "luna").aircraft[0].actions, []);
      const action = mask & (1 << turn) ? "advance" : "circle";
      const choices = view.aircraft.find(unit => unit.id === actor).actions;
      const { order } = choices.find(choice => choice.enabled && choice.order.action === action);
      fresh.engine.act(restored, actor, order);
      engine.act(original, actor, order);
      restored = deserialize(serialize(restored));
    }
    fresh.format.recover(restored, original.id);
    assert.deepEqual(restored, original);
    outcomes[restored.state.result.winner ?? "draw"]++;
    for (const viewer of ["luna", "sol"]) {
      const final = fresh.engine.project(restored, viewer);
      assert.deepEqual(final, engine.project(original, viewer));
      assert.equal(final.phase, "finished");
      assert.equal(final.history.length, 4);
      assert.ok(final.aircraft.every(unit => !unit.actions.length));
      assert.throws(() => fresh.engine.act(restored, viewer, circle), /Circuit finished/);
    }
  }
  assert.deepEqual(outcomes, { luna: 5, sol: 5, draw: 6 });
});

test("T05B recovery rejects revision drift, invalid history and inconsistent intermediate or final state", () => {
  const room = createRoom();
  engine.act(room, "luna", advance);
  engine.act(room, "sol", circle);
  const changed = read();
  changed.objectives.route.reverse();
  const other = createRoomFormat(changed, createSimulation(changed).restore);
  assert.deepEqual(other.metadata.scenario, room.scenario);
  assert.throws(() => other.recover(room, room.id), /Incompatible definition/);
  for (const [change, error] of [
    [r => { delete r.definition; delete r.saveVersion; delete r.historyVersion; }, /versioned room/],
    [r => r.historyVersion++, /Incompatible historyVersion/],
    [r => r.mode = "other", /Unsupported mode/],
    [r => r.history[1].actor = "luna", /Out of turn/],
    [r => r.history[0].order.target = "arco", /Invalid action/],
    [r => r.history[1].order.target = "nube", /Invalid action/],
    [r => r.history.pop(), /Inconsistent circuit state/],
    [r => r.state.active = "sol", /Inconsistent circuit state/],
    [r => r.state.progress.sol++, /Inconsistent circuit state/]
  ]) {
    const invalid = structuredClone(room);
    change(invalid);
    const before = structuredClone(invalid);
    assert.throws(() => format.recover(invalid, room.id), error);
    assert.deepEqual(invalid, before);
  }
  engine.act(room, "luna", circle);
  engine.act(room, "sol", circle);
  room.state.result.winner = "sol";
  assert.throws(() => format.recover(room, room.id), /Inconsistent circuit state/);
  room.history.push({ actor: "luna", order: circle });
  assert.throws(() => format.recover(room, room.id), /Invalid circuit history/);
});
