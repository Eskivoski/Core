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
const { validateOrganization } = require("../server/adapters/midway-1942/organization-recovery.cjs");
const organization = require("../server/adapters/midway-1942/organization.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations, writeRoom } = require("../scripts/measure-midway-rooms.cjs");
const { profilePath } = require("../scripts/validate-midway-v07-profiles.cjs");
const { library, temporary, copyMidwayContent } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const e01 = createCatalog({ library }).main.current;
const ops = serverOperations();
const capture = ops.capture(() => preview);
const seat = context => ops.visible(() => context, projectCounters, projectClassifications, createHmac);
const p = x => ({ x, y: 120 });
const aboard = (s, id) => M.aboard(s, s.bases[id]);
const serializable = ({ rng, ...state }) => state;
const sum = groups => groups.reduce((n, g) => n + g.count, 0);

function game() {
  const s = M.create();
  s.randomState = 1642;
  s.phase = "play";
  for (const g of Object.values(s.flights)) g.order = null;
  s.bases.enterprise.pos = p(260);
  s.bases.hornet.pos = p(270);
  s.bases.yorktown.pos = p(290);
  return s;
}

function room(state, organized = false) {
  return { id: "a".repeat(24), state, history: [], seats: { us: { revision: 1 } }, ready: {},
    secret: "local", mode: "pvp", hostSide: "us", ...(organized && { organization: true }) };
}

function fly(s, id, pos, counts = [s.flights[id].count]) {
  const g = s.flights[id];
  g.state = "air";
  g.order = { kind: "return" };
  g.sorties++;
  g.elements = counts.map((count, i) => ({
    id: id + "-1-" + i, group: id, count, pos: { ...pos }, fuel: M.TYPES[g.type].fuel, kind: "return",
    returning: true, route: [], status: "air", level: 0, levelTarget: 0, levelChangeAt: null,
    ...(M.TYPES[g.type].fighter && { ammo: M.fighterAmmo })
  }));
  g.count = sum(g.elements);
  return g;
}

function park(s, id, base) {
  const g = s.flights[id];
  g.base = g.home = base;
  return g;
}

function fill(s, free = 0) {
  park(s, "midway-wildcat-1", "enterprise");
  park(s, "hornet-sbdscout-1", "enterprise").count -= free;
  assert.equal(aboard(s, "enterprise"), 81 - free);
}

function tickUntil(s, condition, limit = 80) {
  while (!condition() && s.phase === "play" && s.time < limit) M.tick(s);
  assert.ok(condition(), "Condition not reached by minute " + s.time);
}

test("seven aircraft limits are frozen into 6/5 only and must fit both starting rosters", t => {
  const limits = { enterprise: 81, hornet: 81, yorktown: 81, akagi: 72, kaga: 84, soryu: 70, hiryu: 70 };
  for (const demo of [false, true]) {
    const s = M.create({ demo });
    for (const b of Object.values(s.bases)) {
      assert.equal(M.carrierCapacity(b), limits[b.id] ?? Infinity);
      assert.equal(M.aboard(s, b), sum(Object.values(s.flights).filter(g => g.base === b.id)));
      assert.ok(M.aboard(s, b) <= M.carrierCapacity(b));
    }
  }
  assert.ok(Object.isFrozen(preview.scenario.balance.surface.carrierCapacity));
  const root = copyMidwayContent(temporary(t));
  const dir = "scenarios/midway-1942/v07";
  fs.cpSync(path.join(library, dir), path.join(root, dir), { recursive: true });
  const file = path.join(root, profilePath);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.deckCapacity.byCarrierId.akagi++;
  fs.writeFileSync(file, JSON.stringify(data));
  assert.notEqual(createMapPreview(root).definition.sha256, preview.definition.sha256);
  data.deckCapacity.byCarrierId.yorktown = 68;
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(() => createMapPreview(root), /Overloaded yorktown in count/);
  data.deckCapacity.byCarrierId.yorktown = 70;
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(() => createMapPreview(root), /Overloaded yorktown in demoCount/);
  assert.equal(e01.engine.carrierCapacity({ id: "enterprise" }), 8);
});

test("a full deck can split and reunite, but reassignments need space for all survivors", () => {
  const s = game(), r = room(s, true);
  fill(s);
  const g = s.flights["enterprise-wildcat-1"];
  const apply = (action, from, other) => organization.apply(preview, r, "us", { kind: "organization", action, from, ...other });
  assert.ok(apply("split", g.id, { count: 1 }));
  const child = s.audit.at(-1).childId;
  assert.equal(aboard(s, "enterprise"), 81);
  assert.ok(apply("reorganize", g.id, { to: child, count: 1 }));
  assert.equal(aboard(s, "enterprise"), 81);
  assert.ok(apply("merge", child, { to: g.id }));
  assert.equal(g.count, 14);
  assert.equal(aboard(s, "enterprise"), 81);
  const from = "yorktown-wildcat-1";
  assert.equal(apply("reassign", from, { assignmentId: "enterprise" }), false);
  g.count--;
  assert.equal(apply("reassign", from, { assignmentId: "enterprise" }), false);
  assert.ok(apply("split", from, { count: 1 }));
  const single = s.audit.at(-1).childId;
  assert.ok(apply("reassign", single, { assignmentId: "enterprise" }));
  tickUntil(s, () => s.flights[single].state === "service");
  assert.equal(s.flights[single].home, "enterprise");
  assert.equal(aboard(s, "enterprise"), 81);
});

test("a departure frees its own physical seats exactly once, never during preparation or after cancellation", () => {
  const s = game();
  fill(s);
  const g = s.flights["enterprise-wildcat-1"];
  const patrol = { kind: "patrol", pos: p(260) };
  for (const id of ["hornet", "yorktown", "midway"]) s.bases[id].disabledUntil = 500;
  Object.assign(s.bases.midway, { runways: [0, 0, 0], runwayRepairAt: 500 });
  const before = structuredClone(serializable(s));
  for (let i = 0; i < 2; i++) assert.equal(M.flightEstimate(s, g, patrol).returnEta, 0);
  assert.deepEqual(serializable(s), before);
  assert.deepEqual(M.order(s, "us", [g.id, g.id], patrol), [g.id]);
  M.tick(s);
  assert.equal(g.state, "launching");
  assert.equal(aboard(s, "enterprise"), 81);
  assert.ok(M.cancelOrder(g));
  assert.equal(aboard(s, "enterprise"), 81);
  M.order(s, "us", [g.id], patrol);
  tickUntil(s, () => g.state === "air");
  assert.equal(aboard(s, "enterprise"), 67);
  assert.equal(g.sorties, 1);
  // A second group fills the deck after departure. The airborne group
  // cannot subtract its original seats again, even in a repeated preview.
  park(s, "hornet-wildcat-1", "enterprise");
  assert.equal(aboard(s, "enterprise"), 81);
  for (let i = 0; i < 2; i++) assert.ok(M.flightEstimate(s, g, patrol).returnMargin < 0);
  g.elements[0].fuel = .1;
  M.order(s, "us", [g.id], { kind: "return" });
  M.tick(s);
  assert.equal(g.state, "lost");
  assert.equal(aboard(s, "enterprise"), 81);
});

test("two simultaneous diversions compete for the last place and an oversized element stays intact", () => {
  for (const first of [1, 2]) {
    const s = game();
    fill(s, 1);
    s.bases.yorktown.disabledUntil = 100;
    const a = fly(s, "yorktown-wildcat-1", p(260), [first]);
    const b = fly(s, "yorktown-wildcat-2", p(260), [1]);
    const [winner, diverted] = first === 1 ? [a, b] : [b, a];
    M.tick(s);
    assert.equal(winner.base, "enterprise");
    assert.equal(winner.state, "service");
    assert.equal(diverted.state, "air");
    assert.equal(diverted.elements[0].landing, "hornet");
    assert.equal(aboard(s, "enterprise"), 81);
    tickUntil(s, () => diverted.state === "service");
    assert.equal(diverted.base, "hornet");
    assert.equal(diverted.home, "yorktown");
    assert.equal(diverted.count, first);
    assert.equal(aboard(s, "hornet"), 68 + first);
  }
});

test("an ordinary transfer may divert from a crowded destination without changing its assignment", () => {
  const s = game();
  const g = s.flights["enterprise-sbd-1"];
  const order = { kind: "transfer", target: "hornet" };
  assert.equal(M.flightEstimate(s, g, order).returnMargin, -Infinity);
  assert.deepEqual(M.order(s, "us", [g.id], order), [g.id]);
  tickUntil(s, () => g.state === "service");
  assert.equal(g.base, "enterprise");
  assert.equal(g.home, "enterprise");
  assert.equal(aboard(s, "hornet"), 72);
  assert.equal(aboard(s, "enterprise"), 71);
  assert.equal(s.events.us.filter(event => event.key === "evTransferDivertFull").length, 1);
});

test("partial recovery debits the actual decks once, including private seat and replay projections", () => {
  const s = game();
  const r = room(s);
  const scout = fly(s, "yorktown-sbdscout-1", p(260), [1, 1, 2]);
  s.bases.yorktown.disabledUntil = 100;
  scout.elements[2].pos = p(276);
  M.tick(s);
  assert.equal(scout.state, "air");
  assert.equal(aboard(s, "enterprise"), 73);
  assert.equal(aboard(s, "yorktown"), 65);
  s.bases.enterprise.aboard = 0;
  const us = seat(preview)(r, "us"), jp = seat(preview)(r, "jp");
  assert.deepEqual([us.bases.enterprise.aboard, us.bases.enterprise.capacity, us.bases.enterprise.capacityUnit],
    [73, 81, "aircraft"]);
  assert.equal(jp.bases.enterprise, undefined);
  assert.equal(us.bases.akagi, undefined);
  assert.equal(jp.bases.midway.runways, undefined);
  assert.equal(us.bases.midway.capacity, undefined);
  assert.equal(capture(r).ships.find(b => b.id === "enterprise").aboard, 73);
  const old = seat(e01)(room(e01.engine.create()), "us").bases.enterprise;
  assert.deepEqual([old.aboard, old.capacity, old.capacityUnit], [6, 8, undefined]);
  tickUntil(s, () => scout.state === "service");
  const part = Object.values(s.flights).find(g => g.lineage?.entryId === scout.id);
  assert.deepEqual([part.base, part.count, scout.base, scout.count], ["hornet", 2, "enterprise", 2]);
  assert.ok(scout.serviceRemaining < part.serviceRemaining);
  assert.equal(aboard(s, "enterprise"), 73);
  assert.equal(aboard(s, "hornet"), 74);
  assert.equal(sum(Object.values(s.flights)), 566);
});

test("a withdrawing wave that only fits individually releases its members before touchdown", () => {
  const s = game();
  const a = fly(s, "yorktown-wildcat-1", p(260), [6]);
  const b = fly(s, "yorktown-wildcat-2", p(260), [6]);
  for (const g of [a, b]) {
    g.home = "enterprise";
    g.package = 1;
    g.order.formation = true;
  }
  s.airWaves = new Map([["us:1", { wave: 1, ids: [a.id, b.id], withdrawing: true, route: [] }]]);
  M.tick(s);
  assert.equal(s.airWaves.size, 0);
  assert.equal(a.state, "service");
  assert.equal(b.elements[0].landing, "hornet");
  assert.equal(aboard(s, "enterprise"), 77);
  tickUntil(s, () => b.state === "service");
  assert.equal(aboard(s, "hornet"), 78);
});

test("sinking a carrier removes only parked aircraft and the landed part of a returning flight", () => {
  const s = game();
  const deck = s.bases.enterprise;
  const scout = fly(s, "yorktown-sbdscout-1", deck.pos, [2, 2]);
  s.bases.yorktown.disabledUntil = 100;
  scout.elements[1].pos = p(288);
  M.tick(s);
  assert.equal(aboard(s, deck.id), 73);
  const returning = fly(s, "enterprise-wildcat-1", p(275));
  const service = s.flights["enterprise-sbd-1"];
  Object.assign(service, { state: "service", serviceRemaining: 15, until: s.time + 15 });
  deck.hp = 1;
  const enemy = fly(s, "akagi-val-1", deck.pos);
  enemy.armed = true;
  enemy.order = { kind: "attack", target: deck.id };
  Object.assign(enemy.elements[0], enemy.order, { returning: false });
  s.intel.jp[deck.id] = { id: deck.id, kind: "naval", live: true, seen: s.time, pos: deck.pos,
    velocity: { x: 0, y: 0 }, unitType: "carrier", source: "visual" };
  const strength = () => sum(Object.values(s.flights).filter(g => g.side === "us"));
  const before = strength(), parked = aboard(s, deck.id);
  M.tick(s);
  assert.equal(deck.hp, 0);
  assert.equal(service.state, "lost");
  assert.equal(aboard(s, deck.id), 0);
  assert.equal(strength(), before - parked);
  assert.equal(scout.count, 2);
  assert.equal(returning.count, 14);
  assert.deepEqual(scout.elements.map(e => e.count), [0, 2]);
  tickUntil(s, () => scout.state === "service");
  assert.equal(strength(), before - parked);
});

test("one priority departure consumes one tick, otherwise the returning flight lands first", () => {
  for (const priority of [false, true]) {
    const s = game();
    const outbound = s.flights["enterprise-wildcat-1"];
    M.order(s, "us", [outbound.id], { kind: "patrol" });
    M.tick(s);
    tickUntil(s, () => s.time === outbound.until - .25);
    const inbound = fly(s, "enterprise-wildcat-2", p(260));
    if (priority) assert.ok(M.setLaunchPriority(s, "us", outbound.id));
    M.tick(s);
    assert.equal(aboard(s, "enterprise"), priority ? 44 : 71);
    assert.equal(inbound.state, priority ? "air" : "service");
    assert.equal(outbound.state, priority ? "air" : "launching");
    M.tick(s);
    assert.equal(aboard(s, "enterprise"), 57);
    assert.equal(inbound.state, "service");
    assert.equal(outbound.sorties, 1);
  }
});

test("Kate rearming charges one load change, caps at 45 and pauses on a closed deck", () => {
  const s = game();
  const g = s.flights["akagi-kate-1"], deck = s.bases.akagi;
  s.intel.jp.enterprise = { kind: "naval", id: "enterprise", seen: 0, live: true, pos: p(260) };
  const assign = payload => assert.deepEqual(M.order(s, "jp", [g.id],
    { kind: "route", route: [p(200)], payload }), [g.id]);
  assign("bombs");
  assign("bombs");
  assert.equal(g.state, "service");
  assert.equal(g.serviceRemaining, 20);
  assign("torpedo");
  assign("bombs");
  assert.equal(g.serviceRemaining, 45);
  Object.assign(deck, { deck: 15, disabledUntil: 1.125 });
  tickUntil(s, () => s.time === 1);
  assert.equal(g.serviceRemaining, 45);
  M.tick(s);
  assert.equal(g.serviceRemaining, 45 - .125 / 2);
  assert.equal(aboard(s, "akagi"), 61);
});

test("a fresh process resumes partial and whole service from a private file with no catalog registration", t => {
  const { execFileSync } = require("node:child_process");
  const dir = temporary(t);
  const s = game(), r = room(s);
  const scout = fly(s, "yorktown-sbdscout-1", p(260), [2, 2]);
  scout.elements[1].pos = p(294);
  s.bases.yorktown.disabledUntil = 100;
  const fighter = fly(s, "enterprise-wildcat-1", p(260));
  M.tick(s);
  assert.equal(fighter.state, "service");
  assert.equal(scout.elements[0].status, "landed");
  assert.equal(scout.elements[1].status, "air");
  Object.assign(s.bases.enterprise, { deck: 40, disabledUntil: 4.125 });
  M.order(s, "us", [fighter.id], { kind: "patrol" });
  tickUntil(s, () => s.time === 2);
  capture(r);
  writeRoom(ops, dir, r, {});
  const file = path.join(dir, r.id + ".bin");
  const before = fs.readFileSync(file);
  const result = execFileSync(process.execPath, ["-e", `
    const { scenario, engine } = require("./server/adapters/midway-1942/simulation.cjs").createMapPreview(process.argv[1]);
    const v8 = require("node:v8");
    const room = v8.deserialize(require("node:fs").readFileSync(process.argv[2]));
    const restore = require("./server/adapters/midway-1942/recovery.cjs").createRecovery(scenario, engine);
    restore(room);
    while (room.state.time < 60) engine.tick(room.state);
    const { rng, ...state } = room.state;
    const saved = { ...room, state: v8.deserialize(v8.serialize(state)) };
    restore(saved);
    process.stdout.write(v8.serialize(state));
  `, library, file], { cwd: path.join(__dirname, ".."), windowsHide: true });
  tickUntil(s, () => s.time === 60);
  assert.deepEqual(v8.deserialize(result), serializable(s));
  assert.equal(fighter.sorties, 2);
  assert.equal(scout.count, 2);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(preview.restore, undefined);
});

test("organized recovery accounts for a detached scout independently of player parts", () => {
  const s = game(), r = room(s, true);
  const scout = fly(s, "yorktown-sbdscout-1", p(260), [2, 2]);
  s.bases.yorktown.disabledUntil = 100;
  scout.elements[1].pos = p(270);
  capture(r);
  M.tick(s);
  capture(r);
  assert.equal(scout.count, 2);
  createRecovery(preview.scenario, M, validateOrganization)(r);
  assert.equal(aboard(s, "hornet"), 74);
  assert.equal(aboard(s, "enterprise"), 73);
});

test("recovery recomputes inventory and rejects excess, duplicate, foreign or broken records", () => {
  const s = game(), r = room(s);
  const scout = fly(s, "yorktown-sbdscout-1", p(260), [2, 2]);
  s.bases.yorktown.disabledUntil = 100;
  scout.elements[1].pos = p(280);
  M.tick(s);
  capture(r);
  const restore = createRecovery(preview.scenario, M);
  const saved = () => structuredClone({ ...r, state: serializable(s) });
  restore(saved());
  for (const corrupt of [
    s => { park(s, "hornet-wildcat-1", "enterprise"); s.bases.enterprise.aboard = 0; },
    (s, g) => g.count--,
    (s, g) => g.initial++,
    (s, g) => { g.elements[1].id = g.elements[0].id; },
    (s, g) => { g.elements[0].landing = "akagi"; },
    (s, g) => { g.elements[0].serviceRemaining = -1; },
    (s, g) => { g.elements[1].count = 1.5; },
    s => { s.bases.midway.nextLaunchBatch = NaN; },
    s => { s.bases.midway.runways.pop(); },
    s => { s.flights["akagi-zero-1"].state = "lost"; }
  ]) {
    const copy = saved();
    corrupt(copy.state, copy.state.flights[scout.id]);
    assert.throws(() => restore(copy), /aircraft inventory/);
  }
});
