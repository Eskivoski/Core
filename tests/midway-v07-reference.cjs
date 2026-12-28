"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { library } = require("./scenario-fixture.cjs");

const { engine: M } = createMapPreview(library);

function close(value, expected) {
  assert.ok(Math.abs(value - expected) < 1e-9, value + " != " + expected);
}
function point(actual, expected) {
  close(actual.x, expected.x);
  close(actual.y, expected.y);
}
function route(actual, expected) {
  assert.equal(actual.length, expected.length);
  expected.forEach((p, i) => point(actual[i], p));
}
function games(human, seed) {
  const actual = M.create({ human, computerSide: M.other(human) });
  const expected = reference.create({ human });
  actual.randomState = expected.randomState = seed;
  return { actual, expected };
}

test("the complete 57-group roster and historical air group identities match v.07 before launch", () => {
  const { actual, expected } = games("jp", 1642);
  const counts = flights => Object.fromEntries(Object.values(flights).map(g => [g.id, g.count]));
  assert.equal(Object.keys(actual.flights).length, 57);
  assert.deepEqual(counts(actual.flights), counts(expected.flights));
  const byBase = {};
  for (const [id, control] of Object.entries(expected.flights)) {
    const flight = actual.flights[id];
    for (const key of ["id", "side", "base", "home", "origin", "initial"]) {
      assert.equal(flight[key], control[key], id + "." + key);
    }
    assert.equal(flight.type, control.type, id);
    for (const key of ["designation", "section", "qualifier", "number"]) {
      assert.equal(flight.name[key], control.name[key] ?? null, id + ".name." + key);
    }
    byBase[flight.base] = (byBase[flight.base] ?? 0) + flight.count;
  }
  assert.deepEqual(byBase, { akagi: 61, kaga: 73, soryu: 57, hiryu: 57, tone: 4, chikuma: 2,
    enterprise: 71, hornet: 72, yorktown: 69, midway: 100 });
  assert.equal(Object.values(byBase).reduce((sum, n) => sum + n, 0), 566);
});

test("all nine ship starts, island, Tone and both dispersed Catalina searches agree with v.07", () => {
  const { actual, expected } = games("jp", 1642);
  assert.deepEqual(M.MAP, structuredClone(reference.MAP));
  assert.deepEqual(M.ZONES, structuredClone(reference.ZONES));
  assert.deepEqual(Object.keys(actual.bases), Object.keys(expected.bases));
  for (const [id, base] of Object.entries(expected.bases)) {
    const ship = actual.bases[id];
    point(ship.pos, base.pos);
    if (!base.island) {
      assert.equal(ship.speed, base.speed);
      assert.ok(M.inZone(base.side, ship.pos));
    }
  }
  const tone = actual.flights["tone-e13a-2"];
  assert.equal(tone.firstLaunchAt, expected.flights[tone.id].firstLaunchAt);
  point(tone.order.pos, expected.flights[tone.id].order.pos);
  assert.equal(M.PATROL_RADIUS, reference.PATROL_RADIUS);
  const patrols = ["midway-pby-1", "midway-pby-2"];
  for (const id of patrols) {
    const start = M.patrolStart(actual.flights[id]);
    const control = reference.patrolStart(expected.flights[id]);
    close(start.fuel, control.fuel);
    point(start.pos, control.pos);
    close(start.heading, control.heading);
    point(start.aim, control.aim);
    close(M.distance(start.aim, start.pos), 133);
  }
  M.start(actual);
  reference.start(expected);
  for (const id of patrols) {
    const a = actual.flights[id], b = expected.flights[id];
    point(a.order.pos, b.order.pos);
    assert.equal(a.elements.length, b.elements.length);
    for (const [i, e] of a.elements.entries()) {
      const control = b.elements[i];
      point(e.pos, control.pos);
      close(e.heading, control.heading);
      route(e.route, control.route);
    }
  }
});

test("the pinned v.07 reversal drops the middle destination, Core keeps it and matches both flank tracks", () => {
  const { actual, expected } = games("us", 1642);
  const id = "midway-pby-3";
  const end = { x: 50, y: 100 };
  for (const [model, state] of [[reference, expected], [M, actual]]) {
    model.start(state);
    const g = state.flights[id];
    g.state = "air";
    g.elements = [{ id: id + "-1", group: id, count: g.count, status: "air", fuel: model.TYPES.pby.fuel,
      pos: { x: 100, y: 100 }, heading: 0, kind: "route", route: [], level: 0 }];
    const order = { kind: "search", route: [end] };
    const preview = model.searchPreview(state, g, order);
    point(preview.tracks[1].at(-1), end);
    assert.equal(model.order(state, "us", [id], order)[0], id);
    if (model === reference) {
      route(preview.tracks[1], [end]);
      route(g.elements[1].route, [{ x: 103, y: 100 }]);
    } else {
      route(g.elements[1].route, [{ x: 103, y: 100 }, end]);
      assert.deepEqual(preview.tracks, g.elements.map(e => e.route));
    }
  }
  const control = expected.flights[id], group = actual.flights[id];
  for (const key of ["center", "left", "right"]) route(group.searchPattern[key], control.searchPattern[key]);
  for (const [i, e] of group.elements.entries()) {
    close(e.heading, control.elements[i].heading);
    if (i !== 1) route(e.route, control.elements[i].route);
  }
});

test("seeded computer deployments, stations and generated scout routes agree with v.07 for both sides", () => {
  const plans = new Set();
  for (const human of ["us", "jp"]) {
    for (const seed of [1642, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]) {
      const { actual, expected } = games(human, seed);
      M.start(actual);
      reference.start(expected);
      plans.add(actual.aiFormation);
      assert.equal(actual.aiFormation, expected.aiOpeningPlan.id);
      assert.equal(actual.randomState, expected.randomState);
      for (const [id, ship] of Object.entries(actual.bases)) {
        const control = expected.bases[id];
        point(ship.pos, control.pos);
        if (!ship.island && ship.side !== human) {
          close(ship.stationLane, control.stationLane);
          assert.ok(M.inZone(ship.side, ship.pos));
        }
      }
      M.tick(actual);
      reference.tick(expected);
      for (const [id, ship] of Object.entries(actual.bases)) route(ship.route, expected.bases[id].route);
      const searches = s => Object.values(s.flights).filter(g => g.order?.kind === "search" && g.order.route);
      assert.deepEqual(searches(actual).map(g => g.id), searches(expected).map(g => g.id));
      for (const g of searches(actual)) route(g.order.route, expected.flights[g.id].order.route);
    }
  }
  assert.equal(plans.size, 7);
});

for (const time of [0, 76]) test("station offsets and second search sorties scale only once at minute " + time, () => {
  const { actual, expected } = games("us", 1642);
  M.start(actual);
  reference.start(expected);
  for (const game of [actual, expected]) {
    game.time = time;
    game.bases.akagi.legNumber = 1;
    game.bases.tone.legNumber = 1;
    game.flights["akagi-katescout-1"].searchSorties = 1;
  }
  M.tick(actual);
  reference.tick(expected);
  const island = actual.bases.midway.pos;
  const outer = time > 75 ? 48 : 108, inner = time > 75 ? 28 : 77;
  for (const [id, radius] of [["akagi", outer], ["kaga", inner], ["tone", outer - 9], ["chikuma", inner - 9]]) {
    route(actual.bases[id].route, expected.bases[id].route);
    close(M.distance(actual.bases[id].route[0], island), radius * 1.4);
  }
  const scout = actual.flights["akagi-katescout-1"];
  route(scout.order.route, expected.flights[scout.id].order.route);
  close(M.distance(scout.order.route[0], island), 114.8);
  close(M.distance(scout.order.route[1], island), 98);
});
