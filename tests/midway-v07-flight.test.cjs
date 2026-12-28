"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, temporary, copyMidwayContent } = require("./scenario-fixture.cjs");
const { profilePath } = require("../scripts/validate-midway-v07-profiles.cjs");

const preview = createMapPreview(library);
const M = preview.engine;
const step = .25;
const close = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + " differs from " + expected);
const point = x => ({ x, y: 120 });

function game() {
  const s = M.create({ human: "us" });
  s.randomState = 1642;
  s.phase = "play";
  s.bases.enterprise.pos = point(200);
  s.intel.us.akagi = { id: "akagi", kind: "naval", seen: 0, live: true,
    unitType: "carrier", pos: point(180), velocity: { x: 0, y: 0 } };
  return s;
}

test("all 16 profiles bind by ID, fail closed and affect only the offline definition", t => {
  const root = copyMidwayContent(temporary(t));
  const folder = "scenarios/midway-1942/v07";
  fs.cpSync(path.join(library, folder), path.join(root, folder), { recursive: true });
  const file = path.join(root, profilePath);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  for (const { alias, cruiseKnots, maxKnots, fuelNm } of Object.values(data.flightProfiles)) {
    const type = M.TYPES[alias];
    assert.deepEqual([type.cruise, type.speed, type.fuel], [cruiseKnots, maxKnots, fuelNm]);
    const g = { type: alias, maxSpeed: true };
    close(M.flightPerformance(g, 1, true).speed, .9 * maxKnots);
    close(M.flightPerformance(g, 2).rate, .9 * 1.15 * maxKnots / 60);
  }
  const active = createCatalog({ library }).main.current;
  const before = createMapPreview(root);
  data.flightProfiles["ww2-pacific.zero"].cruiseKnots++;
  fs.writeFileSync(file, JSON.stringify(data));
  const changed = createMapPreview(root);
  assert.notEqual(changed.definition.sha256, before.definition.sha256);
  assert.equal(changed.engine.TYPES.zero.cruise, M.TYPES.zero.cruise + 1);
  delete data.flightProfiles["ww2-pacific.zero"];
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(() => createMapPreview(root), /Missing aircraft profile/);
  const unaffected = createCatalog({ library: root }).main.current;
  assert.deepEqual(unaffected.engine.TYPES, active.engine.TYPES);
  assert.equal(unaffected.engine.TYPES.zero.cruise, undefined);
  assert.equal(unaffected.engine.TYPES.zero.fuel, 210);
});

test("the public engine prices the same visible orders with no server simulation or hidden aircraft", () => {
  const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
  const source = read("engine/modules/aeronaval/midway-engine.js")
    .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
  const client = runInNewContext([preview.clientScript, source, read("engine/modules/aeronaval/flight-operations.js"),
    read("interface/web/engine.js"), "Midway"].join("\n"));
  assert.equal(client.tick, undefined);
  assert.equal(client.order, undefined);
  assert.equal(client.TYPES.wildcat.defense, undefined);
  const s = game();
  const g = s.flights["enterprise-wildcat-1"];
  s.intel.us.track = { id: "track", seen: 0, live: true, kind: "air", pos: point(179), velocity: { x: .5, y: 0 } };
  const seat = { time: 0, phase: "play", human: "us", intel: { us: s.intel.us },
    bases: { enterprise: s.bases.enterprise }, flights: { [g.id]: g } };
  const before = structuredClone(seat);
  for (const order of [{ kind: "route", route: [point(169)] }, { kind: "intercept", target: "track" }]) {
    const forecast = client.previewBoard(seat, { kind: "order", id: g.id, order });
    assert.ok(Number.isFinite(forecast.eta));
    assert.deepEqual(structuredClone(forecast), M.flightEstimate(s, g, order));
  }
  assert.deepEqual(seat, before);
});

test("an early fighter pays for the wait, a fractional rendezvous step and the slower shared leg", t => {
  const s = game();
  const ids = ["enterprise-wildcat-1", "enterprise-tbd-1"];
  const [fighter, bomber] = ids.map(id => s.flights[id]);
  M.setFlightProfile(s, "us", [fighter.id], { maxSpeed: true });
  const order = { kind: "route", route: [point(189), point(171)], requiresStrike: true };
  assert.deepEqual(M.order(s, "us", ids, order), ids);
  const trip = M.flightEstimate(s, fighter, fighter.order);
  const together = 11 * 60 / 98;
  close(trip.rendezvousEta, 6 + together);
  close(trip.eta, 6 + 29 * 60 / 98);
  close(trip.fuelCost, (together * 203 / 60 + 18) * 1.1 * 1.15);
  close(M.flightEstimate(s, bomber, bomber.order).fuelCost, 29 * 1.1);
  const wave = s.airWaves.get("us:" + fighter.package);
  const departAt = wave.appointment.departures[fighter.id];
  assert.ok(departAt > 6 && !Number.isInteger(4 * trip.rendezvousEta));
  while (s.time < 30 && wave.route.length) {
    M.tick(s);
    if (s.time <= 6) continue;
    const e = fighter.elements[0];
    const elapsed = s.time - 6;
    if (s.time < departAt) close(e.pos.x, 200);
    const fuel = (Math.min(elapsed, together) * 203 + Math.max(0, elapsed - together) * 98) / 60 * 1.1 * 1.15;
    close(M.TYPES.wildcat.fuel - e.fuel, fuel);
    if (wave.route.length) {
      const remaining = M.flightEstimate(s, fighter, fighter.order);
      close(s.time + remaining.eta, trip.eta);
      close(fuel + remaining.fuelCost, trip.fuelCost);
      close(remaining.returnMargin, trip.returnMargin);
    }
  }
  assert.deepEqual(wave.appointment.cruiseIds, ids);
  close(fighter.elements[0].pos.x, 171);
  close(bomber.elements[0].pos.x, 171);
  close(s.time, trip.eta, step);
  t.diagnostic("Shared forecast / arrival " + trip.eta.toFixed(5) + " / " + s.time);
});

test("formation speed and consumption rise when the limiting aircraft finishes climbing", () => {
  const s = game();
  const ids = ["enterprise-wildcat-1", "enterprise-tbd-1"];
  const [fighter, bomber] = ids.map(id => s.flights[id]);
  M.setFlightProfile(s, "us", ids, { maxSpeed: true });
  M.setFlightProfile(s, "us", [bomber.id], { level: 2 });
  const order = { kind: "route", route: [point(197), point(167)] };
  assert.deepEqual(M.order(s, "us", ids, order), ids);
  const trip = M.flightEstimate(s, fighter, fighter.order);
  close(trip.eta, 6 + 6 + (33 - .9 * 158 * 6 / 60) * 60 / 158);
  close(trip.rendezvousEta, 6 + 3 * 60 / (.9 * 158));
  const wave = s.airWaves.get("us:" + fighter.package);
  while (s.time < 30 && wave.route.length) M.tick(s);
  close(s.time, trip.eta, step);
  close(fighter.elements[0].pos.x, 167);
  close(bomber.elements[0].pos.x, 167);
  close(M.TYPES.wildcat.fuel - fighter.elements[0].fuel, trip.fuelCost, step * 158 * 1.1 * 1.15 / 60);
});

test("a transfer forecast projects both decks through preparation and spends fuel only in the air", () => {
  const s = game();
  const g = s.flights["enterprise-sbd-1"];
  // Clear a patrol from the destination before measuring the moving transfer.
  const patrol = s.flights["hornet-wildcat-1"];
  assert.deepEqual(M.order(s, "us", [patrol.id], { kind: "patrol" }), [patrol.id]);
  while (s.time < 7 && patrol.state !== "air") M.tick(s);
  assert.equal(patrol.state, "air");
  s.bases.enterprise.route = [point(215)];
  Object.assign(s.bases.hornet, { pos: point(228), route: [point(225), point(238)] });
  const start = s.time;
  const order = { kind: "transfer", target: "hornet" };
  const trip = M.flightEstimate(s, g, order);
  const speed = M.TYPES.sbd.cruise / 60;
  const ship = 25 / 60;
  // At minute six the outbound deck is at 202.5 and Hornet has half
  // a mile to run before reversing. It is moving east at touchdown.
  const approach = (225 - .5 - 202.5) / (speed - ship);
  close(trip.eta, 6 + approach, .0001);
  close(trip.fuelCost, approach * speed * 1.1, .0001);
  close(trip.returnMargin, M.TYPES.sbd.fuel - (approach + 5) * speed * 1.1, .0001);
  assert.deepEqual(M.order(s, "us", [g.id], order), [g.id]);
  let unit;
  while (s.time < 35 && g.state !== "service") {
    M.tick(s);
    unit ??= g.elements[0];
  }
  assert.equal(g.base, "hornet");
  close(s.time - start, trip.eta, step);
  // The landing check runs before movement and skips the final tick of burn.
  close(M.TYPES.sbd.fuel - unit.fuel, (approach - step) * speed * 1.1);
});

test("v.07 full and demo runs conserve survivors and keep fuel and deck loads within limits", t => {
  for (const human of ["us", "jp"]) for (const demo of [false, true]) {
    const s = M.create({ human, computerSide: M.other(human), demo });
    s.randomState = 1642;
    M.start(s);
    let steps = 0, strength = demo ? 210 : 566;
    while (s.phase === "play" && steps < 1680) {
      M.tick(s);
      let airborne = 0, survivors = 0, initial = 0, parked = 0;
      for (const g of Object.values(s.flights)) {
        initial += g.initial;
        survivors += g.count;
        for (const e of g.elements) {
          assert.ok(Number.isFinite(e.pos.x) && Number.isFinite(e.pos.y));
          assert.ok(e.fuel >= 0 && e.fuel <= M.TYPES[g.type].fuel);
          if (e.status === "air") airborne += e.count;
        }
      }
      for (const base of Object.values(s.bases)) {
        const load = M.aboard(s, base);
        assert.ok(load >= 0 && load <= M.carrierCapacity(base));
        if (base.hp <= 0) assert.equal(load, 0);
        parked += load;
      }
      assert.equal(initial, demo ? 210 : 566);
      assert.ok(survivors <= strength);
      assert.equal(airborne + parked, survivors);
      strength = survivors;
      steps++;
    }
    assert.equal(s.phase, "end");
    assert.equal(s.time, steps * step);
    assert.ok(s.time <= (demo ? 360 : 420));
    t.diagnostic([human, demo ? "demo" : "full", steps, s.time, strength, JSON.stringify(s.results)].join(" "));
  }
});
