"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters } = require("../server/adapters/midway-1942/counters.cjs");
const organization = require("../server/adapters/midway-1942/organization.cjs");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const catalog = createCatalog({ library });
const e01 = catalog.main.current;
const preview = createMapPreview(library);
const counts = flights => Object.fromEntries(Object.values(flights).map(group => [group.id, group.count]));
const total = flights => Object.values(flights).reduce((sum, group) => sum + group.count, 0);

test("E01 retains 558 aircraft and only six full-game strengths differ in the 566-aircraft preview", () => {
  const original = e01.engine.create().flights;
  const candidate = preview.engine.create().flights;
  assert.deepEqual(Object.keys(candidate), Object.keys(original));
  assert.equal(total(original), 558);
  assert.equal(total(candidate), 566);
  const deltas = Object.fromEntries(Object.keys(original)
    .filter(id => candidate[id].count !== original[id].count)
    .map(id => [id, [original[id].count, candidate[id].count]]));
  assert.deepEqual(deltas, {
    "enterprise-sbd-1": [12, 13], "enterprise-sbd-2": [12, 13], "hornet-sbd-1": [12, 13],
    "hornet-sbd-2": [12, 13], "yorktown-sbd-1": [12, 14], "yorktown-sbd-2": [12, 14]
  });
  assert.equal(original["tone-e13a-2"].name.designation, undefined);
});

test("both demo seats in each definition use only the 23 explicitly sized demo groups", () => {
  const expected = {
    "akagi-zero-1": 12, "akagi-zero-2": 12, "akagi-val-1": 12, "akagi-kate-1": 14, "akagi-katescout-1": 1,
    "kaga-zero-1": 14, "kaga-zero-2": 13, "kaga-val-1": 11, "kaga-kate-1": 11, "kaga-katescout-1": 1,
    "tone-e13a-1": 1, "tone-e13a-2": 1,
    "yorktown-wildcat-1": 13, "yorktown-wildcat-2": 12, "yorktown-sbd-1": 12, "yorktown-sbd-2": 12,
    "yorktown-sbdscout-1": 10, "yorktown-tbd-1": 12,
    "midway-pby-1": 4, "midway-pby-2": 4, "midway-buffalo-1": 10, "midway-sbd-1": 12, "midway-avenger-1": 6
  };
  for (const { engine } of [e01, preview]) {
    for (const human of ["us", "jp"]) {
      const state = engine.create({ human, computerSide: engine.other(human), demo: true });
      assert.deepEqual(counts(state.flights), expected);
      assert.equal(total(state.flights), 210);
      assert.ok(engine.start(state));
      assert.deepEqual(counts(state.flights), expected);
      for (const id of ["midway-pby-1", "midway-pby-2"]) {
        assert.equal(state.flights[id].state, "air");
        assert.equal(total(state.flights[id].elements), 4);
      }
    }
  }
});

test("the full preview starts two Catalinas airborne and holds the second Tone scout until minute 30", () => {
  const { engine } = preview;
  for (const human of ["jp", "us"]) {
    const state = engine.create({ human, computerSide: engine.other(human) });
    state.randomState = 1642;
    const tone = state.flights["tone-e13a-2"];
    assert.equal(tone.firstLaunchAt, 30);
    assert.equal(tone.name.designation, "Tone No. 4");
    assert.equal(tone.name.section, 2);
    assert.ok(engine.start(state));
    const airborne = Object.values(state.flights).filter(group => group.state === "air");
    assert.deepEqual(airborne.map(group => group.id), ["midway-pby-1", "midway-pby-2"]);
    for (const patrol of airborne) {
      assert.deepEqual(patrol.elements.map(element => element.count), [2, 2, 2]);
    }
    while (state.time < 29.75) {
      engine.tick(state);
      assert.equal(tone.sorties, 0);
    }
    for (let tick = 0; !tone.sorties && tick < 240; tick++) engine.tick(state);
    assert.equal(tone.sorties, 1);
    const departure = state.events.jp.find(event => event.key === "evLaunch" && event.args[0] === tone.name);
    assert.ok(departure && departure.time >= 30);
  }
});

test("preview organization, recombination and diversion preserve history, assignments and counts in replay", () => {
  const { engine, scenario } = preview;
  const state = engine.create();
  state.randomState = 1642;
  const room = { id: "8".repeat(24), state, history: [], organization: true,
    ready: {}, seats: { us: {} }, mode: "pvp", hostSide: "us", activeAt: 1 };
  const source = state.flights["yorktown-wildcat-1"];
  const peer = state.flights["yorktown-wildcat-2"];
  const scout = state.flights["yorktown-sbdscout-1"];
  const ops = serverOperations();
  const capture = ops.capture(() => preview);
  const command = (action, from, other) => organization.apply(preview, room, "us",
    { kind: "organization", action, from, ...other });
  const liveCounters = () => projectCounters(scenario, Object.values(state.bases), Object.values(state.flights),
    organization.partNumbers(state.audit));
  assert.ok(engine.start(state));
  capture(room);
  assert.ok(command("split", source.id, { count: 5 }));
  const { childId } = state.audit.at(-1);
  const child = state.flights[childId];
  assert.deepEqual(child.lineage, { entryId: source.id, parentId: source.id });
  assert.deepEqual([source.count, child.count], [8, 5]);
  assert.equal(child.name.designation, source.name.designation);
  assert.equal(child.name.section, source.name.section);
  assert.equal(command("merge", childId, { to: peer.id }), false);
  assert.deepEqual(liveCounters().get(childId).part, { index: 2, total: 2 });
  capture(room);
  assert.ok(command("merge", source.id, { to: childId }));
  assert.equal(state.flights[childId], undefined);
  assert.equal(source.count, 13);
  assert.equal(liveCounters().get(source.id).part, undefined);
  capture(room);

  // Isolate the real recovery reconciliation with two scout elements that
  // have already touched down. No transit or combat participates in this case.
  scout.state = "air";
  scout.elements = ["yorktown", "enterprise"].map(landing => ({
    status: "landed", count: 2, landing, serviceRemaining: 25, landedAt: state.time
  }));
  engine.tick(state);
  const diversion = Object.values(state.flights).find(group => group.name.diverted);
  assert.deepEqual(diversion.lineage, { entryId: scout.id, parentId: scout.id });
  assert.equal(diversion.base, "enterprise");
  assert.equal(diversion.origin, scout.origin);
  assert.equal(diversion.name.qualifier, "squadronReconDetachment");
  const live = liveCounters().get(diversion.id);
  assert.equal(live.assignmentId, scout.home);
  assert.equal(live.parentId, scout.id);
  assert.equal(live.part, undefined);
  capture(room);

  // Use the server's capture and replay projection on an in-memory history.
  const { frames } = replayPayload(ops, { context: () => preview }, room);
  assert.equal(frames.length, 4);
  for (const frame of frames) {
    assert.equal(total(frame.flights), 566);
    assert.equal(frame.flights.reduce((sum, group) => sum + group.initial, 0), 566);
    assert.equal(frame.flights.find(group => group.id === peer.id).name.section, 2);
  }
  const find = (frame, id) => frames[frame].flights.find(group => group.id === id);
  assert.equal(find(0, childId), undefined);
  assert.equal(find(0, source.id).count, 13);
  assert.deepEqual(find(1, childId).lineage, child.lineage);
  assert.deepEqual(find(1, childId).counter.part, { index: 2, total: 2 });
  assert.equal(find(1, childId).count, 5);
  assert.equal(find(2, childId), undefined);
  assert.equal(find(2, source.id).count, 13);
  assert.equal(find(2, source.id).counter.part, undefined);
  assert.equal(find(2, scout.id).count, 4);
  const detached = find(3, diversion.id);
  assert.deepEqual(detached.lineage, diversion.lineage);
  assert.deepEqual(detached.name, diversion.name);
  assert.deepEqual(detached.counter, live);
  assert.equal(detached.count + find(3, scout.id).count, 4);
});

test("a flown preview transfer changes base and home while retaining the original group identity", () => {
  const { engine, scenario } = preview;
  const state = engine.create();
  state.randomState = 1642;
  const group = state.flights["yorktown-wildcat-1"];
  const { id, name, count, origin } = structuredClone(group);
  assert.ok(engine.start(state));
  // Hornet starts with nine free places. Launch its CAP before the 13 arrive.
  assert.deepEqual(engine.order(state, "us", ["hornet-wildcat-1"], { kind: "patrol" }), ["hornet-wildcat-1"]);
  assert.deepEqual(engine.order(state, "us", [id], { kind: "transfer", target: "hornet" }), [id]);
  assert.equal(group.home, origin);
  for (let tick = 0; group.home !== "hornet" && tick < 240; tick++) engine.tick(state);
  assert.deepEqual([group.id, group.name, group.count, group.origin], [id, name, count, origin]);
  assert.equal(group.base, "hornet");
  assert.equal(group.home, "hornet");
  assert.equal(group.sorties, 1);
  const counter = projectCounters(scenario, Object.values(state.bases), [group]).get(id);
  assert.equal(counter.entryId, id);
  assert.equal(counter.originId, origin);
  assert.equal(counter.assignmentId, "hornet");
});
