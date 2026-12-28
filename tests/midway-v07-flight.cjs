"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { library } = require("./scenario-fixture.cjs");

const { engine: M } = createMapPreview(library);
const step = .25;
const p = (x, y = 70) => ({ x, y });
const close = (a, b, tolerance = 1e-8) =>
  assert.ok(Math.abs(a - b) <= tolerance, a + " differs from " + b + " by " + Math.abs(a - b));
const control = (g, game) => game.flights[g.id];

// Keep the complete roster. Isolate the flight under test from AI orders,
// dispersed opening patrols and the unrelated scheduled launch on Tone.
function pair(side = "us") {
  return [M, reference].map(engine => {
    const s = engine.create({ human: side });
    s.randomState = 1642;
    s.phase = "play";
    for (const g of Object.values(s.flights)) g.order = null;
    const ship = s.bases[side === "us" ? "akagi" : "enterprise"];
    reveal(s, side, ship);
    return s;
  });
}

function reveal(s, side, target, velocity = p(0, 0), observedLevel) {
  const track = { id: target.id, kind: target.kind === "carrier" ? "naval" : "air", seen: s.time,
    unitType: target.kind === "carrier" ? "carrier" : s.flights[target.group]?.type,
    live: true, source: "visual", pos: { ...target.pos }, velocity, observedLevel };
  s.intel[side][target.id] = track;
  return track;
}

function tick([s, r]) {
  M.tick(s);
  reference.tick(r, false);
  assert.equal(s.time, r.time);
}
function sameFlight(g, r) {
  const other = control(g, r);
  assert.equal(g.state, other.state);
  assert.equal(g.elements.length, other.elements.length);
  for (const [i, e] of g.elements.entries()) {
    const b = other.elements[i];
    assert.equal(e.level, b.level);
    close(e.pos.x, b.pos.x);
    close(e.pos.y, b.pos.y);
    close(e.fuel, b.fuel);
  }
}

test("the pinned HTML fails on a first Kate payload selection, the preview accepts that order", () => {
  const [s, r] = pair("jp");
  const id = "akagi-kate-1";
  const order = { kind: "route", route: [p(150)], payload: "torpedo" };
  assert.throws(() => reference.order(r, "jp", [id], order), /reading 'role'/);
  assert.deepEqual(M.order(s, "jp", [id], order), [id]);
});

for (const [type, spec] of Object.entries(reference.TYPES)) {
  test(type + " matches v.07 cruise, sprint and two-level climb from order through every 0.25-minute step", t => {
    const group = Object.values(M.create().flights).find(g => g.type === type && !g.opening);
    const length = 33.25;
    const errors = [];
    for (const [level, maxSpeed] of [[0, false], [0, true], [2, true]]) {
      const games = pair(group.side);
      const [s, r] = games;
      const g = control(group, s), other = control(g, r);
      const base = s.bases[g.base];
      const end = p(base.pos.x + (base.pos.x > 192.5 ? -length : length), base.pos.y);
      const order = { kind: "route", route: [end], ...(type === "kate" && { payload: "torpedo" }) };
      // Isolate flight performance from the reference payload-selection defect above.
      if (type === "kate") g.payload = other.payload = "torpedo";
      M.setFlightProfile(s, g.side, [g.id], { level });
      M.setFlightProfile(s, g.side, [g.id], { maxSpeed });
      reference.order(r, g.side, [g.id], { kind: "flightLevel", level });
      reference.order(r, g.side, [g.id], { kind: "flightSpeed", maxSpeed });
      close(M.departureRange(g), reference.departureRange(other));
      assert.deepEqual(M.order(s, g.side, [g.id], order), [g.id]);
      assert.equal(reference.order(r, g.side, [g.id], structuredClone(order))[0], g.id);
      const estimate = M.flightEstimate(s, g, g.order);
      const trip = reference.distanceTrip(reference.flightPlan(r, other, { level: 0 }), length);
      close(estimate.eta, reference.flightEstimates(r, other)[0].minutes);
      close(estimate.fuelCost, trip.fuelCost);
      close(estimate.eta, 6 + trip.eta);
      while (s.time < 35 && (!g.elements.length || M.distance(g.elements[0].pos, end) > .3)) {
        tick(games);
        sameFlight(g, r);
      }
      const e = g.elements[0];
      assert.equal(e.level, level);
      assert.ok(M.distance(e.pos, end) <= .3);
      close(s.time, estimate.eta, step + 1e-8);
      close(spec.fuel - e.fuel, estimate.fuelCost, step * M.airPerformance(s, g, e).rate + 1e-8);
      errors.push(Math.abs(s.time - estimate.eta).toFixed(4));
    }
    t.diagnostic("Absolute ETA errors in minutes (cruise, sprint, climb) " + errors.join(", "));
  });
}

function airborne(s, id, pos, order, level = 0, maxSpeed = false) {
  const g = s.flights[id];
  const e = { id: id + "-1", group: id, count: g.count, fuel: reference.TYPES[g.type].fuel,
    level, levelTarget: level, levelChangeAt: null, status: "air", route: [], pos, motion: p(0, 0),
    returning: false, engagement: null, ...structuredClone(order) };
  if (reference.TYPES[g.type].fighter) e.ammo = reference.FIGHTER_AMMO;
  if (order.kind === "return") e.returning = true;
  Object.assign(g, { state: "air", sorties: 1, armed: true, order, elements: [e], flightLevel: level, maxSpeed });
  return g;
}

test("a turning carrier is met on its third leg with the same fuel, landing time and power reset", t => {
  const games = pair();
  const [s, r] = games;
  const [g, other] = games.map(state => {
    Object.assign(state.bases.enterprise, { pos: p(200), route: [p(200, 72), p(202, 72), p(202, 60)] });
    return airborne(state, "enterprise-wildcat-1", p(162), { kind: "return" }, 2, true);
  });
  const a = g.elements[0], b = other.elements[0];
  const leg = M.reachable(s, g, a);
  const plan = reference.landingPlan(r, other, b, r.bases.enterprise);
  const forecast = M.flightEstimate(s, g, g.order);
  close(leg.target.x, 202);
  assert.ok(leg.target.y < 72);
  close(forecast.eta, plan.eta, .002);
  close(forecast.fuelCost, plan.fuelCost, .01);
  close(forecast.returnMargin, b.fuel - plan.fuelCost - plan.reserveFuel, .01);
  while (s.time < 20 && g.state === "air") {
    tick(games);
    assert.equal(g.state, other.state);
    close(a.fuel, b.fuel);
    close(a.pos.x, b.pos.x, .002);
    close(a.pos.y, b.pos.y, .002);
  }
  assert.equal(g.state, "service");
  assert.equal(g.maxSpeed, false);
  assert.equal(g.base, "enterprise");
  close(s.time, forecast.eta, step);
  t.diagnostic("Carrier forecast / landing " + forecast.eta.toFixed(5) + " / " + s.time);
});

test("five minutes are priced at arrival power on both sides of the reserve", () => {
  for (const margin of [-.001, 0, .001]) {
    const games = pair();
    const [s, r] = games;
    const [g, other] = games.map(state => {
      state.bases.enterprise.pos = p(150);
      const group = airborne(state, "enterprise-wildcat-1", p(180), { kind: "route", route: [p(205)] }, 0, true);
      group.flightLevel = 2;
      return group;
    });
    const leg = M.reachable(s, g, g.elements[0]);
    const plan = reference.landingPlan(r, other, other.elements[0], r.bases.enterprise);
    close(leg.fuelCost, plan.fuelCost);
    close(M.withReserve(leg), plan.fuelCost + plan.reserveFuel);
    close(plan.reserveFuel, 5 * .9 * 1.15 * 203 / 60);
    g.elements[0].fuel = other.elements[0].fuel = M.withReserve(leg) + margin;
    tick(games);
    assert.equal(g.elements[0].returning, margin <= 0);
    assert.equal(g.elements[0].returning, other.elements[0].returning);
    sameFlight(g, r);
  }
});

test("a closed runway costs fuel through reopening, including a partial climb", () => {
  const games = pair();
  const [s, r] = games;
  const [g, other] = games.map(state => {
    const b = state.bases.midway;
    b.disabledUntil = 12;
    b.runways.fill(0);
    const group = airborne(state, "midway-buffalo-1", p(b.pos.x - 6, b.pos.y), { kind: "return" }, 0, true);
    group.flightLevel = 2;
    Object.assign(group.elements[0], { levelTarget: 2, levelChangeAt: 1.75 });
    return group;
  });
  const leg = M.reachable(s, g, g.elements[0]);
  const plan = reference.landingPlan(r, other, other.elements[0], r.bases.midway);
  close(leg.eta, 12);
  close(leg.eta, plan.eta);
  close(leg.fuelCost, plan.fuelCost);
  close(M.withReserve(leg), plan.fuelCost + plan.reserveFuel);
});

test("a mixed strike and its close escort pay the capped speed and individual power each tick", () => {
  const games = pair("jp");
  const [s, r] = games;
  for (const state of games) {
    const order = { kind: "attack", target: "midway" };
    const val = airborne(state, "akagi-val-1", p(150, 140), order, 1, true);
    const kate = airborne(state, "akagi-kate-1", p(150, 140), order, 1);
    val.package = kate.package = 1;
    kate.payload = "bombs";
    airborne(state, "akagi-zero-1", p(150, 140), { kind: "escort", escortPackage: 1 }, 1, true);
  }
  const val = s.flights["akagi-val-1"];
  const other = control(val, r);
  const trip = reference.attackTrip(r, other, other.elements[0], { pos: r.bases.midway.pos });
  const forecast = M.flightEstimate(s, val, val.order);
  close(forecast.eta, trip.eta);
  close(forecast.fuelCost, trip.fuelCost);
  for (let i = 0; i < 32; i++) {
    tick(games);
    for (const id of ["akagi-kate-1", "akagi-val-1", "akagi-zero-1"]) {
      const g = s.flights[id];
      sameFlight(g, r);
      const e = g.elements[0];
      close(M.airPerformance(s, g, e).speed, 108);
      close(M.TYPES[g.type].fuel - e.fuel, s.time * 108 / 60 * (g.maxSpeed ? 1.15 : 1));
    }
  }
});

test("a released strike respects a slower escort only while it is an active member", () => {
  const [s, r] = pair();
  for (const state of [s, r]) {
    airborne(state, "enterprise-sbd-1", p(170), { kind: "attack", target: "akagi", coordinatedWave: 4 }, 0, true);
    airborne(state, "enterprise-wildcat-1", p(170), { kind: "escort", target: "enterprise-sbd-1", coordinatedWave: 4 });
  }
  for (const [status, returning, speed] of [["air", false, 127], ["air", true, 180], ["lost", false, 180]]) {
    for (const [engine, state] of [[M, s], [reference, r]]) {
      const strike = state.flights["enterprise-sbd-1"];
      const escort = state.flights["enterprise-wildcat-1"];
      Object.assign(escort.elements[0], { status, returning });
      escort.count = status === "lost" ? 0 : escort.count;
      const perf = engine.airPerformance(state, strike, strike.elements[0]);
      close(perf.speed, speed);
      close(perf.rate, speed * 1.1 * 1.15 / 60);
    }
  }
});

test("a faster receding radar contact cannot be intercepted or justify a launch", () => {
  const games = pair();
  const [s, r] = games;
  const [g, other] = games.map(state => {
    state.bases.enterprise.pos = p(140);
    const enemy = airborne(state, "akagi-zero-1", p(156), { kind: "route", route: [p(260)] }, 0, true);
    enemy.elements[0].motion = p(225 / 60, 0);
    const track = reveal(state, "us", enemy.elements[0], enemy.elements[0].motion);
    Object.assign(track, { source: "radar", unitType: null });
    return airborne(state, "enterprise-wildcat-1", p(140), { kind: "intercept", target: track.id }, 0, true);
  });
  const target = g.order.target;
  const trip = reference.interceptTrip(r, other, other.elements[0], r.intel.us[target]);
  const estimate = M.flightEstimate(s, g, g.order);
  assert.equal(estimate.eta, Infinity);
  assert.equal(estimate.eta, trip.eta);
  assert.equal(estimate.fuelCost, Infinity);
  assert.equal(estimate.returnMargin, -Infinity);
  assert.equal(M.launchCanReach(s, s.flights["enterprise-wildcat-2"], target, 6), false);
  assert.equal(reference.launchCanReach(r, r.flights["enterprise-wildcat-2"], target, 6), false);
  for (let i = 0; i < 16; i++) {
    tick(games);
    sameFlight(g, r);
    assert.equal(s.engagements.length, 0);
    assert.ok(M.distance(g.elements[0].pos, s.flights["akagi-zero-1"].elements[0].pos) > 16);
  }
});

test("a visual intercept sprints at matching altitude and charges combat power once", t => {
  const games = pair("jp");
  const [s, r] = games;
  const [g, other] = games.map(state => {
    state.bases.akagi.pos = p(130);
    state.bases.enterprise.pos = p(190);
    const enemy = airborne(state, "enterprise-tbd-1", p(154.25), { kind: "route", route: [p(190)] }, 1);
    enemy.elements[0].motion = p(98 / 60, 0);
    const track = reveal(state, "jp", enemy.elements[0], enemy.elements[0].motion, 1);
    return airborne(state, "akagi-zero-1", p(150), { kind: "intercept", target: track.id }, 1);
  });
  const track = r.intel.jp[g.order.target];
  const trip = reference.interceptTrip(r, other, other.elements[0], track);
  const estimate = M.flightEstimate(s, g, g.order);
  close(estimate.eta, trip.eta);
  close(estimate.fuelCost, trip.fuelCost);
  const unit = g.elements[0];
  const rate = 225 * 1.15 / 60;
  while (!unit.engagement && s.time < 3) {
    tick(games);
    sameFlight(g, r);
  }
  assert.ok(unit.engagement);
  close(s.time - step, estimate.eta, step);
  close(M.TYPES.zero.fuel - unit.fuel, s.time * rate);
  t.diagnostic("Intercept forecast / first in range / engagement " +
    [estimate.eta.toFixed(5), s.time - step, s.time].join(" / "));
  for (let i = 0; i < 8; i++) {
    tick(games);
    sameFlight(g, r);
    close(M.TYPES.zero.fuel - unit.fuel, s.time * rate);
  }
  close(unit.ammo, reference.FIGHTER_AMMO - 2);
});

test("a torpedo run follows its waypoint, commits to descent and releases only at low level", t => {
  const games = pair();
  const [s, r] = games;
  const [g, other] = games.map(state => {
    state.bases.akagi.pos = p(183, 140);
    state.bases.enterprise.pos = p(160, 140);
    reveal(state, "us", state.bases.akagi);
    return airborne(state, "enterprise-tbd-1", p(170, 140),
      { kind: "attack", target: "akagi", route: [p(174.9, 140)] }, 2);
  });
  const trip = reference.attackTrip(r, other, other.elements[0], r.intel.us.akagi);
  const estimate = M.flightEstimate(s, g, g.order);
  close(estimate.eta, trip.eta);
  close(estimate.fuelCost, trip.fuelCost);
  const unit = g.elements[0];
  const levels = new Set();
  while (!g.spent && s.time < 14) {
    tick(games);
    sameFlight(g, r);
    if (unit.route.length) assert.equal(unit.level, 2);
    if (unit.torpedoTarget) levels.add(unit.level);
  }
  assert.ok(g.spent && other.spent);
  assert.deepEqual([...levels], [2, 1, 0]);
  assert.equal(unit.level, 0);
  assert.equal(s.audit.find(event => event.kind === "strike").payload, "torpedo");
  close(estimate.eta, s.time - step, step);
  close(estimate.fuelCost, M.TYPES.tbd.fuel - unit.fuel - step * 98 * 1.1 / 60, step * 98 * 1.1 / 60);
  t.diagnostic("Torpedo forecast / first in range / release " +
    [estimate.eta.toFixed(5), s.time - step, s.time].join(" / "));
});

test("an interceptor finishes the visual climb before combat and breaks off at its recovery reserve", () => {
  const games = pair("jp");
  const [s, r] = games;
  const [g, other] = games.map(state => {
    state.bases.akagi.pos = p(125);
    state.bases.enterprise.pos = p(200);
    const enemy = airborne(state, "enterprise-tbd-1", p(154), { kind: "route", route: [p(198)] }, 1);
    enemy.elements[0].motion = p(98 / 60, 0);
    const track = reveal(state, "jp", enemy.elements[0], enemy.elements[0].motion, 1);
    return airborne(state, "akagi-zero-1", p(150), { kind: "intercept", target: track.id });
  });
  const expected = reference.interceptTrip(r, other, other.elements[0], r.intel.jp[g.order.target]);
  const estimate = M.flightEstimate(s, g, g.order);
  close(estimate.eta, expected.eta);
  close(estimate.fuelCost, expected.fuelCost);
  assert.equal(estimate.eta, 3);
  const unit = g.elements[0];
  while (s.time < 3.25 && !unit.engagement) {
    tick(games);
    sameFlight(g, r);
    if (s.time < 3.25) assert.equal(unit.engagement, null);
  }
  assert.ok(unit.engagement);
  assert.equal(unit.level, 1);
  close(s.time, estimate.eta, step);
  const leg = M.reachable(s, g, unit);
  unit.fuel = other.elements[0].fuel = M.withReserve(leg) + .01;
  tick(games);
  assert.ok(unit.returning && other.elements[0].returning);
  assert.equal(s.engagements.length, 0);
  assert.equal(r.engagements.length, 0);
  close(unit.fuel, other.elements[0].fuel);
});

test("an escort projects the moving formation's reported motion and joins within eight NM", () => {
  const games = pair("jp");
  const [s, r] = games;
  const [g, other] = games.map(state => {
    state.bases.akagi.pos = p(124);
    const leader = airborne(state, "akagi-val-1", p(155), { kind: "route", route: [p(195)] });
    leader.elements[0].motion = p(113 / 60, 0);
    return airborne(state, "akagi-zero-1", p(141), { kind: "escort", target: leader.id }, 0, true);
  });
  const estimate = M.flightEstimate(s, g, g.order);
  close(estimate.eta, reference.flightEstimates(r, other)[0].minutes);
  close(estimate.eta, 6 * 60 / (225 - 113));
  const unit = g.elements[0];
  while (s.time < 8 && M.distance(unit.pos, s.flights[g.order.target].elements[0].pos) > 8) {
    tick(games);
    sameFlight(g, r);
  }
  close(s.time, estimate.eta, step);
  close(M.TYPES.zero.fuel - unit.fuel, estimate.fuelCost, M.airPerformance(s, g, unit).rate * step);
});
