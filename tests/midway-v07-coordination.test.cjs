"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const capture = serverOperations().capture(() => preview);
const restore = createRecovery(preview.scenario, M);
const pos = x => ({ x, y: 140 });
const leader = "akagi-val-1", second = "kaga-val-1", escort = "akagi-zero-1";
const planFor = (ids = [leader, second]) => ({
  ids, point: pos(100), route: [pos(126), { x: 155, y: 148 }], target: "midway", fallback: "proceed"
});
const terminal = s => s.audit.filter(a => a.kind === "coordination" && a.decision !== "wait");
const snapshot = ({ rng, ...state }) => v8.deserialize(v8.serialize(state));
const game = (solo = false) => {
  const s = M.create({ human: "jp", computerSide: solo ? "us" : null });
  s.phase = "play";
  s.nextAI = 500;
  s.randomState = 1642;
  for (const g of Object.values(s.flights)) g.order = null;
  s.bases.akagi.pos = pos(75);
  s.bases.kaga.pos = pos(69);
  s.bases.hornet.pos = pos(248);
  s.bases.enterprise.pos = pos(260);
  return s;
};

function advance(s, until) {
  while (s.phase === "play" && s.time < until) {
    const time = s.time;
    M.tick(s);
    assert.ok(s.time > time, "Unexpected stall at " + time);
  }
  assert.equal(s.time, until);
}

function commit(s, draft = planFor(), side = "jp") {
  assert.deepEqual(M.scheduleCoordinated(s, side, draft), draft.ids);
  return s.coordinated.at(-1);
}

function pending(s, draft = planFor()) {
  const plan = commit(s, draft);
  s.bases.kaga.disabledUntil = plan.deadline + 30;
  advance(s, plan.deadline - .25);
  assert.deepEqual(M.coordinationStatus(s, plan).present, [leader]);
  return plan;
}

function saved(s) {
  const room = { state: snapshot(s), history: [], hostSide: "jp", seats: { jp: {} },
    mode: s.computerSide ? "ai" : "pvp", paused: Boolean(s.coordinated?.some(p => p.awaiting)) };
  capture(room);
  return room;
}

function sighting(s) {
  s.bases.akagi.pos = pos(166);
  s.intel.us.akagi = { id: "akagi", kind: "naval", seen: s.time, live: true, source: "radar",
    pos: pos(166), velocity: { x: 0, y: 0 } };
}

test("only 6/5 offers coordinated strikes and only from eligible groups at distinct physical bases", () => {
  const old = createCatalog({ library }).main.current;
  assert.equal(old.format.metadata.scenario.rulesVersion, 3);
  assert.equal(old.engine.scheduleCoordinated, undefined);
  assert.equal(old.engine.previewBoard(game(), { kind: "coordinate", ...planFor() }), null);
  assert.equal(preview.restore, undefined);
  const s = game();
  const before = snapshot(s);
  for (const edit of [
    { ids: [leader, leader, second] }, { ids: [leader, escort] }, { ids: [escort, "kaga-zero-1"] },
    { ids: [leader, "midway-sbd-1"] }, { ids: [leader, "tone-e13a-2"] }, { ids: [leader, "absent"] },
    { point: pos(-1) }, { route: [pos(386)] }, { route: Array(32).fill(pos(120)) },
    { meetAt: 22.1 }, { deadline: 420 }, { launches: { absent: 8 } }, { launches: { [second]: NaN } },
    { launches: { [leader]: "9" } }, { target: "akagi" }, { fallback: "wait" }, { fallback: undefined }
  ]) assert.equal(M.scheduleCoordinated(s, "jp", { ...planFor(), ...edit }), false);
  assert.deepEqual(snapshot(s), before);
  const draft = planFor();
  s.flights[second].base = "akagi";
  assert.equal(M.coordinatedForecast(s, "jp", draft), null);
  s.flights[second].base = "kaga";
  s.bases.kaga.hp = 0;
  assert.equal(M.coordinatedForecast(s, "jp", draft).rows[1].reason, "coordPreparation");
});

test("launch edits and recovery costs are rechecked with the deadline, route, speed and moving decks", () => {
  const s = game();
  s.bases.akagi.route = [pos(95)];
  const request = planFor();
  const forecast = edits => M.coordinatedForecast(s, "jp", { ...request, ...edits });
  const a = forecast();
  assert.ok(a.valid && a.rows.every(row => row.margin > 0));
  assert.equal(a.meetAt, a.first);
  assert.equal(a.deadline, a.first + 5);
  assert.equal(forecast({ meetAt: a.first - .25 }).valid, false);
  assert.equal(forecast({ deadline: a.first - .25 }).valid, false);
  assert.equal(forecast({ launches: { [leader]: 6 } }).rows[0].reason, "coordPreparation");
  assert.equal(forecast({ launches: { [leader]: a.first } }).rows[0].reason, "coordLate");
  const early = forecast({ launches: { [leader]: 6.25 } });
  assert.ok(early.valid && early.rows[0].margin < a.rows[0].margin);
  assert.ok(forecast({ deadline: a.deadline + 5 }).rows[0].margin < a.rows[0].margin);
  assert.ok(forecast({ route: [] }).rows[0].margin > a.rows[0].margin);
  assert.ok(forecast({ route: [pos(349)] }).rows.every(r => r.reason === "coordFuel"));
  assert.equal(M.scheduleCoordinated(s, "jp", { ...request, deadline: 410 }), false);
  assert.equal(s.nextWave.jp, 1);
  assert.equal(s.flights[leader].order, null);
  M.setFlightProfile(s, "jp", [leader], { maxSpeed: true });
  assert.ok(forecast().rows[0].launchAt > a.rows[0].launchAt);
});

for (const reversed of [false, true]) {
  test("release, escort attachment, speed and stale membership with escort " + (reversed ? "first" : "last"), () => {
    const s = game();
    M.setFlightProfile(s, "jp", [leader, second], { maxSpeed: true });
    const ids = [leader, second, escort];
    if (reversed) ids.reverse();
    const draft = planFor(ids);
    const plan = commit(s, draft);
    assert.equal(M.scheduleCoordinated(s, "jp", draft), false);
    assert.deepEqual(M.setFlightProfile(s, "jp", ids, { level: 2 }), []);
    assert.deepEqual(M.order(s, "jp", [escort], { kind: "patrol" }), []);
    assert.deepEqual(M.returnWave(s, "jp", plan.wave), []);
    assert.equal(M.setLaunchPriority(s, "jp", leader), false);
    assert.deepEqual(M.retargetWave(s, "jp", leader, "midway"), []);
    const launches = new Map();
    while (s.coordinated.length && s.time < plan.meetAt) {
      M.tick(s);
      for (const id of ids) {
        const g = s.flights[id];
        if (g.state === "air" && !launches.has(id)) launches.set(id, s.time);
        if (s.coordinated.length && g.elements.length) assert.equal(g.elements[0].kind, "rendezvous");
      }
    }
    assert.equal(s.coordinated.length, 0);
    assert.equal(terminal(s).length, 1);
    assert.deepEqual([...terminal(s)[0].launched].sort(), [...ids].sort());
    assert.equal(terminal(s)[0].launched.at(-1), escort);
    assert.deepEqual(ids.map(id => launches.get(id)), s.audit.find(a => a.kind === "coordinate").launches);
    const bomber = s.flights[leader], fighter = s.flights[escort];
    for (const id of ids) {
      const g = s.flights[id], unit = g.elements[0];
      assert.equal(g.order.coordinatedWave, plan.id);
      assert.equal(g.order.coordination, undefined);
      assert.equal(M.airPerformance(s, g, unit).speed, M.TYPES.zero.cruise);
      assert.equal(unit.kind, id === escort ? "escort" : "attack");
      if (id !== escort) assert.deepEqual(unit.route, draft.route);
    }
    assert.equal(fighter.elements[0].escortPackage, bomber.package);
    const before = bomber.elements[0].pos;
    M.tick(s);
    assert.ok(Math.abs(M.distance(before, bomber.elements[0].pos) - M.TYPES.zero.cruise / 240) < 1e-8);
    fighter.elements[0].returning = true;
    assert.equal(M.airPerformance(s, bomber, bomber.elements[0]).speed, M.TYPES.val.speed);
    fighter.elements[0].returning = false;
    fighter.elements[0].status = "lost";
    assert.equal(M.airPerformance(s, bomber, bomber.elements[0]).speed, M.TYPES.val.speed);
  });
}

test("rendezvous boundary is inclusive and excludes returning, engaged, lost and missing members", () => {
  const s = game(), plan = pending(s);
  const g = s.flights[leader], e = g.elements[0];
  const present = () => M.coordinatedMembers(s, plan).present.length;
  e.pos = pos(101.5);
  assert.equal(present(), 1);
  e.pos = pos(101.500001);
  assert.equal(present(), 0);
  e.pos = pos(100);
  for (const [key, value] of [["returning", true], ["engagement", {}], ["status", "lost"]]) {
    const old = e[key];
    e[key] = value;
    assert.equal(present(), 0);
    e[key] = old;
  }
  assert.ok(M.cancelOrder(s.flights[second]));
  assert.equal(M.coordinatedMembers(s, plan).groups.length, 1);
  assert.ok(M.resolveCoordination(s, plan, "proceed"));
  assert.equal(s.flights[second].order, null);
  assert.equal(M.resolveCoordination(s, plan, "proceed"), false);
});

test("a repaired carrier and ground service set the earliest departure", () => {
  const s = game(), g = s.flights[second];
  Object.assign(s.bases.kaga, { deck: 35, disabledUntil: 3.125 });
  Object.assign(g, { state: "service", serviceRemaining: 25 });
  const plan = commit(s);
  const at = g.order.launchAt;
  assert.ok(at >= 52.5);
  advance(s, at - .25);
  assert.equal(g.state, "launching");
  M.tick(s);
  assert.equal(g.state, "air");
  assert.equal(g.elements[0].kind, "rendezvous");
  advance(s, plan.meetAt);
  assert.equal(terminal(s)[0].decision, "proceed");
});

test("individual slots respect prior traffic and a damaged runway in either selection order", () => {
  const s = game();
  sighting(s);
  Object.assign(s.bases.midway, { runways: [100, 0, 0], runwayRepairAt: 100 });
  M.order(s, "us", ["midway-pby-3"], { kind: "search", route: [pos(205)] });
  M.tick(s);
  const ids = ["hornet-sbd-1", "midway-sbd-1", "midway-buffalo-1", "midway-avenger-1"];
  const draft = { ids, target: "akagi", route: [], point: pos(210), fallback: "cancel" };
  const a = M.coordinatedForecast(s, "us", draft);
  assert.ok(a.valid);
  const b = M.coordinatedForecast(s, "us", { ...draft, ids: ids.slice().reverse() });
  assert.deepEqual(a.rows, b.rows.reverse());
  const slots = a.rows.slice(1).map(r => r.launchAt).sort((a, b) => a - b);
  assert.ok(slots[0] >= 9.25 && slots[1] >= slots[0] + 3 && slots[2] >= slots[1] + 3);
  const clashes = { [ids[1]]: 12, [ids[2]]: 12 };
  const conflict = M.coordinatedForecast(s, "us", { ...draft, launches: clashes });
  assert.ok(!conflict.valid && conflict.rows.some(r => r.reason === "coordQueue"));
  assert.equal(M.scheduleCoordinated(s, "us", { ...draft, launches: clashes }), false);
  const plan = commit(s, draft, "us");
  const actual = {};
  while (s.time < plan.meetAt) {
    M.tick(s);
    for (const id of ids) if (s.flights[id].state === "air") actual[id] ??= s.time;
  }
  assert.deepEqual(ids.map(id => actual[id]), a.rows.map(row => row.launchAt));
  assert.equal(terminal(s)[0].decision, "proceed");
});

test("solo waits use decision time, stop the clock and require enough fuel for another five minutes", () => {
  const s = game(true), plan = pending(s);
  assert.equal(M.resolveCoordination(s, plan, "wait"), false);
  assert.equal(M.resolveCoordination(s, plan, "proceed"), false);
  const first = plan.deadline;
  for (let i = 0; i < 3; i++) {
    advance(s, first + i * 5);
    assert.ok(plan.awaiting);
    M.tick(s);
    assert.equal(s.time, plan.deadline);
    assert.ok(M.coordinationStatus(s, plan).canWait);
    if (i < 2) {
      assert.ok(M.resolveCoordination(s, plan, "wait"));
      assert.equal(plan.deadline, s.time + 5);
      assert.equal(M.resolveCoordination(s, plan, "wait"), false);
      assert.ok(!plan.awaiting);
    }
  }
  assert.equal(s.events.jp.filter(e => e.key === "evCoordDeadline").length, 3);
  const e = s.flights[leader].elements[0];
  e.fuel = 1;
  assert.equal(M.resolveCoordination(s, plan, "wait"), false);
  assert.equal(M.resolveCoordination(s, plan, "proceed"), false);
  assert.equal(M.coordinationStatus(s, plan).canWait, false);
  assert.ok(M.resolveCoordination(s, plan, "cancel"));
  assert.equal(terminal(s).length, 1);
  assert.ok(e.returning);
  assert.equal(e.kind, "return");
  assert.equal(s.flights[second].order, null);
});

test("incomplete PvP waves wait from the old deadline and apply their private policy without stopping", () => {
  for (const fallback of ["proceed", "cancel"]) {
    const s = game(), plan = pending(s, { ...planFor(), fallback });
    const first = plan.deadline;
    assert.ok(M.resolveCoordination(s, plan, "wait"));
    assert.equal(plan.deadline, first + 5);
    advance(s, first + 4.75);
    assert.equal(plan.awaiting, false);
    assert.ok(M.resolveCoordination(s, plan, "wait"));
    advance(s, first + 11);
    assert.equal(terminal(s).length, 1);
    assert.equal(terminal(s)[0].time, first + 10);
    assert.equal(terminal(s)[0].decision, fallback);
    assert.deepEqual(terminal(s)[0].launched, fallback === "proceed" ? [leader] : []);
    assert.deepEqual(s.coordinated, []);
    assert.equal(s.flights[second].order, null);
    assert.equal(s.flights[second].package, null);
    assert.equal(M.resolveCoordination(s, plan, "wait"), false);
  }
});

test("timeout without a viable bomber recalls escorts and removes stale orders even after total loss", () => {
  for (const lost of [false, true]) {
    const s = game(), plan = commit(s, planFor([escort, second]));
    s.bases.kaga.disabledUntil = plan.deadline + 1;
    advance(s, plan.deadline - .25);
    if (lost) Object.assign(s.flights[second], { state: "lost", count: 0 });
    advance(s, plan.deadline);
    assert.equal(terminal(s)[0].decision, "cancel");
    assert.equal(s.flights[second].order, null);
    assert.equal(s.flights[second].package, null);
    assert.ok(s.flights[escort].elements[0].returning);
    assert.equal(s.flights[escort].elements[0].escortPackage, null);
    assert.equal(M.resolveCoordination(s, plan, "cancel"), false);
  }
});

test("a live fix is mandatory at commit and extension, a remembered fix can still receive a strike", () => {
  for (const lost of ["expired", "sunk", "remembered"]) {
    const s = game();
    sighting(s);
    const draft = { ...planFor(["enterprise-sbd-1", "hornet-sbd-1"]), target: "akagi", point: pos(240), route: [] };
    let contact = s.intel.us.akagi;
    contact.live = false;
    assert.equal(M.coordinatedForecast(s, "us", draft), null);
    contact.live = true;
    const plan = commit(s, draft, "us");
    s.bases.hornet.disabledUntil = 90;
    advance(s, plan.meetAt - .25);
    contact = s.intel.us.akagi;
    if (lost === "sunk") contact.sunk = true;
    if (lost === "expired") contact.seen = s.time - 31;
    s.bases.akagi.pos = pos(60);
    M.tick(s);
    if (lost === "remembered") {
      assert.equal(contact.live, false);
      assert.equal(M.resolveCoordination(s, plan, "wait"), false);
      assert.ok(M.resolveCoordination(s, plan, "proceed"));
      assert.deepEqual(s.flights[draft.ids[0]].elements[0].last, pos(166));
    } else assert.equal(terminal(s)[0].decision, "cancel");
    assert.equal(s.coordinated.length, 0);
  }
});

test("the end of play and immediate cancellation clear all outstanding orders", () => {
  for (const ending of [false, true]) {
    const s = game(), plan = commit(s);
    M.tick(s);
    if (ending) {
      for (const base of Object.values(s.bases)) if (base.side === "jp" && base.kind === "carrier") base.hp = 0;
      M.tick(s);
      assert.equal(s.phase, "end");
    } else assert.ok(M.resolveCoordination(s, plan, "cancel"));
    assert.deepEqual(s.coordinated, []);
    assert.deepEqual(plan.ids.map(id => s.flights[id].order), [null, null]);
    assert.deepEqual(terminal(s).map(a => a.decision), ["cancel"]);
  }
});

test("recovery before launch, on approach and after release gives the same state and one decision", () => {
  const s = game(), plan = commit(s, planFor([escort, leader, second]));
  const checkpoints = [];
  for (const time of [0, 5, plan.meetAt - 3, plan.meetAt, plan.meetAt + 5]) {
    advance(s, time);
    const room = saved(s);
    restore(room);
    checkpoints.push(room.state);
  }
  advance(s, plan.meetAt + 12);
  for (const copy of checkpoints) {
    advance(copy, s.time);
    assert.deepEqual(snapshot(copy), snapshot(s));
    assert.equal(terminal(copy).length, 1);
  }
});

test("corrupt, orphaned and resurrected plans are rejected before binding a random stream", () => {
  const s = game(true), plan = pending(s);
  M.tick(s);
  assert.ok(plan.awaiting);
  const checkpoint = saved(s);
  restore(structuredClone(checkpoint));
  for (const corrupt of [
    r => r.paused = false,
    r => r.mode = "pvp",
    r => r.state.coordinated.push(plan),
    r => r.state.coordinated = [],
    r => r.state.coordinated[0].ids.push(leader),
    r => r.state.coordinated[0].deadline += 5,
    r => r.state.coordinated[0].point.x = 400,
    r => r.state.flights[leader].order.coordination = "us-1",
    r => r.state.flights[leader].order.launchAt = .125,
    r => r.state.flights[leader].elements[0].posOrder.x++,
    r => r.state.flights[second].order.target = "hornet",
    r => r.state.flights[escort].order = { kind: "escort", coordination: plan.id },
    r => r.state.audit.push({ kind: "coordination", side: "jp", id: plan.id, time: s.time, decision: "cancel" })
  ]) {
    const room = structuredClone(checkpoint);
    corrupt(room);
    assert.throws(() => restore(room), /Invalid coordinated strike/);
    assert.equal(room.state.rng, undefined);
  }
});

test("the onward route reaches Midway once per bomber and all surviving groups return to service", () => {
  const s = M.create({ human: "jp" });
  s.randomState = 1642;
  M.start(s);
  const { x, y } = s.bases.akagi.pos;
  const request = { ...planFor([escort, leader, second]), point: { x: x + 12, y },
    route: [{ x: 90, y: 95 }, { x: 120, y: 115 }] };
  commit(s, request);
  advance(s, 45);
  for (const id of [leader, second]) assert.equal(s.flights[id].elements[0].route.length, 1);
  advance(s, 200);
  assert.deepEqual(s.audit.filter(a => a.kind === "strike").map(a => [a.unit, a.target]),
    [[leader, "midway"], [second, "midway"]]);
  for (const id of request.ids) {
    const g = s.flights[id];
    assert.equal(g.sorties, 1);
    assert.ok(g.count > 0);
    assert.equal(g.base, g.home);
    assert.equal(g.state, "ready");
    assert.equal(g.order, null);
    assert.equal(g.package, null);
  }
  restore(saved(s));
});

test("return estimates share spare capacity, including during a hold after the departure decks are lost", () => {
  const s = game(true);
  const third = "hiryu-val-1";
  const plan = commit(s, planFor([leader, second, third]));
  s.bases.hiryu.disabledUntil = 180;
  advance(s, plan.deadline);
  assert.deepEqual(M.coordinationStatus(s, plan).present, [leader, second]);
  assert.ok(M.coordinationStatus(s, plan).canWait);
  // Soryu has room for 13 aircraft. Either nine-aircraft group fits alone.
  s.bases.kaga.hp = s.bases.akagi.hp = 0;
  assert.equal(M.carrierCapacity(s.bases.soryu) - M.aboard(s, s.bases.soryu), 13);
  assert.equal(M.coordinationStatus(s, plan).canWait, false);
  assert.equal(M.resolveCoordination(s, plan, "wait"), false);
  s.bases.kaga.hp = 100;
  assert.ok(M.coordinationStatus(s, plan).canWait);
});

test("demo uses its own limit and cannot extend to or beyond the last minute", () => {
  const s = M.create({ human: "jp", demo: true, computerSide: "us" });
  s.phase = "play";
  s.nextAI = 500;
  s.time = M.DEMO_LIMIT - 20;
  const near = pos(190);
  s.bases.akagi.pos = s.bases.kaga.pos = near;
  const draft = { ...planFor(), route: [], point: near, meetAt: 350, deadline: 355 };
  assert.equal(M.coordinatedForecast(s, "jp", { ...draft, deadline: M.DEMO_LIMIT }), null);
  const plan = commit(s, draft);
  M.cancelOrder(s.flights[second]);
  advance(s, plan.deadline);
  assert.equal(M.resolveCoordination(s, plan, "wait"), false);
  assert.ok(M.resolveCoordination(s, plan, "cancel"));
});

test("released escort bindings must refer to the committed wave on recovery", () => {
  const s = game();
  const plan = commit(s, planFor([leader, second, escort]));
  advance(s, plan.meetAt);
  const room = saved(s);
  restore(structuredClone(room));
  room.state.flights[escort].order.escortPackage++;
  assert.throws(() => restore(room), /Invalid coordinated strike/);
});
