"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const M = preview.engine;
const id = "yorktown-sbd-2";
const point = (x, y = 140) => ({ x, y });
const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, x + " differs from " + y);
const snapshot = ({ rng, ...state }) => state;

function passiveJapan(seed, until) {
  const s = M.create({ human: "jp", computerSide: "us" });
  s.randomState = seed;
  assert.ok(M.start(s));
  while (s.time < until && s.phase === "play") M.tick(s);
  assert.equal(s.time, until);
  return s;
}

function hold(s, id, wave) {
  const g = s.flights[id];
  const { x, y } = s.bases.midway.pos;
  const e = { id: id + "-2", group: id, count: g.count, status: "air", kind: "orbit",
    pos: point(x - 30, y), posOrder: point(x - 30, y), heading: Math.PI, fuel: 60, route: [],
    level: 0, levelTarget: 0, levelChangeAt: null, returning: false, landing: null };
  Object.assign(g, { state: "air", armed: true, base: "midway", sorties: 2,
    package: wave, order: { kind: "orbit" }, elements: [e] });
  return { s, g, e };
}

function holding(engine = M) {
  const s = engine.create();
  s.phase = "play";
  s.randomState = 7;
  for (const g of Object.values(s.flights)) g.order = null;
  return hold(s, id, s.nextWave.us++);
}

test("a diverted strike needs strictly more than the launch field's recovery cost and reserve", () => {
  for (const margin of [-.001, 0, .001]) {
    const { s, g, e } = holding();
    const leg = M.flightRendezvous(s, g, e, s.bases.midway);
    close(M.withReserve(leg), (30 + 5 * 113 / 60) * 1.1);
    e.fuel = M.withReserve(leg) + margin;
    M.tick(s);
    assert.equal(e.returning, margin <= 0);
    assert.equal(e.landing, margin <= 0 ? "midway" : null);
    assert.equal(g.home, "yorktown");
    // Flying away during the hold consumes the remaining margin.
    M.tick(s);
    assert.ok(e.returning);
    assert.equal(e.landing, "midway");
  }
});

test("only an armed, unspent wave on hold can use its own departure field", () => {
  for (const change of [
    ({ g }) => { g.base = g.home; },
    ({ g }) => { g.package = null; },
    ({ g }) => { g.armed = false; },
    ({ g }) => { g.spent = true; },
    ({ e }) => { e.spent = true; },
    ({ e }) => { e.returning = true; },
    ({ s }) => { s.bases.midway.hp = 0; },
    ({ s }) => { s.bases.midway.runways.fill(0); s.bases.midway.runwayRepairAt = 90; }
  ]) {
    const f = holding();
    change(f);
    M.tick(f.s);
    assert.ok(f.e.returning, change.toString());
  }
  const legacy = createCatalog({ library }).main.current.engine;
  const { s, e } = holding(legacy);
  legacy.tick(s);
  assert.ok(e.returning);
  assert.equal(e.landing, "midway");
});

test("a nearer third field cannot substitute for a full, closed or incompatible departure deck", () => {
  for (const condition of ["fits", "short", "closed", "incompatible"]) {
    const { s, g, e } = holding();
    const deck = s.bases.hornet;
    deck.pos = point(200);
    g.base = deck.id;
    const space = M.carrierCapacity(deck) - M.aboard(s, deck);
    assert.equal(space, 9);
    g.count = e.count = condition === "short" ? space + 1 : space;
    if (condition === "closed") deck.disabledUntil = 20;
    if (condition === "incompatible") deck.side = "jp";
    M.tick(s);
    assert.equal(e.returning, condition !== "fits", condition);
    if (condition !== "fits") assert.equal(e.landing, "midway");
  }
});

test("a return order still prefers the assigned carrier whenever it is reachable", () => {
  const { s, g, e } = holding();
  s.bases.yorktown.pos = point(110);
  const home = M.flightRendezvous(s, g, e, s.bases.yorktown);
  assert.ok(home.fuelCost < e.fuel && e.fuel < M.withReserve(home));
  M.tick(s);
  assert.equal(e.returning, false);
  assert.deepEqual(M.order(s, "us", [id], { kind: "return" }), [id]);
  const start = e.pos.x;
  M.tick(s);
  assert.deepEqual([g.origin, g.home, g.base, e.landing], ["yorktown", "yorktown", "midway", "yorktown"]);
  assert.ok(e.pos.x < start);
});

test("the pending wave stays together and turns toward a live replacement or back to Midway", () => {
  for (const live of [false, true]) {
    const { s, g } = holding();
    const wave = g.package;
    const peer = hold(s, "yorktown-sbd-1", wave).g;
    Object.assign(s, { human: "jp", computerSide: "us", nextAI: .5 });
    if (live) s.bases.kaga.pos = point(156);
    M.tick(s);
    assert.deepEqual(M.waveGroups(s, "us", wave).map(unit => unit.id).sort(), [peer.id, g.id]);
    assert.ok(M.validOrder(s, s.flights["yorktown-wildcat-1"], { kind: "escort", escortPackage: wave }));
    const before = g.elements[0].pos.x;
    M.tick(s);
    for (const member of [g, peer]) {
      const [e] = member.elements;
      assert.equal(member.package, wave);
      assert.equal(member.order.kind, live ? "attack" : "return");
      assert.equal(e.target, live ? "kaga" : null);
      assert.equal(e.returning, !live);
      assert.equal(e.landing, live ? null : "midway");
      close(e.pos.x - before, (live ? -1 : 1) * 113 / 240);
      close(e.pos.y, 140);
    }
  }
});

test("seed 7 holds after Soryu sinks and resumes the same decision from a private checkpoint", () => {
  const s = passiveJapan(7, 393.75);
  const g = s.flights[id], [e] = g.elements;
  assert.deepEqual([g.base, g.home, g.sorties, e.target, g.count], ["midway", "yorktown", 2, "soryu", 14]);
  const wave = g.package;
  for (let i = 0; i < 9; i++) {
    M.tick(s);
    assert.equal(s.bases.soryu.hp, 0);
    assert.deepEqual([g.order.kind, g.count, g.spent, e.kind, e.returning, e.landing],
      ["orbit", 12, false, "orbit", false, null]);
    assert.deepEqual(M.waveGroups(s, "us", wave).map(unit => unit.id), [id]);
  }
  assert.equal(s.time, 396);
  close(e.pos.x, 64.21974973575217);
  close(e.pos.y, 72.4688805834463);
  close(e.fuel, 238.41);

  const ops = serverOperations();
  const visible = ops.visible(() => preview, projectCounters, projectClassifications, createHmac);
  const room = { id: "c".repeat(24), state: structuredClone(snapshot(s)), history: [], hostSide: "jp",
    mode: "ai", seats: { jp: {} }, secret: "local", ready: {} };
  ops.capture(() => preview)(room);
  assert.equal(visible(room, "us").flights[id].elements[0].returning, false);
  assert.doesNotMatch(JSON.stringify(visible(room, "jp")), /yorktown-sbd-2|randomState|evStrikeHolding/);
  createRecovery(preview.scenario, M)(room);
  M.tick(s);
  M.tick(room.state);
  assert.deepEqual(snapshot(room.state), snapshot(s));
  assert.equal(s.time, 396.25);
  assert.deepEqual([g.order.kind, g.home, e.returning, e.landing], ["return", "yorktown", true, "midway"]);
  close(e.pos.x, 64.6363783863997);
  close(e.pos.y, 72.68820818143024);
  close(e.fuel, 237.89208333332954);
});

test("seed 1642 keeps the original SBD recovery destinations after launching from Midway", () => {
  const s = passiveJapan(1642, 340.25);
  for (const carrier of ["enterprise", "hornet", "yorktown"]) {
    for (const number of [1, 2]) {
      const g = s.flights[carrier + "-sbd-" + number];
      const [e] = g.elements;
      assert.deepEqual([g.origin, g.home, g.base, g.sorties], [carrier, carrier, "midway", 2]);
      assert.ok(e.returning);
      assert.equal(e.landing, carrier === "hornet" ? "midway" : carrier);
    }
  }
});
