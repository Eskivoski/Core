"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHash, createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { library, temporary } = require("./scenario-fixture.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { createRoomFormat } = require("../server/room-format.cjs");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");
const { completedReplay, validateReplay, projectReplay } = require("../interface/web/v07/replay.js");
const { rosterStatus } = require("../interface/web/v07/cards.js");
const { labels, languages } = require("../interface/web/v07/labels.js");
const { createCatalog } = require("../server/scenario-catalog.cjs");

// Only this test builds a 6/5 reader. The catalog still creates E01.
const preview = createMapPreview(library);
const { engine: M, scenario } = preview;
const format = createRoomFormat(scenario, createRecovery(scenario, M));
const context = () => preview;
const ops = serverOperations();
const capture = ops.capture(context);
const visible = ops.visible(context, projectCounters, projectClassifications, createHmac);
const snapshot = ({ rng, ...state }) => state;
const nextDraw = s => M.attachRandom({ randomState: s.randomState }).rng();
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function start(hostSide = "us", mode = "ai", seed = 1642) {
  const state = M.create({ human: hostSide, computerSide: mode === "pvp" ? null : M.other(hostSide), demo: mode === "demo" });
  state.randomState = seed;
  M.start(state);
  const room = { ...format.metadata, state, history: [], hostSide, mode, secret: "example",
    id: "c".repeat(24), activeAt: Date.now(), paused: false, seats: { us: {}, jp: {} } };
  capture(room);
  return room;
}
function advance(room, until) {
  const s = room.state;
  while (s.phase === "play" && s.time < until && !s.coordinated?.some(p => p.awaiting)) {
    M.tick(s);
    if (s.time % 1 === 0 || s.phase === "end") capture(room);
  }
  room.paused = Boolean(s.coordinated?.some(p => p.awaiting));
}
function compare(room, control) {
  const a = room.state, b = control.state;
  assert.equal(nextDraw(a), nextDraw(b));
  assert.deepEqual(snapshot(a), snapshot(b));
  for (const side of ["us", "jp"]) {
    const seat = visible(room, side);
    assert.deepEqual(seat, visible(control, side));
    assert.doesNotMatch(JSON.stringify(seat), /visualSince|confusionAt|idConfusionUsed|navalReadyAt|randomState/);
  }
  assert.equal(digest(room.history), digest(control.history));
}
function recover(dir, original) {
  ops.persist(original, dir, fs, v8, path);
  const room = v8.deserialize(fs.readFileSync(path.join(dir, original.id + ".bin")));
  format.recover(room, original.id);
  compare(room, original);
  return room;
}

test("one operational runway retains its staggered queue, takeoffs and final score", t => {
  const dir = temporary(t);
  const ids = ["midway-buffalo-1", "midway-buffalo-2", "midway-wildcat-1"];
  function queued() {
    const r = start();
    const b = r.state.bases.midway;
    Object.assign(b, { runways: [100, 0, 0], runwayRepairAt: 100 });
    for (const id of ids) assert.deepEqual(M.order(r.state, "us", [id], { kind: "patrol", pos: b.pos }), [id]);
    advance(r, .25);
    assert.deepEqual(ids.map(id => r.state.flights[id].until), [6.25, 9.25, 12.25]);
    return r;
  }
  const control = queued();
  let resumed = queued();
  for (const at of [6.25, 9.25, 12.25, 420]) {
    resumed = recover(dir, resumed);
    advance(resumed, at);
    advance(control, at);
    compare(resumed, control);
    if (at < 420) assert.equal(ids.filter(id => resumed.state.flights[id].state === "air").length, (at - 6.25) / 3 + 1);
  }
  assert.equal(control.state.phase, "end");
  t.diagnostic(JSON.stringify(control.state.results));
});

test("a corrupt private chart is rejected before the room reader binds the RNG", () => {
  const room = start();
  const fleetOrder = Object.values(room.state.bases).filter(b => b.side === "us").map(b => b.id);
  const note = { point: { x: 120, y: 30 }, time: 0, number: 4, text: "literal" };
  room.seats.us = { chartRevision: 1, chart: { fleetOrder, notes: [note] } };
  const save = () => structuredClone({ ...room, state: snapshot(room.state) });
  assert.deepEqual(format.recover(save(), room.id).seats, room.seats);
  for (const edit of [
    seat => delete seat.chartRevision, seat => seat.chartRevision = -1,
    seat => seat.chart.fleetOrder.push("akagi"), seat => seat.chart.notes.push(note),
    seat => seat.chart.notes[0].point.x = Infinity, seat => seat.chart.notes[0].text = ""
  ]) {
    const invalid = save();
    edit(invalid.seats.us);
    assert.throws(() => format.recover(invalid, room.id), /private chart/);
    assert.equal(invalid.state.rng, undefined);
  }
});

test("the demo ends at 360 and immediate objectives capture a terminal quarter-minute", t => {
  const dir = temporary(t);
  const demo = start("us", "demo");
  advance(demo, 359.75);
  const copy = recover(dir, demo);
  for (const r of [demo, copy]) advance(r, 420);
  compare(copy, demo);
  assert.equal(copy.state.time, 360);
  assert.equal(copy.state.phase, "end");
  assert.equal(copy.history.length, 361);
  const file = completedReplay(replayPayload(ops, { context }, copy), { ...copy, roomId: copy.id, game: copy.state });
  assert.equal(projectReplay(file, 360, "us", 1).clock.time, 360);
  const r = start("us", "pvp");
  for (const b of Object.values(r.state.bases)) if (b.side === "jp" && b.kind === "carrier") b.hp = 0;
  advance(r, 1);
  assert.equal(r.state.phase, "end");
  assert.deepEqual(r.history.map(f => f.time), [0, .25]);
  assert.equal(r.state.results.winner, "us");
  assert.equal(r.state.results.decidedByObjectives, true);
});

test("only completed, compatible recordings open, with reports cut at the selected time and side", () => {
  const r = start("us", "pvp");
  advance(r, 1);
  const seat = { ...r, roomId: r.id, game: r.state };
  const live = replayPayload(ops, { context }, r);
  const loss = { id: "observed-loss", kind: "air", pos: { x: 100, y: 80 }, seen: .25,
    live: false, eliminated: true, lostAt: .75, lostPosition: { x: 110, y: 85 } };
  live.frames[1].contacts.jp.push(loss);
  assert.throws(() => completedReplay(live, seat));
  const end = { ...seat, game: { ...r.state, phase: "end", results: { winner: "draw", jp: 21, us: 20 } } };
  const file = completedReplay(live, end);
  file.reports.push({ side: "us", time: 1, key: "evStart", args: [] });
  for (const edit of [
    x => x.version++, x => x.format += "-save", x => x.state = {}, x => x.definition.sha256 = "bad",
    x => x.scenario.rulesVersion++, x => x.scenario = { ...x.scenario, version: 5, rulesVersion: 4 },
    x => x.historyVersion++, x => x.endTime++, x => x.frames.reverse(), x => x.frames[1].time = .3,
    x => x.frames[1].ships.pop(), x => x.frames[1].ships[1].pos.x = Infinity,
    x => x.frames[0].flights[0].id = "__proto__", x => x.frames[1].flights[0].type = "unknown",
    x => x.frames[1].flights[0].airborne.push({}), x => x.frames[1].contacts.jp = null,
    x => x.frames[1].contacts.jp.at(-1).lostAt = 2,
    x => x.frames[1].contacts.jp.at(-1).lostPosition = { x: 110 },
    x => x.reports[0].side = "all", x => x.reports[0].time = 10, x => x.reports[0].args = null
  ]) {
    const bad = structuredClone(file);
    edit(bad);
    assert.throws(() => validateReplay(bad), /Invalid Midway replay/, String(edit));
  }
  const jp = projectReplay(file, 0, "jp", 1);
  assert.equal(jp.bases.midway.runways, undefined);
  assert.equal(jp.bases.enterprise, undefined);
  assert.ok(jp.events.every(e => e.side === "jp" && e.time === 0));
  const us = projectReplay(file, 0, "us", 2);
  assert.equal(us.midwayIntel, null);
  assert.equal(us.bases.kaga, undefined);
  assert.ok(us.events.every(e => e.side === "us" && e.time === 0));
  const confirmed = projectReplay(file, 1, "jp", 2).contacts.at(-1);
  assert.equal(confirmed.lostAt, loss.lostAt);
  assert.deepEqual(confirmed.lostPosition, loss.lostPosition);
  assert.ok(projectReplay(file, 1, "us", 2).contacts.every(c => c.lostAt == null));
  assert.equal(projectReplay(file, 1, "all", 3).events.length, file.reports.length);
});

const kate = "kaga-kate-1";
const elements = frame => frame.flights.find(g => g.id === kate).airborne;
function card(model, id, key) {
  for (const [i, language] of languages.entries()) {
    const roster = rosterStatus(model, null, k => labels[k][i], String);
    assert.ok(roster.flightStatus(model.flights[id]).includes(labels[key][i]), language + " " + key);
  }
}

for (const [seed, minute] of [[13, 284], [1642, 380]]) {
  test("Kaga Kate 1 is already returning before wave recall at minute " + minute, t => {
    const room = start("us", "ai", seed);
    advance(room, minute);
    const [source] = room.state.flights[kate].elements;
    assert.equal(source.kind, "attack");
    assert.equal(source.returning, true);
    const restored = recover(temporary(t), room);
    for (const r of [room, restored]) advance(r, minute + 1);
    compare(restored, room);
    const payload = replayPayload(ops, { context }, restored);
    for (const n of [minute, minute + 1]) {
      const [sample] = elements(payload.frames[n]);
      assert.equal(sample.returning, true);
      assert.ok(!("target" in sample || "landing" in sample || "order" in sample || "route" in sample));
      for (const side of ["jp", "all"]) card(projectReplay(payload, n, side, 1), kate, "returning");
      const us = projectReplay(payload, n, "us", 2);
      assert.ok(!Object.hasOwn(us.flights, kate));
      assert.ok(us.contacts.every(c => !Object.hasOwn(c, "returning")));
    }
    // The sample preceding the strike still describes an active attack.
    const before = minute - (seed === 13 ? 3 : 1);
    assert.equal(elements(payload.frames[before])[0].returning, false);
    card(projectReplay(payload, before, "jp", 3), kate, "attacking");
  });
}

test("v.07 replay cards require an unambiguous phase across the airborne elements", () => {
  const room = start("us", "pvp");
  advance(room, 1);
  const file = completedReplay(replayPayload(ops, { context }, room), {
    ...room, roomId: room.id, game: { ...room.state, phase: "end", results: { winner: "draw", jp: 0, us: 0 } }
  });
  const flight = file.frames[1].flights.find(g => g.id === "midway-pby-1");
  assert.equal(flight.airborne.length, 3);
  const show = key => card(projectReplay(validateReplay(file), 1, "us", 1), flight.id, key);
  show("searching");
  for (const e of flight.airborne) e.kind = "attack";
  show("attacking");
  flight.airborne[2].returning = true;
  show("airborne");
  flight.airborne.reverse();
  show("airborne");
  for (const e of flight.airborne) e.returning = true;
  show("returning");
  flight.airborne[0].engaged = true;
  show("engaged");
  flight.airborne[0].engaged = false;
  for (const invalid of ["false", 0, null]) {
    flight.airborne[1].returning = invalid;
    assert.throws(() => validateReplay(file), /Invalid Midway replay/);
  }
  delete flight.airborne[1].returning;
  show("airborne");
  for (const e of flight.airborne) delete e.returning;
  show("airborne");
});

test("6/5 resumes unmarked history without backfilling it or accepting a malformed phase", t => {
  const room = start("us", "pvp");
  advance(room, 1);
  const air = frame => frame.flights.find(g => g.id === "midway-pby-1").airborne;
  for (const frame of room.history) for (const g of frame.flights) for (const e of g.airborne) delete e.returning;
  const previous = digest(room.history);
  const restored = recover(temporary(t), room);
  advance(restored, 2);
  assert.equal(digest(restored.history.slice(0, 2)), previous);
  assert.ok(air(restored.history[2]).every(e => e.returning === false));
  const invalid = structuredClone({ ...restored, state: snapshot(restored.state) });
  air(invalid.history[2])[0].returning = "false";
  assert.throws(() => format.recover(invalid, invalid.id), /Invalid Midway replay history/);
  assert.equal(invalid.state.rng, undefined);
});

test("E01 4/3 retains its original airborne frame shape", () => {
  const installed = createCatalog({ library }).main.current;
  assert.equal(installed.scenario.manifest.rulesVersion, 3);
  const state = installed.engine.create({ human: "us", computerSide: "jp" });
  state.randomState = 1642;
  installed.engine.start(state);
  installed.engine.tick(state);
  const frame = ops.capture(() => installed)({ state, history: [] });
  const air = frame.flights.flatMap(g => g.airborne);
  assert.ok(air.length && air.every(e => !Object.hasOwn(e, "returning")));
});

test("binary checkpoints preserve split scouts, launch queues, active fights and private reserve through minute 420", t => {
  const dir = temporary(t);
  const control = start();
  let resumed = start();
  for (const at of [.25, 64.75, 148.25, 154, 154.25, 420]) {
    advance(control, at);
    advance(resumed, at);
    compare(resumed, control);
    resumed = recover(dir, resumed);
    const s = resumed.state;
    assert.equal(s.time, at);
    if (at === .25) {
      const pairs = s.flights["midway-pby-1"].elements;
      assert.equal(pairs.length, 3);
      assert.ok(pairs.every(e => e.count === 2 && e.kind === "search" && e.route.length));
      assert.equal(s.flights["akagi-zero-1"].state, "launching");
    }
    if (at === 64.75) {
      assert.ok(s.engagements.length);
      for (const fight of s.engagements) {
        assert.equal(fight.a.engagement, fight);
        assert.equal(fight.d.engagement, fight);
        assert.ok(s.flights[fight.a.group].elements.includes(fight.a));
      }
    }
    if (at === 148.25) assert.equal(s.flights["akagi-kate-1"].navalReadyAt, 154.25);
  }
  assert.deepEqual(control.state.results, { jp: 33, us: 20, winner: "jp" });
  assert.equal(control.history.length, 421);
  const replay = room => replayPayload(ops, { context }, room);
  const after = replay(resumed);
  assert.equal(digest(after), digest(replay(control)));
  const archive = completedReplay(after, { ...resumed, roomId: resumed.id, game: resumed.state });
  assert.equal(archive.frames.length, 421);
  assert.doesNotMatch(JSON.stringify(archive), /visualSince|idConfusionUsed|confusionAt|navalReadyAt|randomState|privateChart|audit/);
  t.diagnostic(JSON.stringify({ replay: digest(after), frames: after.frames.length, reports: after.reports.length,
    audit: after.audit.length, randomState: resumed.state.randomState, results: resumed.state.results }));
});

for (const seed of [1, 7]) test("reload around visual ages 4, 6 and 8, both seats, seed " + seed, t => {
  const dir = temporary(t);
  const control = start("us", "pvp", seed);
  const s = control.state;
  s.bases.akagi.pos = { ...s.bases.midway.pos };
  s.bases.enterprise.pos = { ...s.bases.midway.pos };
  for (const age of [3.75, 4, 4.25, 5.75, 6, 6.25, 7.75, 8, 8.25]) {
    advance(control, .25 + age);
    const resumed = recover(dir, control);
    const copy = resumed.state;
    for (const [side, ship] of [["us", "akagi"], ["jp", "enterprise"]]) {
      const track = copy.intel[side][ship];
      assert.equal(track.visualSince, .25);
      const wrong = Boolean(copy.idConfusionUsed?.[side]);
      if (side === "us") assert.equal(wrong, seed === 7 && age >= 4);
      assert.equal(track.unitType, age >= (wrong ? 6 : 4) ? "carrier" : undefined);
      assert.equal(track.label, age >= (wrong ? 8 : 6) ? s.bases[ship].name : undefined);
      const projected = visible(resumed, side);
      assert.equal(projected.events[side].filter(e => e.key === "evShipIdentified").length, Number(!!track.label));
    }
    // Probe the next tick without advancing the uninterrupted control twice.
    const expected = M.attachRandom(structuredClone(snapshot(s)));
    M.tick(expected);
    M.tick(copy);
    assert.deepEqual(snapshot(copy), snapshot(expected));
    assert.equal(nextDraw(copy), nextDraw(expected));
    const a = capture(resumed), b = capture({ state: expected, history: [] });
    assert.deepEqual(a, b);
    assert.doesNotMatch(JSON.stringify(a), /visualSince|idConfusionUsed|confusionAt|navalReadyAt/);
    for (const side of ["us", "jp"]) assert.deepEqual(visible(resumed, side), visible({ ...control, state: expected }, side));
  }
});

for (const [mode, fallback] of [["ai", "proceed"], ["pvp", "proceed"], ["pvp", "cancel"]]) {
  test("resume an incomplete wave, wait once and finish against an uninterrupted " + mode + " " + fallback, t => {
    const dir = temporary(t);
    function plan() {
      const room = start("jp", mode);
      const s = room.state;
      const { x, y } = s.bases.akagi.pos;
      const ids = ["akagi-val-1", "kaga-val-1"];
      assert.deepEqual(M.scheduleCoordinated(s, "jp", { ids, target: "midway",
        point: { x: x + 12, y }, route: [], fallback }), ids);
      M.cancelOrder(s.flights[ids[1]]);
      return room;
    }
    const control = plan();
    let resumed = plan();
    const until = mode === "ai" ? 27 : 22;
    for (const at of [6.75, until, 32, 32.25, 420]) {
      advance(control, at);
      advance(resumed, at);
      resumed = recover(dir, resumed);
      compare(resumed, control);
      if (at === until || (mode === "ai" && at === 32)) {
        const [p] = resumed.state.coordinated;
        assert.equal(p.id, "jp-1");
        assert.equal(p.awaiting, mode === "ai");
        assert.equal(resumed.paused, mode === "ai");
        assert.doesNotMatch(JSON.stringify(visible(resumed, "us")), /jp-1|akagi-val|evCoord|deadline|fallback/);
        for (const room of [resumed, control]) {
          assert.ok(M.resolveCoordination(room.state, room.state.coordinated[0], at === until ? "wait" : fallback));
          room.paused = false;
        }
        resumed = recover(dir, resumed);
      }
    }
    assert.equal(resumed.state.phase, "end");
    const decisions = resumed.state.audit.filter(e => ["coordinate", "coordination"].includes(e.kind));
    assert.deepEqual(decisions.map(e => e.decision ?? e.kind), ["coordinate", "wait", fallback]);
    t.diagnostic(JSON.stringify({ mode, fallback, results: resumed.state.results, audit: digest(resumed.state.audit) }));
  });
}
