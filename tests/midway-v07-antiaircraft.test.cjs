"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations, replayPayload, writeRoom } = require("../scripts/measure-midway-rooms.cjs");
const { library, temporary } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const e01 = createCatalog({ library }).main.current;
const ops = serverOperations();
const capture = ops.capture(() => preview);
const restore = createRecovery(preview.scenario, M);
const visible = ops.visible(() => preview, projectCounters, projectClassifications, createHmac);
const replay = room => replayPayload(ops, { context: () => preview }, room);
const a = "enterprise-sbd-1", b = "enterprise-sbd-2";
const p = (x, y = 140) => ({ x, y });
const aa = s => s.audit.filter(entry => entry.waveAA);
const strikes = s => s.audit.filter(entry => entry.kind === "strike");
const rolls = s => s.audit.filter(entry => entry.kind === "roll");
const snapshot = ({ rng, ...state }) => state;
const sum = units => units.reduce((n, unit) => n + unit.count, 0);

// Keep the roster and decks, with no opening sorties or automatic orders.
function game(engine = M, seed = 1) {
  const s = engine.create();
  s.phase = "play";
  s.randomState = seed;
  for (const g of Object.values(s.flights)) g.order = null;
  s.bases.enterprise.pos = p(200);
  s.bases.hornet.pos = p(205);
  s.bases.akagi.pos = p(170);
  s.bases.kaga.pos = p(150);
  s.bases.tone.pos = p(177);
  s.bases.chikuma.pos = p(178);
  return s;
}

function attack(s, id, target = "akagi", wave = 1, parts = [s.flights[id].count]) {
  const g = s.flights[id];
  Object.assign(g, { state: "air", armed: true, package: wave, sorties: 1, order: { kind: "attack", target } });
  if (wave != null) s.nextWave[g.side] = Math.max(s.nextWave[g.side], wave + 1);
  g.elements = parts.map((count, i) => ({
    id: id + "-1-" + i, group: id, count, pos: { ...s.bases[target].pos }, fuel: 300,
    status: "air", returning: false, route: [], level: 0, levelTarget: 0, levelChangeAt: null, ...g.order
  }));
  g.count = sum(g.elements);
  return g;
}

function room(state) {
  const r = { id: "c".repeat(24), state, history: [], hostSide: "us", mode: "pvp",
    seats: { us: {}, jp: {} }, secret: "local", ready: {} };
  capture(r);
  return r;
}

function reload(r) {
  const copy = v8.deserialize(v8.serialize({ ...r, state: snapshot(r.state) }));
  restore(copy);
  return copy;
}

// Drive real ticks from the same checkpoint. Keep the original iteration
// order in the uninterrupted control and invert the other copy.
function repeat(s, ticks = 1) {
  const control = room(s);
  let resumed = reload(control);
  const inverse = reload(control).state;
  const reverse = obj => Object.fromEntries(Object.entries(obj).reverse());
  inverse.flights = reverse(inverse.flights);
  inverse.bases = reverse(inverse.bases);
  for (const g of Object.values(inverse.flights)) {
    if (g.order?.kind === "attack") g.elements.reverse();
  }
  for (let i = 0; i < ticks; i++) {
    for (const state of [s, inverse, resumed.state]) M.tick(state);
    assert.deepEqual(snapshot(inverse), snapshot(s));
    assert.deepEqual(snapshot(resumed.state), snapshot(s));
    assert.deepEqual(capture(resumed), capture(control));
    resumed = reload(resumed);
    assert.deepEqual(snapshot(resumed.state), snapshot(s));
  }
  return control;
}

test("seed 1 shares one target roll, charges each member once and uses survivors for hits", () => {
  const s = game();
  const pair = [attack(s, a), attack(s, b)];
  const r = repeat(s, 2);
  assert.deepEqual(pair.map(g => g.count), [12, 9]);
  assert.equal(aa(s).length, 1);
  assert.equal(aa(s)[0].expected, 26 * .12 + .2 + 2 * .32);
  assert.deepEqual(strikes(s).map(e => [e.unit, e.aa]), [[a, 1], [b, 4]]);
  assert.deepEqual(rolls(s).slice(1).map(e => e.expected), pair.map(g => g.count * M.TYPES.sbd.strike));
  assert.deepEqual(s.reports.filter(e => e.key === "evStrike").map(e => e.args.at(-1)), [1, 4]);
  assert.equal(s.bases.akagi.hp, 10);
  assert.equal(s.randomState, 2967354760);
  assert.equal(preview.restore, undefined);
  for (const side of ["us", "jp"]) {
    assert.doesNotMatch(JSON.stringify(visible(r, side)), /waveAA|randomState|audit|allocation/);
  }
  const browser = fs.readFileSync(require.resolve("../engine/modules/aeronaval/midway-engine.js"), "utf8")
    .replaceAll("\r\n", "\n").replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
  assert.doesNotMatch(browser + preview.clientScript, /resolveStrikes|waveAA|rollStrike|airstrike\(|escortFire|cruiserDefense/);
});

test("split elements draw without replacement, including an exhausted element and zero shares", () => {
  const s = game();
  const g = attack(s, a, "akagi", 1, [1, 2, 10]), h = attack(s, b);
  s.rng = () => 0;
  M.tick(s);
  const [fire] = aa(s);
  assert.equal(fire.result, 4);
  assert.deepEqual(fire.waveAA.members.map(m => m.lost), [1, 2, 1, 0]);
  assert.deepEqual(g.elements.map(e => e.count), [0, 0, 9]);
  assert.deepEqual(g.elements.map(e => e.status), ["lost", "lost", "air"]);
  assert.deepEqual([g.count, h.count], [9, 13]);
  assert.equal(aa(s).length, 1);
  assert.equal(g.spent, true);
  assert.equal(s.replayLosses.length, 0);
  reload(room(s));
});

test("a whole group lost to AA is counted and reported once and cannot damage the target", () => {
  const s = game();
  const g = attack(s, a, "akagi", null, [1]);
  repeat(s, 2);
  assert.equal(g.state, "lost");
  assert.equal(g.count, 0);
  assert.equal(g.elements[0].status, "lost");
  assert.equal(aa(s).length, 1);
  assert.equal(aa(s)[0].waveAA.members[0].lost, 1);
  assert.equal(s.bases.akagi.hp, 100);
  assert.equal(s.replayLosses.filter(e => e.key === "evFlightDestroyed").length, 1);
  assert.equal(s.intel.jp[g.elements[0].id].eliminated, true);
});

test("a zero roll is cached for all elements", () => {
  const s = game();
  s.bases.tone.pos = p(190);
  s.bases.chikuma.pos = p(192);
  const g = attack(s, a, "akagi", null, [1, 1]);
  s.rng = () => .5;
  M.tick(s);
  assert.equal(aa(s).length, 1);
  assert.equal(aa(s)[0].result, 0);
  assert.deepEqual(strikes(s).map(e => e.aa), [0, 0]);
  assert.equal(g.count, 2);
});

test("separate groups, packages, sides and targets do not share rolls", () => {
  const s = game();
  attack(s, a, "akagi", null, [2, 3]);
  attack(s, b, "akagi", null, [5]);
  attack(s, "hornet-sbd-1", "akagi", 1, [5]);
  attack(s, "hornet-sbd-2", "kaga", 1, [5]);
  attack(s, "yorktown-sbd-1", "akagi", 2, [5]);
  attack(s, "akagi-val-1", "midway", 1, [5]);
  repeat(s);
  assert.deepEqual(aa(s).map(({ waveAA: w }) => [w.side, w.package, w.target, w.members.map(m => m.unit)]), [
    ["jp", 1, "midway", ["akagi-val-1"]],
    ["us", null, "akagi", [a, a]], ["us", null, "akagi", [b]],
    ["us", 1, "akagi", ["hornet-sbd-1"]], ["us", 1, "kaga", ["hornet-sbd-2"]],
    ["us", 2, "akagi", ["yorktown-sbd-1"]]
  ]);
  assert.equal(aa(s)[0].expected, 5 * .09 + .2);
});

test("independent releases keep their AA after the first drop destroys Midway", () => {
  const ids = ["akagi-val-1", "akagi-val-2", "kaga-val-1"];
  for (const lethal of [false, true]) {
    const s = game(M, 7);
    if (lethal) s.bases.midway.installations = 5;
    const groups = ids.map(id => attack(s, id, "midway", null));
    repeat(s, 2);
    assert.deepEqual(aa(s).map(r => r.waveAA.members.map(m => m.unit)), ids.map(id => [id]));
    assert.deepEqual(groups.map(g => g.count), [8, 8, 8]);
    assert.deepEqual(rolls(s).map(r => r.result), lethal ? [1, 2, 1, 1] : [1, 2, 1, 2, 1, 2]);
    assert.deepEqual(strikes(s).map(r => r.unit), lethal ? [ids[0]] : ids);
    assert.equal(s.bases.midway.installations, lethal ? 0 : 150);
    assert.equal(s.replayLosses.filter(r => r.key === "evBaseDestroyed").length, lethal ? 1 : 0);
    assert.equal(s.reports.filter(r => r.key === "evStrikeHolding").length, lethal ? 2 : 0);
    assert.equal(s.randomState, lethal ? 2967354766 : 1703683426);
  }
});

test("nonconsecutive members share the first allocation and drop in flight order", () => {
  const s = game(M, 7);
  const ids = ["akagi-val-1", "akagi-val-2", "kaga-val-1"];
  const groups = ids.map((id, i) => attack(s, id, "midway", i === 1 ? 2 : 1));
  repeat(s, 2);
  assert.deepEqual(aa(s).map(r => r.waveAA.members.map(m => m.unit)), [[ids[0], ids[2]], [ids[1]]]);
  assert.deepEqual(strikes(s).map(r => r.unit), ids);
  assert.deepEqual(strikes(s).map(r => r.aa), [0, 1, 2]);
  assert.deepEqual(groups.map(g => g.count), [9, 8, 7]);
  assert.deepEqual(rolls(s).map(r => r.result), [2, 2, 1, 2, 1]);
  assert.equal(s.randomState, 2335519096);
});

test("a member entering 1.6 NM during movement is eligible only on the next tick", () => {
  const s = game();
  attack(s, a);
  const late = attack(s, b).elements[0];
  late.pos = p(171.61);
  repeat(s, 3);
  assert.deepEqual(aa(s).map(r => [r.time, r.waveAA.package, r.waveAA.members.map(m => m.unit)]),
    [[.25, 1, [a]], [.5, 1, [b]]]);
  assert.deepEqual(strikes(s).map(e => e.unit), [a, b]);
  assert.ok(late.returning);
});

test("a split group can release on successive ticks without rearming its returning element", () => {
  const s = game();
  const g = attack(s, a, "akagi", null, [6, 7]);
  const [first, late] = g.elements;
  late.pos = p(171.61);
  repeat(s);
  assert.ok(first.returning && !late.returning && !g.spent);
  assert.deepEqual(M.order(s, "us", [a], { kind: "attack", target: "akagi" }), [a]);
  assert.ok(first.returning);
  repeat(s);
  assert.ok(g.spent);
  assert.deepEqual(aa(s).map(r => r.waveAA.members.map(m => m.element)), [[first.id], [late.id]]);
  assert.equal(sum(g.elements), g.count);
});

test("only airborne, armed members ready to release against this target can draw target fire", () => {
  for (const edit of [
    g => { g.armed = false; }, g => { g.spent = true; },
    (g, e) => { e.returning = true; }, (g, e) => { e.engagement = { velocity: p(0, 0) }; },
    (g, e) => { e.kind = "escort"; e.escortPackage = 1; },
    (g, e) => { e.route = [p(174)]; }, (g, e) => { e.fuel = 1; },
    (g, e) => { e.target = "kaga"; }, (g, e) => { e.heading = 0; g.flightLevel = 1; }
  ]) {
    const s = game();
    attack(s, a);
    const h = attack(s, b);
    edit(h, h.elements[0]);
    M.tick(s);
    assert.deepEqual(aa(s).flatMap(r => r.waveAA.members.map(m => m.unit)), [a], String(edit));
  }
  const s = game();
  const torpedo = attack(s, "enterprise-tbd-1");
  Object.assign(torpedo.elements[0], { level: 2, levelTarget: 2 });
  const kate = attack(s, "akagi-kate-1", "midway");
  kate.payload = "torpedo";
  M.tick(s);
  assert.equal(aa(s).length, 0);
});

test("4/3 retains its two per-element rolls, subsequent hits and random stream from Core #199", () => {
  const old = e01.engine;
  assert.equal(e01.format.metadata.scenario.rulesVersion, 3);
  assert.equal(e01.format.metadata.scenario.version, 4);
  const s = game(old);
  const groups = [attack(s, a), attack(s, b)];
  old.tick(s);
  assert.deepEqual(s.audit.map(e => e.kind), ["strike", "roll", "roll", "strike", "roll", "roll"]);
  assert.deepEqual(rolls(s).map(e => [e.expected, e.result]), [[2.28, 3], [9 * .23, 2], [2.28, 3], [9 * .23, 2]]);
  assert.deepEqual(groups.map(g => g.count), [9, 9]);
  assert.equal(aa(s).length, 0);
  assert.equal(s.bases.akagi.hp, 40);
  assert.equal(s.randomState, 1767624617);
});

test("the 4 NM pass fires per element before target fire, with a separate 8 NM support check", () => {
  for (const distance of [4, 4.01]) {
    const s = game();
    s.bases.tone.pos = p(170 + distance);
    const pair = [attack(s, a), attack(s, b)];
    repeat(s);
    const [fire] = aa(s);
    const passes = rolls(s).filter(r => r.expected === 13 * .06 + .2);
    assert.equal(passes.length, distance === 4 ? 2 : 0);
    assert.equal(fire.waveAA.cruisers, 2);
    const remaining = 26 - passes.reduce((n, r) => n + r.result, 0);
    assert.equal(sum(fire.waveAA.members), remaining);
    assert.equal(fire.expected, remaining * .12 + .2 + .64);
    assert.equal(sum(pair), remaining - fire.result);
    assert.ok(pair.every(g => Boolean(g.elements[0].cruiserFire?.has("tone")) === (distance === 4)));
  }
});

test("cruiser passes survive recovery during approach, even when attacking the firing cruiser", () => {
  const s = game();
  s.bases.chikuma.pos = p(184);
  const g = attack(s, a, "tone");
  g.elements[0].pos = p(173);
  const r = repeat(s, 7);
  const [fire] = aa(s);
  assert.equal(aa(s).length, 1);
  assert.equal(fire.waveAA.cruisers, 1);
  assert.equal(rolls(s).filter(e => e.expected === 13 * .06 + .2).length, 1);
  assert.equal(fire.waveAA.members[0].count, 13 - rolls(s)[0].result);
  assert.deepEqual([...g.elements[0].cruiserFire], ["tone"]);
  assert.equal(r.history.at(-1).flights.find(f => f.id === a).count, g.count);
});

test("a sunk cruiser cannot support a ship, and a cruiser sunk this tick still covers the initial wave", () => {
  const s = game();
  s.bases.chikuma.hp = 0;
  Object.assign(s.flights["chikuma-e13a-1"], { state: "lost", count: 0 });
  s.bases.tone.hp = 1;
  attack(s, a, "tone", null);
  attack(s, b, "akagi", null);
  repeat(s);
  assert.equal(s.bases.tone.hp, 0);
  assert.deepEqual(aa(s).map(r => [r.waveAA.target, r.waveAA.cruisers]), [["tone", 0], ["akagi", 1]]);
  // Tone fires its separate pass, then contributes support even though
  // its lethal hit was drawn before the AA roll against the second flight.
  assert.deepEqual(rolls(s).map(r => [r.waveAA?.target, r.result]), [
    [undefined, 1], ["tone", 1], [undefined, 2], ["akagi", 2], [undefined, 3]
  ]);
  assert.equal(aa(s)[1].expected, 13 * .12 + .2 + .32);
  assert.deepEqual(strikes(s).map(r => [r.unit, r.aa]), [[a, 1], [b, 2]]);
  assert.equal(s.bases.akagi.hp, 55);
  assert.equal(s.randomState, 2335519090);
});

test("a sinking cancels later independent drops without losing their allocated AA", () => {
  const s = game(M, 7);
  s.bases.akagi.hp = 1;
  const groups = [attack(s, a, "akagi", null), attack(s, b, "akagi", null)];
  repeat(s, 2);
  assert.deepEqual(rolls(s).map(r => [r.waveAA?.target, r.result]), [
    ["akagi", 2], [undefined, 3], ["akagi", 3]
  ]);
  assert.deepEqual(groups.map(g => g.count), [11, 10]);
  assert.deepEqual(strikes(s).map(r => r.unit), [a]);
  assert.equal(groups[1].order.kind, "orbit");
  assert.equal(s.replayLosses.filter(r => r.key === "evShipSunk").length, 1);
  assert.equal(s.randomState, 2967354766);
});

test("a first hit sinking the target leaves all allocated losses intact, with one sinking and one hold", () => {
  const s = game();
  s.bases.akagi.hp = 1;
  const pair = [attack(s, a), attack(s, b)];
  repeat(s);
  assert.deepEqual(pair.map(g => g.count), [12, 9]);
  assert.equal(strikes(s).length, 1);
  assert.equal(aa(s)[0].result, 5);
  assert.equal(s.replayLosses.filter(e => e.key === "evShipSunk").length, 1);
  assert.equal(pair[1].order.kind, "orbit");
  assert.equal(s.reports.filter(e => e.key === "evStrikeHolding").length, 1);
});

test("ordinary multi-selection binds bombers to one package and keeps the fighter outside the pool", () => {
  const slow = "enterprise-tbd-1";
  for (const ids of [[a, slow, "enterprise-wildcat-1"], ["enterprise-wildcat-1", slow, a]]) {
    const s = game();
    s.bases.enterprise.pos = p(171);
    M.tick(s);
    const assigned = M.order(s, "us", ids, { kind: "attack", target: "akagi" });
    assert.deepEqual(assigned.slice().sort(), ids.slice().sort());
    const escort = s.flights["enterprise-wildcat-1"];
    assert.equal(escort.order.escortPackage, s.flights[a].package);
    assert.equal(escort.package, null);
    while (s.time < 6) M.tick(s);
    repeat(s, 2);
    assert.deepEqual(aa(s).map(r => r.waveAA.members.map(m => m.unit)), [[a, slow]]);
    assert.equal(escort.count, escort.initial);
  }
});

for (const together of [true, false]) {
  test("M07-12 release with escort reaches Midway " + (together ? "together" : "one tick apart"), () => {
    const s = M.create({ human: "jp" });
    s.randomState = 1642;
    M.start(s);
    const ids = ["akagi-zero-1", "akagi-val-1", "kaga-val-1"];
    if (!together) ids.reverse();
    const { x, y } = s.bases.akagi.pos;
    const route = together ? [p(90, 95), p(120, 115)] : [];
    assert.deepEqual(M.scheduleCoordinated(s, "jp", {
      ids, target: "midway", point: p(x + 12, y), route, fallback: "proceed"
    }), ids);
    while (s.time < (together ? 86.25 : 83.75)) M.tick(s);
    assert.equal(s.audit.find(e => e.kind === "coordination").time, 21);
    assert.ok(ids.every(id => s.flights[id].order.coordinatedWave === "jp-1"));
    assert.equal(aa(s).length, 0);
    repeat(s, 3);
    assert.deepEqual(aa(s).map(r => [r.time, r.waveAA.package, r.waveAA.members.map(m => m.unit)]), together
      ? [[86.5, 1, ["akagi-val-1", "kaga-val-1"]]]
      : [[84, 1, ["kaga-val-1"]], [84.25, 1, ["akagi-val-1"]]]);
    assert.ok(aa(s).every(r => r.waveAA.cruisers === 0 && r.expected === sum(r.waveAA.members) * .09 + .2));
    assert.equal(s.flights["akagi-zero-1"].count, s.flights["akagi-zero-1"].initial);
    assert.equal(strikes(s).length, 2);
    while (s.time < 200) M.tick(s);
    assert.ok(ids.every(id => s.flights[id].state === "ready" && s.flights[id].package == null));
    reload(room(s));
  });
}

test("private binary checkpoints across the last two ticks preserve the final replay and RNG", t => {
  const dir = temporary(t);
  const s = game();
  s.time = M.LIMIT - .5;
  attack(s, a);
  attack(s, b).elements[0].pos = p(171.61);
  const control = room(s);
  let resumed = control;
  for (let i = 0; i <= 2; i++) {
    writeRoom(ops, dir, resumed, {});
    resumed = v8.deserialize(fs.readFileSync(path.join(dir, resumed.id + ".bin")));
    assert.equal(resumed.state.rng, undefined);
    assert.equal(resumed.state.midwayAAResolved, undefined);
    restore(resumed);
    assert.deepEqual(snapshot(resumed.state), snapshot(s));
    if (i < 2) {
      M.tick(s);
      M.tick(resumed.state);
      assert.deepEqual(capture(resumed), capture(control));
    }
  }
  assert.equal(s.phase, "end");
  assert.equal(aa(s).length, 2);
  const payload = replay(resumed);
  assert.deepEqual(payload, replay(control));
  assert.deepEqual(payload.frames.map(f => f.time), [419.5, 419.75, 420]);
  assert.deepEqual(payload.audit.filter(e => e.waveAA), aa(s));
  assert.equal(payload.reports.filter(e => e.key.startsWith("evStrike")).length, 2);
});
