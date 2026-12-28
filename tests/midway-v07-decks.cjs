"use strict";

// Explicit comparisons require the pinned Coordination object beside Core.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { library } = require("./scenario-fixture.cjs");
const { engine: M } = createMapPreview(library);

function game(engine) {
  const s = engine.create({ human: "us" });
  s.randomState = 1642;
  s.phase = "play";
  for (const g of Object.values(s.flights)) g.order = null;
  return s;
}

test("all seven loaded decks match the HTML before, during and after a launch", () => {
  const a = game(M), b = game(reference);
  const ids = Object.values(a.bases).filter(b => b.kind === "carrier").map(b => b.id);
  for (const [engine, s] of [[M, a], [reference, b]]) {
    for (const id of ids) {
      const g = Object.values(s.flights).find(g => g.base === id && engine.TYPES[g.type].fighter);
      assert.equal(engine.order(s, g.side, [g.id], { kind: "patrol" })[0], g.id);
    }
  }
  for (let tick = 0; tick <= 28; tick++) {
    for (const id of ids) {
      assert.equal(M.carrierCapacity(a.bases[id]), reference.carrierCapacity(b.bases[id]));
      assert.equal(M.aboard(a, a.bases[id]), reference.aboard(b, b.bases[id]));
    }
    M.tick(a);
    reference.tick(b, false);
  }
});

const ids = ["midway-buffalo-1", "midway-buffalo-2", "midway-wildcat-1", "midway-sbd-1",
  "midway-vindicator-1", "midway-avenger-1"];

function departures(engine, runways, options) {
  const s = game(engine), base = s.bases.midway;
  Object.assign(base, { runways: [...runways], runwayRepairAt: options.repairAt ?? 100 });
  const launched = {}, slots = {};
  const forecasts = [];
  while (s.time < 35 && Object.keys(launched).length < ids.length) {
    for (const [i, id] of ids.entries()) {
      if (s.time !== (options.stagger && i >= 3 ? 1 : 0)) continue;
      assert.equal(engine.order(s, "us", [id], { kind: "route", route: [{ x: 225, y: 120 }] })[0], id);
    }
    if (options.close && s.time === 3) base.runways = [44, 44, 44];
    engine.tick(s, false);
    for (const id of ids) {
      const g = s.flights[id];
      if (g.state === "launching" && s.time >= (options.close ? 3.25 : options.stagger ? 1.25 : .25)) {
        forecasts.push([id, g.until]);
        slots[id] ??= g.until;
      }
      if (g.sorties) launched[id] ??= s.time;
    }
  }
  assert.equal(Object.keys(launched).length, ids.length);
  for (const id of ids) assert.equal(s.flights[id].sorties, 1);
  if (engine === M) {
    assert.ok(forecasts.length >= ids.length);
    for (const [id, slot] of forecasts) assert.equal(slot, launched[id], id);
  }
  return { launched: ids.map(id => launched[id]), slots: ids.map(id => slots[id]) };
}

for (const [name, runways, options] of [
  ["three open", [100, 100, 100], {}],
  ["two open", [100, 100, 0], {}],
  ["one open", [0, 100, 0], {}],
  ["two overlapping cohorts", [0, 0, 100], { stagger: true }],
  ["a second runway repaired between batches", [100, 40, 0], { repairAt: 0 }],
  ["closure during preparation and simultaneous reopening", [100, 100, 100], { close: true, repairAt: 8 }]
]) {
  test("Midway slots follow actual v.07 launches with " + name, t => {
    const actual = departures(M, runways, options);
    const control = departures(reference, runways, options);
    assert.deepEqual(actual.launched, control.launched);
    assert.deepEqual(actual.slots, actual.launched);
    t.diagnostic("First HTML indication " + control.slots.join(", ") + " / forecast and takeoff " +
      actual.launched.join(", "));
  });
}

for (const deck of [100, 65, 35, 10]) {
  test("carrier service at " + deck + "% resumes on the reference tick after a fractional closure", t => {
    const runs = [M, reference].map(engine => {
      const s = game(engine), base = s.bases.enterprise, g = s.flights["enterprise-wildcat-1"];
      Object.assign(base, { deck, disabledUntil: 3.125 });
      Object.assign(g, { state: "service", serviceRemaining: 25, until: 25 });
      assert.equal(engine.order(s, "us", [g.id], { kind: "patrol" })[0], g.id);
      const samples = [];
      while (!g.sorties && s.time < 65) {
        engine.tick(s, false);
        samples.push([g.state, g.serviceRemaining, engine.aboard(s, base)]);
      }
      assert.equal(g.sorties, 1);
      return samples;
    });
    assert.deepEqual(runs[0], runs[1]);
    t.diagnostic("Takeoff at minute " + runs[0].length / 4);
  });
}
