"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { serialize, deserialize } = require("node:v8");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { createRoomFormat } = require("../server/room-format.cjs");
const content = require("../server/adapters/historical-air/content.cjs");
const { createSimulation } = require("../server/adapters/historical-air/simulation.cjs");

const id = "battle-of-britain-1940";
const adapter = { content, createSimulation };
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">' +
  '<title>Test tile</title><path fill="#ffffff" d="M1 1L9 5L1 9Z"/></svg>';
const order = (unitId, sectorId) => ({ action: "commit", unitId, sectorId });

// Synthetic tiles share a type. List RAF first so neither turn order nor the
// number of actions can be inferred from deployment order or type keys.
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "h02-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "scenarios", id);
  const manifest = { schemaVersion: 1, id, version: 1, ruleset: "air.sector", rulesVersion: 1, modes: ["local"] };
  const group = (side, name) => ({ id: name, typeId: "test.tile", side, base: side + "-home",
    historical: { affiliation: side, designation: "Group " + name } });
  const assets = {
    deployment: { aircraft: [group("raf", "one"), group("lw", "two"), group("lw", "three")] },
    map: {
      bases: ["raf", "lw"].map((side, lat) => ({ id: side + "-home", label: "Home " + side, side, lat, lon: 0 })),
      sectors: [{ id: "a", label: "A", lat: 1, lon: -1 }, { id: "b", label: "B", lat: 2, lon: 1 }]
    },
    objectives: { rounds: 2 }, balance: { pointsPerRound: 3 }
  };
  const type = { schemaVersion: 1, id: "test.tile", key: "tile", kind: "aircraft", label: "Test tile",
    silhouette: "units/air/silhouettes/tile.svg", capabilities: ["commit"] };
  const profiles = { schemaVersion: 1, defaults: { raf: "light", lw: "dark" }, profiles: {
    light: { face: "#cccccc", ink: "#111111" }, dark: { face: "#222222", ink: "#eeeeee" }
  } };
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(root, "units/air/silhouettes"), { recursive: true });
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
  for (const [name, data] of Object.entries(assets)) {
    manifest[name] = { id: id + "." + name, file: name + ".json" };
    write(path.join(dir, manifest[name].file), { schemaVersion: 1, id: manifest[name].id, ...data });
  }
  write(path.join(dir, "scenario.json"), manifest);
  write(path.join(root, "units/air/tile.json"), type);
  write(path.join(root, "units/visual-profiles.json"), profiles);
  fs.writeFileSync(path.join(root, type.silhouette), svg);
  return root;
}

function load(root) {
  const { scenario, adapter: selected } = loadScenarioWithAdapter(root, id, identity => {
    assert.deepEqual(identity, { id, ruleset: "air.sector", rulesVersion: 1 });
    return adapter;
  });
  const { engine, modes, restore } = selected.createSimulation(scenario);
  assert.deepEqual(modes, ["local"]);
  const format = createRoomFormat(scenario, restore);
  const create = () => ({ id: "sample", activeAt: 1, ...format.metadata, ...engine.create("local") });
  return { scenario, engine, format, create };
}

test("H02 exposes only the seat's own counters, bases and complete legal orders", t => {
  const { engine, create } = load(fixture(t));
  const game = create();
  const first = engine.project(game, "lw");
  assert.deepEqual(first.actions, ["two", "three"].flatMap(unit => ["a", "b"].map(sector => order(unit, sector))));
  assert.deepEqual(first.units.map(unit => unit.id), ["two", "three"]);
  const { silhouette } = first.units[0];
  assert.match(silhouette, /^data:image\/svg\+xml;base64,/);
  assert.equal(Buffer.from(silhouette.split(",")[1], "base64").toString(),
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" fill="#eeeeee">' +
    '<path fill-rule="nonzero" d="M1 1L9 5L1 9Z"/></svg>');
  const waiting = engine.project(game, "raf");
  assert.deepEqual(waiting, {
    scenarioId: id, phase: "play", round: 1, rounds: 2, active: "lw", scores: { raf: 0, lw: 0 }, winner: null,
    sectors: [{ id: "a", label: "A", lat: 1, lon: -1 }, { id: "b", label: "B", lat: 2, lon: 1 }],
    bases: [{ id: "raf-home", label: "Home raf", side: "raf", lat: 0, lon: 0 }],
    units: [{ id: "one", typeId: "test.tile", side: "raf", base: "raf-home", designation: "Group one",
      label: "Test tile", face: "#cccccc", ink: "#111111", silhouette: waiting.units[0].silhouette }],
    actions: [], history: []
  });
  assert.notEqual(waiting.units[0].silhouette, silhouette);
  assert.throws(() => engine.project(game, "other"), /Unknown seat/);
  assert.throws(() => engine.create("demo"), /Unsupported mode/);
});

test("H02 all pending choices yield identical public views and remain isolated across rooms", t => {
  const { engine, create } = load(fixture(t));
  const untouched = create();
  const initial = engine.project(untouched, "lw");
  const waiting = engine.project(untouched, "raf");
  for (const action of initial.actions) {
    const room = create();
    const submitted = { ...action };
    engine.act(room, "lw", submitted);
    submitted.unitId = "changed";
    assert.deepEqual(room.history, [{ actor: "lw", order: action }]);
    assert.deepEqual(engine.project(room, "lw"), { ...initial, active: "raf", actions: [] });
    assert.deepEqual(engine.project(room, "raf"), {
      ...waiting, active: "raf", actions: [order("one", "a"), order("one", "b")]
    });
    const view = engine.project(room, "raf");
    view.actions[0].unitId = "changed";
    view.units[0].id = "changed";
    view.scores.raf = 100;
    view.bases.pop();
    view.sectors.reverse();
    engine.act(room, "raf", order("one", "a"));
    assert.deepEqual(engine.project(untouched, "raf"), waiting);
    assert.deepEqual(engine.project(untouched, "lw"), initial);
  }
  assert.deepEqual(untouched, create());
});

test("H02 plays every two-round path through a fresh format after each order", t => {
  const root = fixture(t);
  const { engine, create } = load(root);
  const fresh = load(root);
  const outcomes = { raf: 0, lw: 0, draw: 0 };
  for (let mask = 0; mask < 16; mask++) {
    const game = create();
    let saved = deserialize(serialize(game));
    const scores = { raf: 0, lw: 0 };
    const history = [];
    const sector = turn => mask & (1 << turn) ? "a" : "b";
    for (let turn = 0; turn <= 4; turn++) {
      const room = fresh.format.recover(saved, game.id);
      assert.deepEqual(room, game);
      const actor = turn % 2 ? "raf" : "lw";
      const round = Math.min(2, Math.floor(turn / 2) + 1);
      const done = turn === 4;
      for (const seat of ["raf", "lw"]) {
        const view = fresh.engine.project(room, seat);
        assert.deepEqual(view, engine.project(game, seat));
        assert.equal(view.round, round);
        assert.equal(view.phase, done ? "finished" : "play");
        assert.equal(view.active, done ? null : actor);
        assert.deepEqual(view.scores, scores);
        assert.deepEqual(view.history, history);
        view.history.pop();
        assert.equal(view.winner, done ? (scores.raf === scores.lw ? "draw" : scores.raf > scores.lw ? "raf" : "lw") : null);
        if (done || actor !== seat) assert.deepEqual(view.actions, []);
      }
      if (done) {
        outcomes[room.state.winner]++;
        assert.throws(() => fresh.engine.act(room, "lw", order("two", "a")), /Out of turn/);
        assert.deepEqual(room, game);
        break;
      }
      const move = order(actor === "raf" ? "one" : "two", sector(turn));
      engine.act(game, actor, move);
      fresh.engine.act(room, actor, move);
      saved = deserialize(serialize(room));
      if (actor === "raf") {
        const winner = sector(turn - 1) === sector(turn) ? "raf" : "lw";
        scores[winner] += 3;
        history.push({ round, winner, raf: { unitId: "one", sectorId: sector(turn) },
          lw: { unitId: "two", sectorId: sector(turn - 1) } });
      }
    }
  }
  assert.deepEqual(outcomes, { raf: 4, lw: 4, draw: 8 });
});
