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

test("H02 labels only resolved choices by instance without changing a pre-label save after restart", t => {
  const root = fixture(t);
  const { create } = load(root);
  const first = { round: 1, raf: { unitId: "one", sectorId: "a" },
    lw: { unitId: "three", sectorId: "a" }, winner: "raf" };
  const saved = {
    ...create(),
    state: { phase: "play", round: 2, active: "raf", scores: { raf: 3, lw: 0 }, winner: null,
      resolved: [first], pending: { unitId: "two", sectorId: "b" } },
    history: [
      { actor: "lw", order: order("three", "a") },
      { actor: "raf", order: order("one", "a") },
      { actor: "lw", order: order("two", "b") }
    ]
  };
  const { format, engine } = load(root);
  const room = format.recover(deserialize(serialize(saved)), saved.id);
  const before = serialize(room);
  const expected = { round: 1, winner: "raf", raf: { ...first.raf, designation: "Group one" },
    lw: { ...first.lw, designation: "Group three" } };
  for (const seat of ["raf", "lw"]) {
    const view = engine.project(room, seat);
    assert.deepEqual(view.history, [expected]);
    if (seat === "raf") assert.doesNotMatch(JSON.stringify(view), /Group two|"two"|lw-home/);
    view.history[0].lw.designation = "changed";
    view.history[0].raf.sectorId = "changed";
    assert.deepEqual(serialize(room), before);
    assert.deepEqual(room, saved);
  }
  engine.act(room, "raf", order("one", "a"));
  const fresh = load(root);
  const final = fresh.format.recover(deserialize(serialize(room)), room.id);
  for (const seat of ["raf", "lw"]) {
    assert.deepEqual(fresh.engine.project(final, seat).history, [expected, {
      round: 2, winner: "lw", raf: { unitId: "one", sectorId: "a", designation: "Group one" },
      lw: { unitId: "two", sectorId: "b", designation: "Group two" }
    }]);
  }
  assert.deepEqual(final, room);
  assert.doesNotMatch(JSON.stringify(final), /designation/);
});

test("H02 plays all two-round sector combinations through a fresh format after each order", t => {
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
        history.push({ round, winner, raf: { unitId: "one", sectorId: sector(turn), designation: "Group one" },
          lw: { unitId: "two", sectorId: sector(turn - 1), designation: "Group two" } });
      }
    }
  }
  assert.deepEqual(outcomes, { raf: 4, lw: 4, draw: 8 });
});

test("H02 rejects incompatible scenarios, groups, map entries and scoring before play", t => {
  const { scenario } = load(fixture(t));
  for (const [edit, error] of [
    [s => s.manifest.id = "t05a-circuit", /scenario/],
    [s => s.manifest.ruleset = "aeronaval.midway", /ruleset/],
    [s => s.manifest.rulesVersion++, /ruleset/],
    [s => s.manifest.modes.push("demo"), /local mode/],
    [s => s.deployment.surface = [], /aircraft-only/],
    [s => s.deployment.aircraft[0].demoCount = 1, /group field/],
    [s => s.deployment.aircraft.shift(), /Missing group/],
    [s => s.deployment.aircraft[0].base = "lw-home", /group base/],
    [s => s.deployment.aircraft[0].base = "missing", /group base/],
    [s => s.deployment.aircraft[0].side = "other", /group base/],
    [s => s.deployment.aircraft[0].typeId = "other", /group reference/],
    [s => s.deployment.aircraft.push(s.deployment.aircraft[1]), /group reference/],
    [s => s.elements.clear(), /group reference/],
    [s => s.elements.set("unused", "test.tile"), /Unbound group/],
    [s => s.counters.delete("two"), /counter reference/],
    [s => s.counters.get("two").designation = "Other", /counter reference/],
    [s => s.counters.get("two").origin = "raf-home", /counter reference/],
    [s => s.units["test.tile"].kind = "air", /aircraft type/],
    [s => s.units["test.tile"].capabilities = ["advance", "circle"], /capability/],
    [s => s.units["test.tile"].capabilities = { commit: false }, /capability/],
    [s => s.units["test.tile"].capabilities = "commit", /capability/],
    [s => s.units["test.tile"].capabilities = ["commit", false], /capability/],
    [s => s.artwork["test.tile"].paths[0].d += '" onload="run()', /path data/],
    [s => s.artwork["test.tile"].paths[0].rule = "unexpected", /fill rule/],
    [s => s.map.bases[1].id = "raf-home", /Duplicate location/],
    [s => s.map.bases[1].side = "other", /base side/],
    [s => s.map.sectors.pop(), /distinct/],
    [s => s.map.sectors[1].id = "a", /Duplicate location/],
    [s => s.map.sectors[0].lat = -91, /coordinates/],
    [s => s.map.bases[1].lon = 181, /coordinates/],
    [s => s.map.bases[1].lat = "1", /coordinates/],
    [s => s.objectives.rounds = 0, /round count/],
    [s => s.objectives.rounds = 1.5, /round count/],
    [s => s.objectives.rounds = Number.MAX_SAFE_INTEGER, /round count/],
    [s => s.balance.pointsPerRound = -1, /scoring/],
    [s => s.balance.pointsPerRound = 1.5, /scoring/],
    [s => s.balance.pointsPerRound = Number.MAX_SAFE_INTEGER, /scoring/]
  ]) {
    const broken = structuredClone(scenario);
    edit(broken);
    assert.throws(() => createSimulation(broken), error);
  }
});

test("H02 uses the configured round limit and points regardless of group order or unrelated capabilities", t => {
  const { scenario } = load(fixture(t));
  scenario.deployment.aircraft.reverse();
  scenario.objectives.rounds = 1;
  scenario.balance.pointsPerRound = 7;
  scenario.units["test.tile"].capabilities = { commit: true, advance: true };
  const { engine } = createSimulation(scenario);
  const room = engine.create();
  assert.equal(room.state.active, "lw");
  assert.ok(engine.project(room, "lw").actions.every(action => action.action === "commit"));
  engine.act(room, "lw", order("three", "b"));
  engine.act(room, "raf", order("one", "a"));
  assert.equal(room.state.winner, "lw");
  assert.deepEqual(room.state.scores, { raf: 0, lw: 7 });
});

test("H02 validates references through the common loader and honors a per-group profile", t => {
  const root = fixture(t);
  const dir = path.join(root, "scenarios", id);
  const file = path.join(dir, "deployment.json");
  const { scenario, format } = load(root);
  for (const [edit, error] of [
    [d => d.aircraft[0].id = "two", /Duplicate content ID/],
    [d => d.aircraft[0].typeId = "test.missing", /Unknown unit ID/],
    [d => delete d.aircraft[0].historical, /counter reference/],
    [d => d.aircraft[0].historical.affiliation = "other", /Unknown counter affiliation/],
    [d => d.aircraft[0].historical.profileId = "other", /Unknown visual profile/],
    [d => d.aircraft[0].historical.designation = "", /Invalid historical designation/],
    [d => d.unitOverrides = { "test.tile": { speed: 42 } }, /Invalid unit override/]
  ]) {
    const broken = structuredClone(scenario.deployment);
    edit(broken);
    fs.writeFileSync(file, JSON.stringify(broken));
    assert.throws(() => load(root), error);
  }
  const changed = structuredClone(scenario.deployment);
  changed.aircraft[2].historical.profileId = "light";
  fs.writeFileSync(file, JSON.stringify(changed));
  const variant = load(root);
  assert.notDeepEqual(variant.format.metadata.definition, format.metadata.definition);
  const [first, second] = variant.engine.project(variant.create(), "lw").units;
  assert.equal(first.ink, "#eeeeee");
  assert.equal(second.ink, "#111111");
  assert.notEqual(first.silhouette, second.silhouette);
});

test("H02 rejects nonlocal artwork and active SVG content even beside a valid path", t => {
  const root = fixture(t);
  const file = path.join(root, "units/air/silhouettes/tile.svg");
  for (const source of [
    svg.replace("<svg ", '<svg onload="run()" '),
    svg.replace("<path ", '<path onclick="run()" '),
    svg.replace("#ffffff", "url(#other)"),
    svg.replace("<path ", '<path style="display:block" '),
    svg.replace("</svg>", '<image href="https://example.test/other.svg"/></svg>'),
    svg.replace("</svg>", '<use href="#external"/></svg>'),
    svg.replace("</svg>", "<script>run()</script></svg>"),
    svg.replace("</svg>", '<animate attributeName="d"/></svg>'),
    svg.replace("<title>", "<title><script>run()</script>"),
    '<!DOCTYPE svg>' + svg,
    svg + svg,
    svg.replace("M1", "M&#49;"),
    svg.replace("0 0 10 10", "0 0 10 0"),
    svg.replace("M1 1L9 5L1 9Z", "invalid"),
    svg.replace("M1 1L9 5L1 9Z", "M1 1 L2 Z"),
    svg.replace("M1 1L9 5L1 9Z", "M1 1 L1e999 2Z"),
    svg.replace("M1 1L9 5L1 9Z", "M1 1Z4"),
    svg.replace(/<path.*?\/>/, "")
  ]) {
    fs.writeFileSync(file, source);
    assert.throws(() => load(root), assert.AssertionError);
  }
  for (const silhouette of ["units/naval/tile.svg", "units/air/../tile.svg", "units/air/tile.json",
    "https://example.test/tile.svg", "data:image/svg+xml,test"]) {
    assert.throws(() => content.loadArtwork([{ id: "test.tile", silhouette }], () => assert.fail("Unexpected read")),
      /Invalid air silhouette reference/);
  }
});

test("H02 uses only static geometry, preserves curves and supports multiple paths", t => {
  const root = fixture(t);
  const file = path.join(root, "units/air/silhouettes/tile.svg");
  fs.writeFileSync(file, svg.replace("</svg>",
    '<path fill-rule="evenodd" d="M-1,2 Q2 -1 4 2 C2-1 2 0 3 2 Z"/></svg>'));
  const { engine, create } = load(root);
  const view = engine.project(create(), "raf");
  const image = Buffer.from(view.units[0].silhouette.split(",")[1], "base64").toString();
  assert.ok(image.includes('<path fill-rule="evenodd" d="M-1,2 Q2 -1 4 2 C2-1 2 0 3 2 Z"/>'));
  assert.doesNotMatch(image, /title|#ffffff/);
});

test("H02 malformed orders, wrong seats, unknown targets and repeated turns leave both records intact", t => {
  const { engine, create } = load(fixture(t));
  const room = create();
  for (const [actor, own, other] of [["lw", "two", "one"], ["raf", "one", "two"]]) {
    const before = structuredClone(room);
    const valid = order(own, "b");
    for (const wrong of ["other", actor === "lw" ? "raf" : "lw", null]) {
      assert.throws(() => engine.act(room, wrong, valid), { message: "Out of turn" });
    }
    for (const bad of [null, [], 1, { action: "commit" }, { ...valid, action: "advance" },
      { ...valid, actor }, { ...valid, round: 1 }, order(other, "a"), order("unknown", "a"),
      order(own, "missing"), order(own, ["a"]), order(own, null), order(own, "raf-home")]) {
      assert.throws(() => engine.act(room, actor, bad), { message: "Invalid order" });
      assert.deepEqual(room, before);
    }
    engine.act(room, actor, valid);
    const after = structuredClone(room);
    assert.throws(() => engine.act(room, actor, valid), { message: "Out of turn" });
    assert.deepEqual(room, after);
  }
});

test("H02 recovery rejects divergent metadata, orders, pending choices, results and extra fields without repair", t => {
  const root = fixture(t);
  const { engine, create, format } = load(root);
  const room = create();
  function reject(changes) {
    for (const edit of changes) {
      const bad = structuredClone(room);
      edit(bad);
      const before = structuredClone(bad);
      assert.throws(() => format.recover(bad, room.id));
      assert.deepEqual(bad, before);
    }
  }
  engine.act(room, "lw", order("three", "a"));
  reject([
    r => { delete r.definition; delete r.saveVersion; delete r.historyVersion; },
    r => delete r.definition, r => r.historyVersion++, r => r.saveVersion++, r => r.scenario.version++,
    r => r.mode = "demo", r => delete r.mode, r => r.history = {}, r => r.history[0] = null,
    r => r.history[0].actor = "raf", r => r.history[0].order.unitId = "one",
    r => r.history[0].order.unitId = "two", r => r.history[0].order.sectorId = "b",
    r => r.history[0].extra = true, r => r.history[0].order.extra = true,
    r => r.state.active = "lw", r => r.state.pending = null, r => r.state.pending.sectorId = "b",
    r => r.state.scores.raf++, r => r.state.round++, r => r.state.extra = true
  ]);
  engine.act(room, "raf", order("one", "a"));
  engine.act(room, "lw", order("two", "b"));
  engine.act(room, "raf", order("one", "a"));
  reject([
    r => r.history.pop(), r => r.history.push(r.history[0]), r => r.history.reverse(),
    r => r.history[0].order.unitId = "two", r => r.history[1].order.sectorId = "b",
    r => r.state.resolved[0].winner = "lw", r => r.state.resolved[1].lw.unitId = "three",
    r => r.state.resolved.pop(), r => r.state.phase = "play", r => r.state.active = "raf",
    r => r.state.winner = "raf", r => r.state.scores.lw++, r => r.state.pending = {}
  ]);
  const before = structuredClone(room);
  fs.writeFileSync(path.join(root, "units/air/silhouettes/tile.svg"), svg.replace("L9", "L8"));
  assert.throws(() => load(root).format.recover(room, room.id), /Incompatible definition/);
  assert.deepEqual(room, before);
});
