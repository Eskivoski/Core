"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const restore = createRecovery(preview.scenario, M);
const ops = serverOperations();
const capture = ops.capture(() => preview);
const visible = ops.visible(() => preview, projectCounters, projectClassifications, createHmac);
const snapshot = ({ rng, ...state }) => state;
const secret = "local";
const view = (state, side = "us") => visible({ state, secret, mode: "pvp" }, side);
function setup(seed = 7) {
  const s = M.create();
  M.start(s);
  s.randomState = seed;
  s.bases.akagi.pos = { ...s.bases.midway.pos };
  return s;
}
function advance(s, time) {
  while (s.time < time) M.tick(s);
  assert.equal(s.time, time);
  return s.intel.us.akagi;
}
function checkpoint(s) {
  const room = { state: structuredClone(snapshot(s)), history: [], hostSide: "us", mode: "pvp",
    seats: { us: {}, jp: {} }, secret };
  capture(room);
  return room;
}

for (const [seed, wrong] of [[7, true], [1, false]]) {
  test("visual thresholds, filtered reports and checkpoint continuity for seed " + seed, () => {
    const s = setup(seed);
    const named = wrong ? 8 : 6;
    for (const age of [3.75, 4, 4.25, 5.75, 6, 6.25, 7.75, 8, 8.25]) {
      advance(s, .25 + age);
      const seat = view(s);
      const [c] = Object.values(seat.intel.us);
      const wire = JSON.stringify(seat);
      assert.match(c.id, /^c-[0-9a-f]{32}$/);
      assert.doesNotMatch(wire, /confusion|provisional|visualSince|randomState|\bakagi\b/);
      if (age < named) assert.doesNotMatch(wire, /Akagi/);
      assert.equal(c.observedClass, age < 4 ? "vessel" : wrong && age < 6 ? "cruiser" : undefined);
      assert.equal(c.unitType, age < (wrong ? 6 : 4) ? undefined : "carrier");
      assert.equal(c.label, age >= named ? "Akagi" : undefined);
      assert.equal(c.maxSpeed, age >= named ? s.bases.akagi.speed : undefined);
      assert.equal(c.damage, age >= named ? "damageNone" : undefined);
      const reports = seat.events.us.filter(e => e.key === "evShipIdentified");
      assert.deepEqual(reports.map(e => e.time), age >= named ? [.25 + named] : []);
      assert.doesNotMatch(JSON.stringify(view(s, "jp")), /confusion|evShipIdentified|randomState/);
      const room = checkpoint(s);
      assert.doesNotMatch(JSON.stringify(room.history), /confusionAt|idConfusionUsed/);
      restore(room);
      const copy = room.state;
      const control = M.attachRandom(structuredClone(snapshot(s)));
      advance(copy, 9);
      advance(control, 9);
      assert.deepEqual(snapshot(copy), snapshot(control));
      assert.equal(copy.rng(), control.rng());
    }
  });
}

test("the 5% boundary, one mistake per side and no premature carrier reserve", () => {
  for (const roll of [.04999, .05]) {
    const s = setup();
    s.bases.enterprise.pos = { ...s.bases.midway.pos };
    const calls = [];
    s.rng = () => { calls.push(s.time); return roll; };
    advance(s, 4.25);
    assert.deepEqual(calls, [4.25, 4.25]);
    for (const c of [s.intel.jp.enterprise, s.intel.us.akagi]) {
      assert.equal(c.observedClass, roll < .05 ? "cruiser" : undefined);
      assert.equal(c.label, undefined);
    }
    assert.equal(M.navalStrikeUnlocked(s, "jp"), roll >= .05);
    assert.equal(M.navalStrikeUnlocked(view(s, "jp"), "jp"), roll >= .05);
    s.bases.kaga.pos = s.bases.hornet.pos = { ...s.bases.midway.pos };
    advance(s, 8.5);
    assert.equal(M.navalStrikeUnlocked(s, "jp"), true);
    assert.equal(s.intel.jp.hornet.unitType, "carrier");
    assert.equal(s.intel.us.kaga.unitType, "carrier");
    assert.equal(calls.length, roll < .05 ? 2 : 4);
  }
});

test("radar restarts the close clock and breaking contact discards a guess without refunding it", () => {
  const s = setup();
  const ship = s.bases.akagi;
  const near = { ...ship.pos };
  ship.pos = { x: near.x + 40, y: near.y };
  assert.equal(advance(s, 5).source, "radar");
  assert.equal(s.randomState, 7);
  ship.pos = near;
  assert.equal(advance(s, 9).observedClass, "vessel");
  assert.equal(advance(s, 9.25).observedClass, "cruiser");
  const rng = s.randomState;
  const room = checkpoint(s);
  for (const corrupt of [
    state => state.idConfusionUsed.us = false,
    state => state.intel.us.akagi.confusionAt = 100,
    state => state.intel.us.akagi.visualSince = -1,
    state => state.intel.us.akagi.observedClass = "carrier"
  ]) {
    const bad = structuredClone(room);
    corrupt(bad.state);
    assert.throws(() => restore(bad), /identification/);
  }
  ship.pos = { ...s.bases.kaga.pos };
  assert.equal(advance(s, 10).live, false);
  ship.pos = near;
  assert.equal(advance(s, 10.25).observedClass, "vessel");
  assert.equal(advance(s, 14.25).unitType, "carrier");
  assert.equal(advance(s, 16.25).label, "Akagi");
  assert.equal(s.randomState, rng);
  assert.equal(s.idConfusionUsed.us, true);
});

test("both seats lose air and naval fixes at 30, retain prerequisites and cannot target losses", () => {
  for (const side of ["us", "jp"]) {
    const s = setup();
    const intel = s.intel[side];
    s.time = 40;
    for (const kind of ["air", "naval"]) {
      intel[kind] = { id: kind, kind, seen: 10.25, live: false, pos: { x: 123, y: 120 },
        source: "radar", observedLevel: 2, unitType: kind === "naval" ? "carrier" : undefined };
    }
    const contacts = () => Object.values(view(s, side).intel[side]);
    assert.equal(contacts().length, 2);
    assert.ok(contacts().every(c => c.observedLevel === undefined));
    s.time += .25;
    assert.deepEqual(contacts(), []);
    assert.equal(M.navalStrikeUnlocked(view(s, side), side), true);
    Object.assign(intel.naval, { sunk: true });
    Object.assign(intel.air, { eliminated: true });
    assert.equal(contacts().length, 2);
    assert.deepEqual(M.known(view(s, side), side), []);
  }
});
