"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { runInNewContext } = require("node:vm");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const M = preview.engine;
const id = "midway-pby-3";
const point = (x, y = 100) => ({ x, y });
const search = (...route) => ({ kind: "search", route });
const close = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, actual + " differs from " + expected);
const save = ({ rng, ...state }) => state;

function airborne(count = 6, model = M) {
  const s = model.create({ human: "us" });
  s.randomState = 1642;
  model.start(s);
  const g = s.flights[id];
  g.state = "air";
  g.count = count;
  g.elements = [{ id: id + "-1", group: id, count, status: "air", fuel: model.TYPES.pby.fuel,
    pos: point(100), heading: 0, kind: "route", route: [], level: 0, levelTarget: 0 }];
  return { s, g };
}

function checkOrder(s, g, order) {
  const before = structuredClone(save(s));
  const plan = M.searchPreview(s, g, order);
  const estimate = M.flightEstimate(s, g, order);
  assert.deepEqual(save(s), before);
  assert.deepEqual(M.order(s, "us", [g.id], order), [g.id]);
  assert.deepEqual(g.searchPattern, plan);
  assert.deepEqual(g.elements.map(e => e.route), plan.tracks);
  assert.deepEqual(g.elements.map(e => e.pos), plan.starts);
  assert.deepEqual(g.elements.map(e => e.heading), plan.headings);
  assert.deepEqual(M.flightEstimate(s, g, g.order), estimate);
  for (const e of g.elements) {
    close(e.heading, Math.atan2(e.route[0].y - e.pos.y, e.route[0].x - e.pos.x));
  }
  return plan;
}

test("one to six Catalinas split into pairs, preserve the centre and only replace offset origins", () => {
  for (const count of [1, 2, 3, 4, 5, 6]) {
    const { s, g } = airborne(count);
    const plan = checkOrder(s, g, search(point(50)));
    const n = Math.ceil(count / 2);
    assert.deepEqual(g.elements.map(e => e.count), Array.from({ length: n }, (_, i) => Math.min(2, count - i * 2)));
    assert.deepEqual(plan.center, [point(100), point(50)]);
    assert.equal(plan.radius, n === 1 ? 15 : 10);
    assert.equal(plan.halfWidth, [0, 15, 19, 20][n]);
    if (n === 1) {
      assert.deepEqual(plan.tracks, [[point(50)]]);
      close(plan.headings[0], Math.PI);
      continue;
    }
    const offset = n === 2 ? 9 : 10;
    for (const [i, track] of plan.tracks.entries()) {
      const lane = 2 * i / (n - 1) - 1;
      assert.equal(track.length, 2);
      close(M.distance(track[0], point(100)), 3);
      close(plan.headings[i], lane * .32);
      assert.deepEqual(track[1], point(50, 100 - lane * offset));
    }
  }
});

test("strict cosine threshold on a real point and a synthetic origin, including lateral turns", () => {
  for (const cosine of [.15 - 1e-7, .15 + 1e-7, 0]) {
    const { s, g } = airborne();
    const sine = Math.sqrt(1 - cosine ** 2);
    const end = point(100 + 50 * cosine, 100 + 50 * sine);
    const middle = checkOrder(s, g, search(end)).tracks[1];
    assert.deepEqual(middle, cosine < .15 ? [point(103), end] : [end]);
    const pair = airborne(4);
    const outer = checkOrder(pair.s, pair.g, search(point(100 + 50 * sine, 100 + 50 * cosine))).tracks[0];
    assert.equal(outer.length, 2);
    close(M.distance(outer[0], point(100)), cosine < .15 ? 3 : 9);
  }
});

test("without an initial heading each pair takes its direct bearing, including a search from the runway", () => {
  const { s, g } = airborne();
  delete g.elements[0].heading;
  const plan = checkOrder(s, g, { kind: "search", pos: point(50) });
  assert.deepEqual(plan.tracks, [[point(100, 110), point(50, 110)], [point(50)], [point(100, 90), point(50, 90)]]);
  const state = M.create();
  M.start(state);
  const group = state.flights[id];
  const order = search(point(100, 140));
  const draft = M.searchPreview(state, group, order);
  const estimate = M.flightEstimate(state, group, order);
  close(estimate.eta, 6 + (92.5 + 10) * 60 / 98);
  close(estimate.fuelCost, 102.5 * 1.1);
  assert.deepEqual(M.order(state, "us", [id], order), [id]);
  while (state.time < 7 && group.state !== "air") M.tick(state);
  assert.deepEqual(group.searchPattern, draft);
  assert.deepEqual(group.elements.map(e => e.route), draft.tracks);
  assert.deepEqual(group.elements.map(e => e.heading), draft.headings);
});

test("a pending carrier search prices each pair from its projected launch position", () => {
  const s = M.create();
  M.start(s);
  const g = s.flights["yorktown-sbdscout-1"];
  Object.assign(s.bases.yorktown, { pos: point(200), route: [point(210)] });
  const order = search(point(150));
  assert.deepEqual(M.order(s, "us", [g.id], order), [g.id]);
  M.tick(s);
  const draft = M.searchPreview(s, g, g.order);
  const trip = M.flightEstimate(s, g, g.order);
  const x = 200 + g.until * 25 / 60;
  close(draft.center[0].x, x);
  close(trip.eta, g.until - s.time + (9 + x - 150) * 60 / 117);
  close(trip.fuelCost, (9 + x - 150) * 1.1);
  while (s.time < 8 && g.state !== "air") M.tick(s);
  assert.deepEqual(g.elements.map(e => e.count), [2, 2]);
  for (const [i, e] of g.elements.entries()) {
    close(M.distance(e.route[0], draft.tracks[i][0]), 0);
    assert.deepEqual(e.route[1], draft.tracks[i][1]);
    close(e.heading, draft.headings[i]);
  }
});

test("bevels retain both legs, and a second order redirects the existing pairs from their own positions", () => {
  const { s, g } = airborne();
  const plan = checkOrder(s, g, search(point(50), point(50), point(50, 150)));
  assert.deepEqual(plan.tracks[0].slice(1), [point(50, 110), point(60), point(60, 150)]);
  assert.deepEqual(plan.tracks[1], [point(103), point(50), point(50, 150)]);
  assert.deepEqual(plan.tracks[2].slice(1), [point(50, 90), point(40), point(40, 150)]);
  for (let i = 0; i < 12; i++) M.tick(s);
  const ids = g.elements.map(e => e.id);
  const positions = g.elements.map(e => e.pos);
  const next = checkOrder(s, g, search(point(180, 125)));
  assert.deepEqual(g.elements.map(e => e.id), ids);
  assert.deepEqual(next.starts, positions);
  assert.deepEqual(next.tracks[1], [point(180, 125)]);
  close(M.distance(next.center[0], next.tracks[0][0]), 10);
  close(M.distance(next.center[0], next.tracks[2][0]), 10);
});

test("fans, offsets and corridor edges stay inside the map while detection remains inside the envelope", () => {
  for (const x of [0, 385]) for (const y of [0, 280]) {
    const { s, g } = airborne();
    g.elements[0].pos = point(x || 1, y || 1);
    g.elements[0].heading = x ? 0 : Math.PI;
    const end = point(385 - x, y);
    const plan = checkOrder(s, g, search(end));
    assert.equal(plan.tracks[1][0].x, x);
    assert.deepEqual(plan.tracks[1].at(-1), end);
    assert.ok([...plan.tracks.flat(), ...plan.left, ...plan.right].every(M.inMap));
    assert.equal(M.searchPreview(s, g, search(point(-.01))), null);
    assert.equal(M.flightEstimate(s, g, search(point(-.01))), null);
    assert.deepEqual(M.order(s, "us", [id], search(point(386))), []);
  }
  const { s, g } = airborne();
  checkOrder(s, g, search(point(50)));
  const e = g.elements[0];
  e.pos = point(70, 110);
  e.level = 2;
  assert.equal(M.navalDetectionRadius(g, e), 14);
  const visible = y => M.scoutSeesContact(g, e, { live: true, pos: point(70, y) });
  assert.ok(visible(120));
  assert.equal(visible(120.001), false);
});

test("a replacement search excludes landed pairs from the centroid, estimate and order", () => {
  const { s, g } = airborne();
  checkOrder(s, g, search(point(50)));
  const [landed, first, second] = g.elements;
  Object.assign(landed, { status: "landed", pos: point(193, 140), landing: "midway", fuel: 0 });
  const before = structuredClone(landed);
  first.pos = point(95);
  second.pos = point(105);
  const order = search(point(150));
  const plan = M.searchPreview(s, g, order);
  assert.deepEqual(plan.center, [point(100), point(150)]);
  assert.deepEqual(plan.starts, [first.pos, second.pos]);
  const estimate = M.flightEstimate(s, g, order);
  close(estimate.eta, (Math.hypot(5, 9) + 50) * 60 / 98);
  assert.deepEqual(M.order(s, "us", [id], order), [id]);
  assert.deepEqual(landed, before);
  assert.deepEqual([first.route, second.route], plan.tracks);
  assert.deepEqual(M.flightEstimate(s, g, g.order), estimate);
});

test("opening patrols start dispersed without flying a fan or consuming the real waypoint", () => {
  for (const demo of [false, true]) {
    const s = M.create({ demo });
    M.start(s);
    for (const key of ["midway-pby-1", "midway-pby-2"]) {
      const g = s.flights[key];
      const { pos, aim } = M.patrolStart(g);
      const plan = M.searchPreview(s, g, g.order);
      assert.deepEqual(plan.center, [pos, aim]);
      assert.deepEqual(plan.starts, g.elements.map(e => e.pos));
      assert.deepEqual(plan.tracks, g.elements.map(e => e.route));
      for (const [i, e] of g.elements.entries()) {
        close(M.distance(pos, e.pos), demo ? 9 : i === 1 ? 0 : 10);
        assert.equal(e.route.length, 1);
        close(e.heading, plan.headings[i]);
        close(e.fuel, 673.05);
      }
    }
  }
});

test("the six-aircraft forecast prices the longest track and resumes from the remaining legs after reload", t => {
  const { s, g } = airborne();
  const order = search(point(50));
  const plan = checkOrder(s, g, order);
  const miles = 3 + Math.hypot(50 + 3 * Math.cos(.32), 10 + 3 * Math.sin(.32));
  const trip = M.flightEstimate(s, g, g.order);
  close(trip.eta, miles * 60 / 98);
  close(trip.fuelCost, miles * 1.1);
  for (let i = 0; i < 8; i++) M.tick(s);
  assert.deepEqual(g.elements[1].route, [point(50)]);
  assert.deepEqual(plan.tracks[1], [point(103), point(50)]);
  const remaining = M.flightEstimate(s, g, g.order);
  close(remaining.eta, M.distance(g.elements[0].pos, point(50, 110)) * 60 / 98);
  // An offline state round trip, never a 6/5 room writer.
  const fresh = createMapPreview(library).engine;
  const resumed = fresh.attachRandom(v8.deserialize(v8.serialize(save(s))));
  const copied = resumed.flights[id];
  assert.deepEqual(copied, g);
  assert.deepEqual(fresh.searchPreview(resumed, copied, copied.order), plan);
  assert.deepEqual(fresh.flightEstimate(resumed, copied, copied.order), remaining);
  const reached = new Set();
  while (s.time < 40 && g.elements.some(e => e.orbitSince == null)) {
    M.tick(s);
    fresh.tick(resumed);
    assert.deepEqual(copied.elements, g.elements);
    for (const [i, e] of g.elements.entries()) {
      if (M.distance(e.pos, plan.tracks[i].at(-1)) <= .3) reached.add(i);
    }
  }
  assert.equal(reached.size, 3);
  assert.deepEqual(save(resumed), save(s));
  close(s.time, trip.eta, .25);
  assert.equal(M.flightEstimate(s, g, g.order).eta, 0);
  t.diagnostic("Longest track " + miles + " NM, ETA " + trip.eta + ", fuel " + trip.fuelCost +
    ", orbit times " + g.elements.map(e => e.orbitSince).join(", "));
});

test("the estimate includes climbing past the fan and flying back to it at either power setting", t => {
  for (const level of [0, 1, 2]) for (const maxSpeed of [false, true]) {
    const { s, g } = airborne();
    M.setFlightProfile(s, "us", [id], { level });
    M.setFlightProfile(s, "us", [id], { maxSpeed });
    checkOrder(s, g, search(point(50)));
    const trip = M.flightEstimate(s, g, g.order);
    const outer = g.elements[0];
    while (s.time < 45 && M.distance(outer.pos, point(50, 110)) > .3) {
      M.tick(s);
      if (s.time === 1 && level) {
        const partial = M.flightEstimate(s, g, g.order);
        close(s.time + partial.eta, trip.eta);
        close(700 - outer.fuel + partial.fuelCost, trip.fuelCost);
      }
    }
    close(s.time, trip.eta, .25);
    close(700 - outer.fuel, trip.fuelCost, M.airPerformance(s, g, outer).rate * .25);
    t.diagnostic([level, maxSpeed ? "maximum" : "cruise", trip.eta, s.time, trip.fuelCost, 700 - outer.fuel].join(" "));
  }
});

test("a restricted seat computes the same advisory routes without the order or tick implementation", () => {
  const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
  const source = read("engine/modules/aeronaval/midway-engine.js")
    .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
  const client = runInNewContext([preview.clientScript, source, read("engine/modules/aeronaval/flight-operations.js"),
    read("interface/web/engine.js"), "Midway"].join("\n"));
  assert.equal(client.order, undefined);
  assert.equal(client.tick, undefined);
  const { s, g } = airborne();
  const seat = { time: 0, phase: "play", human: "us", intel: { us: {} },
    bases: { midway: s.bases.midway }, flights: { [id]: g } };
  const before = structuredClone(seat);
  const draft = { kind: "order", id, order: search(point(50)) };
  const plan = client.previewBoard(seat, draft);
  assert.deepEqual(structuredClone(plan), M.searchPreview(s, g, draft.order));
  assert.deepEqual(structuredClone(client.flightEstimate(seat, g, draft.order)), M.flightEstimate(s, g, draft.order));
  assert.equal(client.previewBoard({ ...seat, human: "jp" }, draft), null);
  assert.deepEqual(seat, before);
});

test("E01 retains the original routes, headings and medium-cruise minute estimate", () => {
  const e01 = createCatalog({ library }).main.current.engine;
  const { s, g } = airborne(6, e01);
  const order = search(point(50));
  const plan = e01.searchPreview(s, g, order);
  assert.equal(plan.headings, undefined);
  assert.deepEqual(plan.tracks, [[point(100, 110), point(50, 110)], [point(50)], [point(100, 90), point(50, 90)]]);
  close(e01.flightEstimate(s, g, order).eta, 50 * 60 / (105 * .75));
  assert.deepEqual(e01.order(s, "us", [id], order), [id]);
  assert.deepEqual(g.elements.map(e => e.heading), [0, 0, 0]);
  assert.deepEqual(g.elements.map(e => e.route), plan.tracks);
});
