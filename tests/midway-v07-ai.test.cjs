"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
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
const flights = s => Object.values(s.flights);
const point = x => ({ x, y: 140 });
const raid = ["akagi-val-1", "akagi-val-2", "kaga-val-1", "kaga-val-2", "soryu-kate-1", "hiryu-kate-1"];
const reserve = ["akagi-kate-1", "kaga-kate-1", "kaga-kate-2", "soryu-val-1", "soryu-val-2",
  "hiryu-val-1", "hiryu-val-2"];
const attacks = s => flights(s).filter(g => g.order?.kind === "attack");

function game(computerSide = "jp", seed = 1642, engine = M) {
  const s = engine.create({ human: computerSide === "us" ? "jp" : "us", computerSide });
  s.randomState = seed;
  engine.start(s);
  return s;
}

function advance(s, until) {
  while (s.time < until && s.phase === "play") M.tick(s);
  assert.equal(s.time, until);
}

function report(s, id, type, seen = s.time, x = 170) {
  s.intel.jp[id] = { id, kind: "naval", live: false, pos: point(x), unitType: type,
    source: "visual", seen, velocity: { x: 0, y: 0 } };
}

function checkpoint(s) {
  const room = { id: "c".repeat(24), state: structuredClone(snapshot(s)), history: [], hostSide: "us",
    mode: "ai", seats: { us: {} }, secret: "local", ready: {} };
  capture(room);
  return room;
}

test("all four Japanese plans keep seven groups in reserve, launch six and send scouts separately", () => {
  for (const [seed, plan] of [[7, "concentrated"], [28, "attack-reserve"], [1642, "divided"], [371, "search-first"]]) {
    const s = game("jp", seed);
    assert.equal(s.aiFormation, "jp-" + plan);
    for (let i = 1; i <= 32; i++) {
      M.tick(s);
      assert.deepEqual(attacks(s).map(g => g.id), raid);
      for (const g of attacks(s)) {
        assert.equal(g.order.target, "midway");
        assert.equal(g.state, s.time < 6.25 ? "launching" : "air");
      }
      assert.ok(reserve.every(id => s.flights[id].state === "ready" && !s.flights[id].order));
      assert.ok(flights(s).filter(g => g.side === "jp" && M.TYPES[g.type].scout)
        .every(g => g.order?.kind === "search" && g.navalReadyAt === undefined));
    }
    assert.equal(s.flights["soryu-kate-1"].payload, "bombs");
    assert.equal(s.flights["tone-e13a-2"].launchReadyAt, 30);
    assert.deepEqual(flights(s).filter(g => g.order?.kind === "escort").map(g => g.id),
      ["akagi-zero-1", "kaga-zero-1", "soryu-zero-1", "hiryu-zero-1"]);
  }
  const legacy = createCatalog({ library }).main.current.engine;
  const old = game("jp", 1642, legacy);
  legacy.tick(old);
  assert.equal(attacks(old).length, 13);
  assert.ok(flights(old).every(g => !Object.hasOwn(g, "navalReadyAt")));
});

test("the opening ceiling counts commitments, then assessed damage applies from exactly minute eight", () => {
  for (const [time, limit] of [[7.75, 6], [8, 2]]) {
    const s = game();
    s.time = time - .25;
    s.midwayIntel.installations = 7;
    // A detached section would otherwise allow a seventh commitment.
    const extra = structuredClone(s.flights["akagi-val-1"]);
    extra.id += "d1";
    extra.initial = extra.count = 1;
    s.flights["akagi-val-1"].initial--;
    s.flights["akagi-val-1"].count--;
    s.flights[extra.id] = extra;
    M.tick(s);
    assert.equal(attacks(s).length, limit);
    assert.ok(attacks(s).every(g => g.order.target === "midway"));
  }
  const s = game();
  s.midwayIntel.destroyed = true;
  M.tick(s);
  assert.deepEqual(attacks(s), []);
});

test("a report starts private preparation, survives recovery and reduces launch delay to one minute", () => {
  const s = game();
  report(s, "enterprise", undefined);
  advance(s, 8);
  const g = s.flights["akagi-kate-1"];
  assert.ok(reserve.every(id => s.flights[id].navalReadyAt === 6.25 && !s.flights[id].order));
  const room = checkpoint(s);
  for (const side of ["us", "jp"]) assert.doesNotMatch(JSON.stringify(visible(room, side)), /navalReadyAt|randomState/);
  const browser = fs.readFileSync(require.resolve("../engine/modules/aeronaval/midway-engine.js"), "utf8")
    .replaceAll("\r\n", "\n").replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
  assert.doesNotMatch(browser + preview.clientScript, /navalReadyAt|navalReserve|splitRaids/);
  for (const [id, value] of [[g.id, NaN], [g.id, -1], [g.id, 100], ["akagi-zero-2", 6.25]]) {
    const invalid = structuredClone(room);
    invalid.state.flights[id].navalReadyAt = value;
    assert.throws(() => restore(invalid), /inventory/);
  }
  restore(room);
  for (const state of [s, room.state]) {
    report(state, "enterprise", "carrier");
    const kate = state.flights[g.id];
    const command = { kind: "attack", target: "enterprise" };
    const estimate = M.flightEstimate(state, kate, command);
    assert.ok(estimate.returnMargin > 0);
    advance(state, 8.25);
    assert.equal(kate.launchReadyAt, 9.25);
    assert.equal(kate.navalReadyAt, undefined);
    assert.deepEqual(kate.order, command);
    advance(state, 9.25);
    assert.equal(kate.state, "air");
    assert.equal(kate.payload, "torpedo");
    assert.deepEqual(kate.elements[0].last, point(170));
    assert.equal(state.intel.jp.enterprise.live, false);
  }
  assert.deepEqual(snapshot(room.state), snapshot(s));
});

test("a remembered carrier qualifies at 16 minutes only, a cruiser never releases the reserve", () => {
  for (const [age, type, sent] of [[16, "carrier", true], [16.25, "carrier", false], [1, "cruiser", false]]) {
    const s = game();
    s.time = 20;
    s.midwayIntel.destroyed = true;
    report(s, "enterprise", type, 20.25 - age);
    // Keep naval strikes unlocked even in the cruiser-only case.
    report(s, "hornet", "carrier", 0);
    M.tick(s);
    const g = s.flights["akagi-kate-1"];
    assert.equal(g.order?.target, sent ? "enterprise" : undefined);
    assert.ok(M.contactFor(s, "jp", "enterprise"));
    if (sent) assert.equal(g.launchReadyAt, 26.25);
    if (type === "cruiser") {
      assert.ok(raid.some(id => s.flights[id].order?.target === "enterprise"));
      assert.ok(reserve.every(id => !s.flights[id].order));
    }
  }
  const s = game();
  report(s, "enterprise", undefined, .25);
  advance(s, 16.25);
  assert.equal(s.flights["akagi-kate-1"].navalReadyAt, 6.25);
  advance(s, 20.25);
  assert.equal(s.flights["akagi-kate-1"].navalReadyAt, undefined);
  advance(s, 30);
  assert.ok(M.contactFor(s, "jp", "enterprise"));
  M.tick(s);
  assert.equal(M.contactFor(s, "jp", "enterprise"), undefined);
});

test("a disabled deck loses preparation and a sunk report cancels a queued strike", () => {
  const s = game();
  const g = s.flights["akagi-kate-1"];
  report(s, "enterprise", undefined);
  M.tick(s);
  assert.equal(g.navalReadyAt, 6.25);
  s.bases.akagi.disabledUntil = 8.25;
  M.tick(s);
  assert.equal(g.navalReadyAt, undefined);
  report(s, "enterprise", "carrier");
  advance(s, 8);
  assert.equal(g.order, null);
  M.tick(s);
  assert.equal(g.launchReadyAt, 14.25);
  s.intel.jp.enterprise.sunk = true;
  advance(s, 14.25);
  assert.equal(g.state, "ready");
  assert.equal(g.order, null);
  assert.equal(g.sorties, 0);
});

function airborne(s, id, x, order, level = 0, engine = M) {
  const g = s.flights[id];
  const type = engine.TYPES[g.type];
  Object.assign(g, { state: "air", order, sorties: 1, armed: Boolean(type.strike), flightLevel: level });
  const e = { id: id + "-1-0", group: id, count: g.count, pos: point(x), status: "air", fuel: type.fuel,
    returning: order.kind === "return", level, levelTarget: level, levelChangeAt: null, route: [],
    ...(type.fighter && { ammo: engine.fighterAmmo }), ...order };
  g.elements = [e];
  return e;
}

test("a Val diverted to Soryu still flies the Akagi raid after actual landing and service", () => {
  const s = game();
  const g = s.flights["akagi-val-1"];
  s.nextAI = 60;
  s.bases.akagi.disabledUntil = 90;
  s.bases.soryu.pos = point(110);
  airborne(s, g.id, 110, { kind: "return" });
  M.tick(s);
  assert.deepEqual([g.state, g.base, g.home, g.origin], ["service", "soryu", "akagi", "akagi"]);
  advance(s, 60);
  assert.equal(g.order.target, "midway");
  advance(s, 66);
  assert.equal(g.state, "air");
  assert.equal(g.base, "soryu");
  assert.equal(s.flights["soryu-val-1"].state, "ready");
});

test("a holding reserve needs a live carrier to switch targets and otherwise withdraws", () => {
  for (const live of [false, true]) {
    const s = game();
    const id = "soryu-val-1";
    const e = airborne(s, id, 160, { kind: "orbit" });
    e.posOrder = e.pos;
    s.bases.enterprise.pos = point(live ? 165 : 260);
    report(s, "enterprise", "carrier", 0, 165);
    report(s, "hornet", "cruiser", 0, 163);
    // The full roster has no US cruiser. Model one on the same station.
    Object.assign(s.bases.hornet, { kind: "cruiser", pos: point(163) });
    M.tick(s);
    assert.equal(s.intel.jp.hornet.live, true);
    assert.equal(s.flights[id].order.kind, live ? "attack" : "return");
    assert.equal(e.target, live ? "enterprise" : null);
  }
});

// Keep the full scenario but isolate one interception pass from the opening patrols.
function encounter(engine = M) {
  const s = engine.create();
  s.phase = "play";
  s.randomState = 42;
  for (const g of flights(s)) g.order = null;
  return s;
}

for (const side of ["jp", "us"]) {
  test(side + " simultaneous interceptions expose the existing first-eligible escort dependency", () => {
    const jp = side === "jp";
    const bombers = jp ? ["akagi-val-1", "akagi-kate-1"] : ["enterprise-sbd-1", "enterprise-tbd-1"];
    const escorts = jp ? ["akagi-zero-1", "kaga-zero-1"] : ["enterprise-wildcat-1", "hornet-wildcat-1"];
    const fighters = jp ? ["enterprise-wildcat-1", "enterprise-wildcat-2"] : ["akagi-zero-1", "akagi-zero-2"];
    function intercept({ reverse, same, high, empty } = {}) {
      const s = encounter();
      const target = jp ? "enterprise" : "akagi";
      const pos = point(jp ? 225 : 75);
      s.intel[side][target] = { id: target, kind: "naval", live: false, pos, unitType: "carrier", seen: 0 };
      for (const [i, id] of bombers.entries()) {
        const e = airborne(s, id, 150 + 8 * i, { kind: "attack", target });
        e.last = pos;
        e.searchSince = null;
        s.flights[id].package = 1;
        if (s.flights[id].type === "kate") s.flights[id].payload = "torpedo";
      }
      const escort = { kind: "escort", escortPackage: 1 };
      const middle = airborne(s, escorts[0], 154, escort, high ? 1 : 0);
      if (empty) middle.ammo = 0;
      airborne(s, escorts[1], 146, escort);
      for (const [i, id] of fighters.entries()) {
        const victim = s.flights[bombers[same ? 0 : i]].elements[0];
        airborne(s, id, victim.pos.x, { kind: "intercept", target: victim.id });
      }
      if (reverse) {
        const entries = Object.entries(s.flights);
        const [i, j] = escorts.map(id => entries.findIndex(([key]) => key === id));
        [entries[i], entries[j]] = [entries[j], entries[i]];
        s.flights = Object.fromEntries(entries);
      }
      M.tick(s);
      return s.engagements.map(f => [f.d.group, f.escort?.group]);
    }
    const one = [[bombers[0], escorts[0]], [bombers[1], undefined]];
    assert.deepEqual(intercept(), one);
    assert.deepEqual(intercept({ reverse: true }), [[bombers[0], escorts[1]], [bombers[1], escorts[0]]]);
    assert.deepEqual(intercept({ same: true }), [one[0]]);
    for (const unavailable of [{ high: true }, { empty: true }]) {
      assert.deepEqual(intercept(unavailable), [[bombers[0], escorts[1]], [bombers[1], undefined]]);
    }
  });
}

test("Zero versus Catalina requires matching altitude and applies the 0.6 factor and cap with limited ammo", () => {
  for (const [count, ammo] of [[6, 1.5], [2, 10]]) {
    const s = encounter();
    const pby = airborne(s, "midway-pby-1", 151, { kind: "orbit" }, 1);
    pby.count = s.flights[pby.group].count = count;
    pby.posOrder = pby.pos;
    const zero = airborne(s, "akagi-zero-1", 150, { kind: "intercept", target: pby.id });
    zero.ammo = ammo;
    M.tick(s);
    assert.equal(s.engagements.length, 0);
    assert.equal(zero.levelTarget, 1);
    zero.pos = { ...pby.pos };
    zero.level = 1;
    zero.levelChangeAt = null;
    M.tick(s);
    const [fight] = s.engagements;
    assert.equal(fight.d, pby);
    const duration = Math.min(6, ammo);
    assert.equal(fight.until - s.time, duration);
    const expected = Math.min(zero.count * 1.3 * .48 * .93 * .6 * duration / 6, count * .6);
    advance(s, fight.until);
    const i = s.audit.findIndex(entry => entry.kind === "airCombat");
    assert.ok(i >= 0 && Math.abs(s.audit[i + 1].expected - expected) < 1e-10);
    assert.equal(zero.ammo, ammo - duration);
    if (!zero.ammo) assert.equal(zero.returning, true);
  }
});

test("an armed patrol interceptor orbits after destroying its target only under rules 5", () => {
  const legacy = createCatalog({ library }).main.current.engine;
  for (const [engine, count, ammo, mission] of [
    [M, 1, 10, "orbit"], [M, 6, 10, "intercept"], [M, 1, 6, "return"], [M, 6, 6, "return"],
    [legacy, 1, 10, "patrol"]
  ]) {
    const s = encounter(engine);
    const pby = airborne(s, "midway-pby-1", 151, { kind: "orbit" }, 0, engine);
    pby.count = s.flights[pby.group].count = count;
    pby.posOrder = pby.pos;
    const order = { kind: "intercept", target: pby.id };
    const zero = airborne(s, "kaga-zero-2", 150, order, 0, engine);
    zero.patrolReturn = true;
    zero.ammo = ammo;
    engine.tick(s);
    assert.equal(zero.engagement.d, pby);
    assert.equal(zero.engagement.until, s.time + 6);
    for (let step = 0; step < 24; step++) engine.tick(s);
    assert.equal(pby.status, count === 1 ? "lost" : "air");
    assert.equal(zero.ammo, ammo - 6);
    assert.equal(zero.kind, mission);
    assert.equal(zero.returning, mission === "return");
    assert.equal(zero.target, mission === "intercept" ? pby.id : null);
    assert.equal(zero.patrolReturn, mission === "intercept");
    assert.deepEqual(s.flights[zero.group].order, mission === "intercept" || mission === "patrol"
      ? { kind: "intercept", target: pby.id } : { kind: mission });
  }
});

function diversion(engine = M) {
  const s = encounter(engine);
  s.computerSide = "jp";
  s.nextAI = 60;
  const pby = airborne(s, "midway-pby-1", 154, { kind: "orbit" }, 0, engine);
  pby.posOrder = pby.pos;
  const zero = airborne(s, "kaga-zero-2", 150, { kind: "patrol", pos: point(150) }, 0, engine);
  zero.posOrder = zero.pos;
  engine.tick(s);
  assert.deepEqual(engine.order(s, "jp", [zero.group], { kind: "intercept", target: pby.id }), [zero.group]);
  assert.equal(zero.beforeScout.order.kind, "patrol");
  engine.tick(s);
  assert.equal(zero.scoutPursuitSince, s.time);
  return { s, zero, pby };
}

function engageScout(engine = M) {
  const { s, zero, pby } = diversion(engine);
  zero.pos = point(150);
  pby.pos = point(152.5);
  pby.motion = { x: 2, y: 0 };
  const entryFuel = [zero.fuel, pby.fuel];
  engine.tick(s);
  assert.equal(zero.engagement.d, pby);
  return { s, zero, pby, entryFuel };
}

test("v.07 moves on each flight turn and charges combat fuel once through exit", () => {
  const { s, zero, pby, entryFuel } = engageScout();
  const until = zero.engagement.until;
  const rate = e => M.flightPerformance(s.flights[e.group], e.level, false, true).rate;
  function checkFuel(minutes) {
    // The Zero met the scout during its approach. The PBY was already
    // engaged on its turn and did not fly a separate approach leg.
    assert.ok(Math.abs(entryFuel[0] - zero.fuel - (.25 + minutes) * rate(zero)) < 1e-9);
    assert.ok(Math.abs(entryFuel[1] - pby.fuel - minutes * rate(pby)) < 1e-9);
    assert.equal(zero.ammo, M.fighterAmmo - minutes);
  }
  checkFuel(0);
  assert.deepEqual([zero.pos, pby.pos], [point(150), point(153)]);
  M.tick(s);
  checkFuel(.25);
  assert.deepEqual([zero.pos, pby.pos], [point(150.5), point(153.5)]);
  assert.deepEqual(zero.motion, { x: 2, y: 0 });
  assert.equal(zero.heading, 0);
  advance(s, until - .25);
  checkFuel(5.75);
  const positions = [zero.pos, pby.pos];
  M.tick(s);
  checkFuel(6);
  assert.deepEqual([zero.pos, pby.pos], positions);
  assert.ok(!zero.engagement && !pby.engagement);
  assert.equal(pby.status, "air");
  assert.deepEqual([zero.kind, zero.target, zero.returning], ["intercept", pby.id, false]);
  assert.equal(zero.beforeScout, undefined);
  assert.equal(zero.scoutPursuitSince, null);
  assert.equal(zero.automaticIntercept, false);
  assert.equal(zero.fought.has(pby.id), false);
  // Losing sight after combat leaves the last sighting to investigate.
  pby.pos = point(245);
  M.tick(s);
  assert.equal(s.intel.jp[pby.id].live, false);
  assert.deepEqual([zero.kind, zero.target, zero.last], ["intercept", pby.id, positions[1]]);
});

test("v.07 checks recovery reserve before a further combat drift", () => {
  for (const extra of [0, .001]) {
    const { s, zero, pby } = engageScout();
    const g = s.flights[pby.group];
    const reserve = M.withReserve(M.flightRendezvous(s, g, pby, s.bases.midway));
    pby.fuel = reserve + M.flightPerformance(g, pby.level, false, true).rate * .25 + extra;
    M.tick(s);
    assert.ok(Math.abs(pby.fuel - reserve - extra) < 1e-9);
    assert.equal(pby.returning, extra === 0);
    assert.equal(Boolean(pby.engagement), extra > 0);
    assert.equal(Boolean(zero.engagement), extra > 0);
    assert.equal(zero.ammo, M.fighterAmmo - .25);
    assert.deepEqual(pby.pos, point(extra ? 153.5 : 153));
    assert.deepEqual(zero.pos, point(extra ? 150.5 : 150));
  }
});

test("a scout diversion without combat ends at six minutes or on lost contact", () => {
  for (const loseContact of [false, true]) {
    const { s, zero, pby } = diversion();
    const started = zero.scoutPursuitSince;
    // Keep visual contact outside interception range until the boundary.
    const steps = loseContact ? 1 : 23;
    for (let i = 0; i < steps; i++) {
      pby.pos = { x: zero.pos.x + 4, y: zero.pos.y };
      M.tick(s);
      assert.ok(!zero.engagement);
    }
    assert.equal(zero.kind, "intercept");
    assert.equal(zero.scoutPursuitSince, started);
    pby.pos = loseContact ? point(245) : { x: zero.pos.x + 4, y: zero.pos.y };
    M.tick(s);
    assert.equal(s.time - started, loseContact ? .5 : 6);
    assert.equal(s.intel.jp[pby.id].live, !loseContact);
    assert.equal(zero.kind, "patrol");
    assert.equal(zero.beforeScout, undefined);
    assert.equal(Boolean(zero.fought?.has(pby.id)), !loseContact);
    assert.deepEqual(s.flights[zero.group].order, { kind: "patrol", pos: point(150) });
    assert.equal(s.audit.some(a => a.kind === "airCombat"), false);
  }
});

test("E01 retains resolution drift, the saved patrol and the original pursuit timer", () => {
  const legacy = createCatalog({ library }).main.current.engine;
  const { s, zero, pby } = engageScout(legacy);
  const started = zero.scoutPursuitSince;
  assert.deepEqual([zero.pos, pby.pos], [point(150), point(152.5)]);
  for (let step = 0; step < 24; step++) legacy.tick(s);
  assert.deepEqual([zero.pos, pby.pos], [point(162), point(164.5)]);
  assert.equal(zero.engagement.d, pby);
  assert.equal(zero.beforeScout.order.kind, "patrol");
  assert.equal(zero.scoutPursuitSince, started);
});

test("only older rules start a scout timer for a direct interception without a saved order", () => {
  const legacy = createCatalog({ library }).main.current.engine;
  for (const engine of [M, legacy]) {
    const state = encounter(engine);
    state.computerSide = "jp";
    state.nextAI = 60;
    const scout = airborne(state, "midway-pby-1", 154, { kind: "orbit" }, 0, engine);
    scout.posOrder = scout.pos;
    const fighter = airborne(state, "kaga-zero-2", 150, { kind: "intercept", target: scout.id }, 0, engine);
    engine.tick(state);
    assert.equal(fighter.kind, "intercept");
    assert.equal(fighter.scoutPursuitSince, engine === M ? undefined : state.time);
  }
});

test("Kate cannot swap loads in flight or drop a torpedo without a live, low approach", () => {
  const s = encounter();
  const kate = "akagi-kate-1", bombs = "soryu-kate-1";
  const ship = { kind: "attack", target: "enterprise" };
  const land = { kind: "attack", target: "midway" };
  const e = airborne(s, kate, 150, ship, 2);
  airborne(s, bombs, 95, land);
  s.flights[kate].payload = "torpedo";
  s.flights[bombs].payload = "bombs";
  report(s, ship.target, "carrier", 0, 150);
  e.last = point(150);
  assert.deepEqual(M.order(s, "jp", [kate], land), []);
  assert.deepEqual(M.order(s, "jp", [bombs], ship), []);
  M.tick(s);
  assert.equal(s.intel.jp.enterprise.live, false);
  s.bases.enterprise.pos = { ...e.pos };
  M.tick(s);
  assert.ok(s.intel.jp.enterprise.live && e.level > 0);
  assert.ok(!s.audit.some(x => x.waveAA || x.kind === "strike"));
  advance(s, 6);
  const hits = s.audit.filter(x => x.kind === "strike" && x.unit === kate);
  assert.deepEqual(hits.map(x => [x.target, x.payload, x.level]), [["enterprise", "torpedo", 0]]);
});
