"use strict";

const assert = require("node:assert/strict");
const v8 = require("node:v8");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const catalog = createCatalog({ library });
const { engine, format } = catalog.main.current;
assert.ok(engine.draftMissions, "Use the scenario 4 Library for this suite");

const point = (x, y) => ({ x, y });
const offset = (p, x, y = 0) => point(p.x + x, p.y + y);
const air = g => g.elements.find(e => e.status === "air");
const order = (game, g, command) => assert.deepEqual(engine.order(game, g.side, [g.id], command), [g.id]);
const plain = ({ rng, ...state }) => state;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " differs from " + b);

function start(human = "us") {
  const game = engine.create({ human, computerSide: null });
  game.randomState = 253;
  assert.ok(engine.start(game));
  return game;
}

function tickUntil(game, condition, limit = 120) {
  const deadline = game.time + limit;
  while (!condition() && game.time < deadline && game.phase === "play") engine.tick(game);
  assert.ok(condition(), "Condition not reached by minute " + game.time);
}

function relocate(g, pos, level = 0) {
  Object.assign(air(g), { pos, level, levelTarget: level, levelChangeAt: null, motion: point(0, 0) });
  g.flightLevel = level;
}

function reveal(game, side, base) {
  game.intel[side][base.id] = { id: base.id, kind: "naval", live: true, source: "visual", pos: { ...base.pos },
    unitType: base.kind, seen: game.time, velocity: point(0, 0) };
}

function roomFor(state) {
  return { id: "mission-rehearsal", hostSide: state.human, mode: "pvp", seats: { us: {}, jp: {} },
    activeAt: Date.now(), ...format.metadata, state, history: [] };
}

const operations = serverOperations();
const capture = operations.capture(catalog.context);
function recover(room) {
  const restored = v8.deserialize(v8.serialize({ ...room, state: plain(room.state) }));
  catalog.recover(restored, room.id);
  return restored;
}

test("A Zero needs matching altitude and spends at most its remaining ammunition against a Catalina", () => {
  const game = start();
  const zero = game.flights["akagi-zero-1"];
  const pby = game.flights["midway-pby-1"];
  order(game, zero, { kind: "patrol", pos: game.bases.akagi.pos });
  tickUntil(game, () => air(zero));
  assert.equal(air(zero).ammo, 10);
  const position = offset(game.bases.akagi.pos, 3);
  relocate(zero, position);
  const target = air(pby);
  Object.assign(target, { pos: offset(position, 1), level: 1, levelTarget: 1, levelChangeAt: null,
    kind: "orbit", posOrder: offset(position, 1), orbitSince: game.time, orbitBearing: 0 });
  pby.flightLevel = 1;
  engine.tick(game);
  order(game, zero, { kind: "intercept", target: target.id });
  engine.tick(game);
  assert.equal(game.engagements.length, 0);
  assert.equal(air(zero).levelTarget, 1);
  relocate(zero, target.pos, 1);
  air(zero).count = zero.count = 120;
  air(zero).ammo = 1.5;
  tickUntil(game, () => air(zero).engagement, 2);
  const engagement = air(zero).engagement;
  near(engagement.until - game.time, 1.5);

  engine.tick(game);
  near(air(zero).ammo, 1.25);
  const room = roomFor(game);
  capture(room);
  const restored = recover(room);
  while (game.time < engagement.until) {
    engine.tick(game);
    engine.tick(restored.state);
  }
  assert.deepEqual(plain(restored.state), plain(game));
  assert.equal(air(zero).ammo, 0);
  assert.equal(air(zero).returning, true);
  const combat = game.audit.findIndex(event => event.kind === "airCombat");
  near(game.audit[combat + 1].expected, 1.2);
  assert.deepEqual(engine.order(game, "jp", [zero.id], { kind: "intercept", target: target.id }), []);
  capture(room);
  capture(restored);
  assert.equal(room.history[0].flights.find(g => g.id === zero.id).airborne[0].ammo, 1.25);
  while (game.phase === "play") {
    engine.tick(game);
    engine.tick(restored.state);
    if (game.time % 1 === 0 || game.phase === "end") {
      capture(room);
      capture(restored);
    }
  }
  assert.equal(game.time, 420);
  assert.deepEqual(game.results, restored.state.results);
  assert.deepEqual(replayPayload(operations, catalog, restored).frames, replayPayload(operations, catalog, room).frames);
});

for (const side of ["us", "jp"]) {
  const us = side === "us";
  const enemy = us ? "jp" : "us";
  test(side + " interception uses only eligible escorts at the defender's level", () => {
    const game = start(enemy);
    const fighter = game.flights[us ? "enterprise-wildcat-1" : "akagi-zero-1"];
    const escort = game.flights[us ? "akagi-zero-2" : "enterprise-wildcat-2"];
    const wing = game.flights[us ? "kaga-zero-1" : "hornet-wildcat-1"];
    const bomber = game.flights[us ? "akagi-val-1" : "yorktown-sbd-1"];
    const target = game.bases[us ? "enterprise" : "akagi"];
    reveal(game, enemy, target);
    order(game, bomber, { kind: "attack", target: target.id });
    order(game, escort, { kind: "escort", target: bomber.id });
    order(game, wing, { kind: "escort", target: bomber.id });
    order(game, fighter, { kind: "patrol", pos: game.bases[fighter.base].pos });
    tickUntil(game, () => [fighter, escort, wing, bomber].every(air));
    const pos = offset(game.bases[fighter.base].pos, 4, 3);
    relocate(fighter, pos);
    relocate(bomber, offset(pos, 1));
    relocate(escort, offset(pos, 1), 2);
    relocate(wing, offset(pos, 1));
    air(wing).ammo = 2;
    engine.tick(game);
    order(game, fighter, { kind: "intercept", target: air(bomber).id });
    tickUntil(game, () => air(fighter).engagement, 2);
    assert.equal(air(fighter).engagement.escort, air(wing));
    near(air(fighter).engagement.until - game.time, 2);
    engine.tick(game);
    near(air(wing).ammo, 1.75);
    near(air(escort).ammo, 10);
  });

  test(side + " diverts without changing its carrier assignment and completes a later transfer", () => {
    const game = start(side);
    const g = game.flights[us ? "yorktown-wildcat-1" : "akagi-zero-1"];
    const home = game.bases[g.home];
    const refuge = game.bases[us ? "enterprise" : "kaga"];
    const destination = game.bases[us ? "hornet" : "hiryu"];
    home.pos = point(110, 75);
    refuge.pos = point(115, 75);
    destination.pos = point(130, 75);
    order(game, g, { kind: "patrol", pos: home.pos });
    tickUntil(game, () => air(g));
    air(g).ammo = 4;
    home.disabledUntil = game.time + 30;
    order(game, g, { kind: "return" });
    tickUntil(game, () => g.state === "service");
    assert.equal(g.home, home.id);
    assert.equal(g.base, refuge.id);
    assert.equal(g.serviceAmmo, 4);

    refuge.deck = 50;
    refuge.disabledUntil = game.time + 4;
    const remaining = g.serviceRemaining;
    const room = roomFor(game);
    capture(room);
    const resumed = recover(room);
    const reopen = refuge.disabledUntil;
    tickUntil(game, () => game.time === reopen);
    near(g.serviceRemaining, remaining);
    assert.equal(g.state, "service");
    engine.tick(game);
    assert.ok(remaining - g.serviceRemaining > 0 && remaining - g.serviceRemaining < .25);
    tickUntil(game, () => g.state === "ready");
    tickUntil(resumed.state, () => resumed.state.time === game.time);
    assert.deepEqual(plain(resumed.state), plain(game));

    order(game, g, { kind: "transfer", target: destination.id });
    assert.equal(g.home, home.id);
    tickUntil(game, () => air(g));
    assert.equal(air(g).ammo, 10);
    assert.equal(g.home, home.id);
    tickUntil(game, () => g.state === "service");
    assert.equal(g.base, destination.id);
    assert.equal(g.home, destination.id);
  });
}

test("Kate retains its load and a torpedo strike waits for low altitude after recovery", () => {
  const game = start("jp");
  const kate = game.flights["akagi-kate-1"];
  const bombs = game.flights["kaga-kate-1"];
  assert.ok(bombs);
  const target = game.bases.yorktown;
  game.bases.akagi.pos = point(102, 120);
  target.pos = point(111, 120);
  reveal(game, "jp", target);
  order(game, kate, { kind: "attack", target: target.id });
  order(game, bombs, { kind: "attack", target: "midway" });
  tickUntil(game, () => air(kate) && air(bombs));
  assert.equal(kate.payload, "torpedo");
  assert.equal(bombs.payload, "bombs");
  assert.deepEqual(engine.order(game, "jp", [kate.id], { kind: "attack", target: "midway" }), []);
  reveal(game, "jp", target);
  assert.deepEqual(engine.order(game, "jp", [bombs.id], { kind: "attack", target: target.id }), []);
  relocate(kate, offset(target.pos, -4), 2);
  const before = engine.flightEstimate(game, kate, kate.order);
  assert.ok(before.eta >= 2 && before.eta < 4);
  tickUntil(game, () => air(kate).levelTarget === 0, 4);
  assert.ok(air(kate).level > 0);
  const room = roomFor(game);
  capture(room);
  const resumed = recover(room);
  assert.equal(resumed.state.flights[kate.id].payload, "torpedo");
  assert.equal(room.history.at(-1).flights.find(g => g.id === kate.id).payload, "torpedo");
  tickUntil(game, () => kate.spent, 10);
  tickUntil(resumed.state, () => resumed.state.time === game.time, 10);
  assert.deepEqual(plain(resumed.state), plain(game));
  const strike = game.audit.find(e => e.kind === "strike" && e.unit === kate.id);
  assert.deepEqual({ target: strike.target, payload: strike.payload, level: strike.level },
    { target: target.id, payload: "torpedo", level: 0 });
});

test("An attack wave rejects incompatible retargeting and withdraws with its escort through both waypoints", () => {
  const game = start("us");
  const [kate, val, zero] = ["akagi-kate-1", "akagi-val-1", "akagi-zero-1"].map(id => game.flights[id]);
  const ids = [kate.id, val.id, zero.id];
  game.bases.akagi.pos = point(90, 90);
  const target = game.bases.yorktown;
  target.pos = point(120, 90);
  reveal(game, "jp", target);
  assert.deepEqual(engine.order(game, "jp", ids, { kind: "attack", target: target.id }), ids);
  const wave = kate.package;
  tickUntil(game, () => [kate, val, zero].every(air));
  assert.equal(zero.order.escortPackage, wave);
  assert.deepEqual(engine.retargetWave(game, "jp", kate.id, "midway"), []);
  assert.equal(val.order.target, target.id);
  const route = [point(98, 91), point(99, 94)];
  relocate(val, point(95, 92));
  assert.deepEqual(engine.returnWave(game, "us", wave, route), []);
  assert.deepEqual(engine.returnWave(game, "jp", wave, route).toSorted(), ids.toSorted());
  tickUntil(game, () => [kate, val, zero].every(g => engine.distance(air(g).pos, route[0]) < .5), 15);
  assert.equal(kate.package, wave);
  const room = roomFor(game);
  capture(room);
  const resumed = recover(room);
  tickUntil(game, () => kate.package == null, 15);
  tickUntil(resumed.state, () => resumed.state.time === game.time, 15);
  assert.deepEqual(plain(resumed.state), plain(game));
  for (const g of [kate, val, zero]) {
    assert.equal(g.package, null);
    assert.deepEqual(air(g).pos, route[1]);
  }
});

test("Without a withdrawal route a navigation wave returns to the original meeting point", () => {
  const game = start();
  const [fighter, scout] = ["enterprise-wildcat-1", "enterprise-sbdscout-1"].map(id => game.flights[id]);
  const origin = game.bases.enterprise.pos;
  const meeting = offset(origin, -6);
  const end = offset(origin, -12);
  const ids = [fighter.id, scout.id];
  assert.deepEqual(engine.order(game, "us", ids, { kind: "route", route: [meeting, end] }), ids);
  tickUntil(game, () => air(fighter) && engine.distance(air(fighter).pos, end) === 0);
  assert.deepEqual(engine.returnWave(game, "us", fighter.package), ids);
  tickUntil(game, () => fighter.package == null);
  assert.deepEqual(air(fighter).pos, meeting);
  assert.deepEqual(air(scout).pos, meeting);
});


test("Carrier landings take precedence and a single prioritized launch uses the next opportunity", () => {
  for (const manual of [false, true]) {
    const game = start();
    const [inbound, outbound] = ["enterprise-wildcat-1", "enterprise-wildcat-2"].map(id => game.flights[id]);
    const deck = game.bases.enterprise;
    order(game, inbound, { kind: "patrol", pos: deck.pos });
    tickUntil(game, () => air(inbound));
    order(game, outbound, { kind: "patrol", pos: deck.pos });
    tickUntil(game, () => outbound.state === "launching");
    tickUntil(game, () => game.time === outbound.until - .25);
    relocate(inbound, deck.pos);
    order(game, inbound, { kind: "return" });
    assert.equal(engine.setLaunchPriority(game, "jp", outbound.id), false);
    if (manual) assert.equal(engine.setLaunchPriority(game, "us", outbound.id), true);
    engine.tick(game);
    assert.equal(inbound.state, manual ? "air" : "service");
    assert.equal(outbound.state, manual ? "air" : "launching");
    engine.tick(game);
    assert.equal(inbound.state, "service");
    assert.equal(outbound.state, "air");
    assert.equal(outbound.launchPriority, undefined);
  }
});

test("Route load belongs only to grounded strike Kates and remains fixed after launch", () => {
  for (const payload of ["bombs", "torpedo"]) {
    const game = start("jp");
    const kate = game.flights["akagi-kate-1"];
    const zero = game.flights["akagi-zero-1"];
    const ship = game.bases.yorktown;
    const ids = [kate.id, zero.id];
    const mission = { kind: "route", route: [point(98, 110)], payload };
    assert.deepEqual(engine.order(game, "jp", [kate.id], mission), []);
    reveal(game, "jp", ship);
    assert.deepEqual(engine.order(game, "jp", ids, { ...mission, payload: "other" }), []);
    assert.deepEqual(engine.order(game, "jp", ids, mission), ids);
    assert.equal(zero.order.payload, undefined);
    const room = roomFor(game);
    capture(room);
    const saved = recover(room);
    assert.equal(saved.state.flights[kate.id].order.payload, payload);
    tickUntil(game, () => air(kate));
    assert.equal(kate.payload, payload);
    assert.deepEqual(engine.order(game, "jp", [kate.id], mission), []);
    order(game, kate, { kind: "route", route: [point(99, 110)] });
    reveal(game, "jp", ship);
    assert.equal(engine.validOrder(game, kate, { kind: "attack", target: ship.id }), payload === "torpedo");
    assert.equal(engine.validOrder(game, kate, { kind: "attack", target: "midway" }), payload === "bombs");
    assert.equal(kate.payload, payload);
  }
});

test("Strike approach survives recovery, consumes each leg once and leaves the target as the final leg", () => {
  const game = start("jp");
  game.bases.akagi.pos = point(110, 100);
  const val = game.flights["akagi-val-1"];
  const route = [point(110, 110), point(120, 110)];
  const direct = { kind: "attack", target: "midway" };
  const attack = { ...direct, route };
  const straight = engine.flightEstimate(game, val, direct);
  const detour = engine.flightEstimate(game, val, attack);
  assert.ok(detour.eta > straight.eta && detour.returnMargin < straight.returnMargin);
  order(game, val, attack);
  tickUntil(game, () => air(val)?.route.length === 1);
  assert.ok(engine.distance(air(val).pos, route[0]) < 1);
  assert.deepEqual(air(val).route, route.slice(1));
  assert.deepEqual(val.order.route, route);
  const room = roomFor(game);
  capture(room);
  const resumed = recover(room).state;
  tickUntil(game, () => air(val)?.route.length === 0);
  assert.ok(engine.distance(air(val).pos, route[1]) < 1);
  near(engine.flightEstimate(game, val, val.order).eta, engine.flightEstimate(game, val, direct).eta);
  tickUntil(game, () => val.spent);
  tickUntil(resumed, () => resumed.time === game.time);
  assert.deepEqual(plain(resumed), plain(game));
});

test("A nearby naval target cannot bypass a plotted approach or trigger early descent", () => {
  const game = start("jp");
  const kate = game.flights["akagi-kate-1"];
  const ship = game.bases.yorktown;
  game.bases.akagi.pos = point(102, 120);
  ship.pos = point(111, 120);
  reveal(game, "jp", ship);
  const direct = { kind: "attack", target: ship.id };
  const attack = { ...direct, route: [point(104, 120)] };
  order(game, kate, attack);
  tickUntil(game, () => air(kate));
  relocate(kate, offset(ship.pos, -1), 2);
  reveal(game, "jp", ship);
  assert.ok(engine.flightEstimate(game, kate, kate.order).eta > engine.flightEstimate(game, kate, direct).eta);
  engine.tick(game);
  assert.equal(air(kate).levelTarget, 2);
  assert.ok(!kate.spent && air(kate).pos.x < ship.pos.x - 1);
  tickUntil(game, () => kate.spent, 20);
  assert.equal(game.audit.find(e => e.kind === "strike" && e.unit === kate.id).level, 0);
});

test("A canceled launch records the owner's position at report time only", () => {
  const game = start("jp");
  const kate = game.flights["akagi-kate-1"];
  const ship = game.bases.yorktown;
  reveal(game, "jp", ship);
  order(game, kate, { kind: "route", route: [point(70, 80)], payload: "bombs" });
  delete game.intel.jp[ship.id];
  tickUntil(game, () => !kate.order);
  const report = game.events.jp.find(item => item.key === "evCancelContact");
  assert.equal(report.unit, kate.id);
  assert.deepEqual(report.position, game.bases.akagi.pos);
  assert.notEqual(report.position, game.bases.akagi.pos);
  assert.ok(!game.events.us.some(item => item.unit === kate.id));
});

test("Retargeting clears the approach and corrupted approach data cannot be recovered", () => {
  const game = start("jp");
  const ids = ["akagi-val-1", "kaga-val-1"];
  const route = [point(93, 92)];
  assert.deepEqual(engine.order(game, "jp", ids, { kind: "attack", target: "midway", route }), ids);
  tickUntil(game, () => ids.every(id => air(game.flights[id])));
  const room = roomFor(game);
  capture(room);
  const corrupted = recover(room);
  air(corrupted.state.flights[ids[0]]).route = [point(500, 300)];
  assert.throws(() => recover(corrupted), /Invalid Midway mission state/);
  const ship = game.bases.yorktown;
  reveal(game, "jp", ship);
  assert.deepEqual(engine.retargetWave(game, "jp", ids[0], ship.id).sort(), ids);
  for (const id of ids) {
    assert.deepEqual(air(game.flights[id]).route, []);
    assert.deepEqual(game.flights[id].order, { kind: "attack", target: ship.id });
  }
});
