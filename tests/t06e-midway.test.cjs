"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize } = require("node:v8");
const { runInNewContext } = require("node:vm");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters } = require("../server/adapters/midway-1942/counters.cjs");
const { openExercise } = require("./fixtures/t06e/midway.cjs");
const { library, midway } = require("./scenario-fixture.cjs");

const root = process.env.M04_LIBRARY_DIR || library;
const load = () => loadScenario(root, midway);
const scenario = load();
const options = scenario.map.chart || process.env.M04_LIBRARY_DIR ? {} : { skip: "Set M04_LIBRARY_DIR to Library M04" };
const roomId = "e".repeat(24);
const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2";
const family = units => units.filter(unit => unit.counter.entryId === first);
const read = (room, player) => ({ current: room.current(player), replay: room.replay(player) });

function exercise(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "t06e-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return {
    room: openExercise(directory, roomId, scenario, true),
    reopen: (content = load()) => openExercise(directory, roomId, content),
    bytes: () => fs.readFileSync(path.join(directory, roomId + ".bin"))
  };
}

test("T06E two Yorktown entries match Midway's opening counters without implying a split", options, t => {
  assert.ok(scenario.map.chart);
  const { room } = exercise(t);
  const { engine } = createSimulation(scenario);
  const game = engine.create({ human: "us", rng: () => 0.5 });
  const opening = projectCounters(scenario, Object.values(game.bases), Object.values(game.flights));
  const us = room.current("ada");
  assert.deepEqual(us.map(unit => unit.counter.instanceId), [first, second, "midway-wildcat-1"]);
  const jp = room.current("bea");
  assert.deepEqual(jp.map(unit => unit.counter.instanceId), ["akagi-zero-1"]);
  for (const { ref, elements, counter, parentId } of [...us, ...jp]) {
    const { scenarioId, typeId, instanceId } = counter;
    assert.deepEqual(ref, { roomId, scenarioId, typeId, instanceId });
    assert.equal(scenarioId, midway);
    assert.equal(counter.entryId, instanceId);
    assert.equal(scenario.elements.get(midway + ".instance." + instanceId), typeId);
    assert.equal(elements.length, game.flights[instanceId].count);
    assert.deepEqual(counter, opening.get(instanceId));
    assert.equal(parentId, undefined);
    assert.ok(!Object.hasOwn(counter, "part"));
  }

  const visual = JSON.parse(fs.readFileSync(path.join(root, "units/visual-profiles.json")));
  const wildcat = JSON.parse(fs.readFileSync(path.join(root, "units/air/wildcat.json")));
  const svg = fs.readFileSync(path.join(root, wildcat.silhouette), "utf8");
  for (const { counter } of us.slice(0, 2)) {
    assert.equal(counter.typeId, wildcat.id);
    assert.equal(counter.originId, "yorktown");
    assert.equal(counter.assignmentId, "yorktown");
    assert.equal(counter.designation, "VF-3");
    assert.equal(counter.affiliation, "us-navy-air");
    const id = visual.defaults[counter.affiliation];
    const { face, ink } = wildcat.colors ?? visual.profiles[id];
    assert.deepEqual(counter.profile, { id, face, ink });
    assert.equal(counter.silhouetteKey, wildcat.key);
    assert.ok(svg.includes('d="' + scenario.artwork[counter.silhouetteKey] + '"'));
  }
  assert.equal(us[2].counter.typeId, wildcat.id);
  assert.equal(us[2].counter.affiliation, "us-marine-air");
  assert.throws(() => room.order("ada", { kind: "merge", from: us[0].ref, to: us[1].ref }), /Different lineage/);
});

test("T06E confirmed homes, reorganization and reunion replay with the surviving child's identity", options, t => {
  const { room, reopen, bytes } = exercise(t);
  const opening = room.current("ada");
  const [{ ref: from, elements, counter: original }, ...independent] = opening;
  const other = read(room, "bea");
  assert.deepEqual(other.replay, [{ time: 0, units: other.current }]);
  const frames = [{ time: 0, units: opening }];
  const kept = elements.slice(0, 7);
  const moved = elements.slice(7);
  room.order("ada", { kind: "split", from, elements: moved });
  const [, child] = family(room.current("ada"));
  const to = child.ref;
  assert.deepEqual(to, { ...from, instanceId: to.instanceId });
  assert.ok(!scenario.counters.has(to.instanceId));

  // Compare entire counter records with the original, changing only fields
  // that this step should affect. Keep the live snapshots as the replay oracle.
  function check(activeRoom, home, childHome, selected) {
    const units = activeRoom.current("ada");
    const parts = family(units);
    const remaining = elements.filter(id => !selected.includes(id));
    const expected = [];
    if (remaining.length) expected.push({
      ref: from, elements: remaining, counter: { ...original, assignmentId: home, part: { index: 1, total: 2 } }
    });
    const counter = { ...original, instanceId: to.instanceId, assignmentId: childHome };
    if (remaining.length) counter.part = { index: 2, total: 2 };
    expected.push({ ref: to, elements: selected, counter, parentId: first });
    assert.deepEqual(parts, expected);
    assert.deepEqual(units.filter(u => u.counter.entryId !== first), independent);
    assert.deepEqual(read(activeRoom, "bea"), other);
    frames.push({ time: 0, units });
    assert.deepEqual(activeRoom.replay("ada"), frames);
  }

  check(room, "yorktown", "yorktown", moved);
  room.order("ada", { kind: "reassign", from: to, assignmentId: "midway" });
  room.save();
  const resumed = reopen();
  assert.deepEqual(read(resumed, "ada"), { current: frames.at(-1).units, replay: frames });
  assert.throws(() => resumed.confirmAssignment(from, "midway"), /No matching request/);
  resumed.confirmAssignment(to, "midway");
  check(resumed, "yorktown", "midway", moved);
  assert.throws(() => resumed.order("ada", { kind: "merge", from, to }), /Incompatible/);

  resumed.order("ada", { kind: "reassign", from, assignmentId: "midway" });
  assert.deepEqual(resumed.current("ada"), frames.at(-1).units);
  resumed.confirmAssignment(from, "midway");
  check(resumed, "midway", "midway", moved);
  resumed.order("ada", { kind: "reorganize", from, to, elements: [kept[0]] });
  check(resumed, "midway", "midway", [...moved, kept[0]]);
  resumed.order("ada", { kind: "merge", from, to });
  check(resumed, null, "midway", [...moved, ...kept]);
  resumed.save();
  const saved = bytes();
  assert.doesNotMatch(deserialize(saved).state.lineage, /"part"|"profile"|"silhouetteKey"/);
  const restored = reopen();
  assert.deepEqual(read(restored, "ada"), { current: frames.at(-1).units, replay: frames });
  assert.deepEqual(read(restored, "bea"), other);
  assert.throws(() => restored.order("ada", { kind: "split", from, elements: moved }), /retired/);
  const changed = load();
  changed.artwork.wildcat = changed.artwork.zero;
  assert.throws(() => reopen(changed), /Incompatible definition/);
  assert.deepEqual(bytes(), saved);
});

test("T06E partial reunion renumbers a grandchild without rewriting the earlier fraction", options, t => {
  const { room, reopen } = exercise(t);
  const [unit] = room.current("ada");
  const parts = () => family(room.current("ada"));
  const moved = unit.elements.slice(-4);
  room.order("ada", { kind: "split", from: unit.ref, elements: moved });
  const [, child] = parts();
  room.order("ada", { kind: "split", from: child.ref, elements: moved.slice(-2) });
  const thirds = parts();
  const last = thirds[2];
  assert.equal(last.parentId, child.ref.instanceId);
  assert.deepEqual(last.counter.part, { index: 3, total: 3 });
  room.order("ada", { kind: "merge", from: child.ref, to: last.ref });
  const [original, survivor] = parts();
  assert.deepEqual(original.counter, { ...unit.counter, part: { index: 1, total: 2 } });
  assert.deepEqual(survivor.counter, { ...last.counter, part: { index: 2, total: 2 } });
  assert.equal(survivor.parentId, child.ref.instanceId);
  room.save();
  const restored = reopen();
  assert.deepEqual(family(restored.replay("ada").at(-2).units), thirds);
  assert.deepEqual(family(restored.current("ada")), [original, survivor]);
});

test("T06E zoom and interleaved orders reveal neither rival members nor extra frames", options, t => {
  const { room, reopen } = exercise(t);
  const [us] = room.current("ada");
  const [jp] = room.current("bea");
  const before = read(room, "bea");
  const split = ({ ref, elements }) => ({ kind: "split", from: ref, elements: elements.slice(-2) });
  assert.throws(() => room.order("bea", split(us)), /Foreign/);
  room.order("ada", split(us));
  const divided = read(room, "ada");
  assert.deepEqual(read(room, "bea"), before);
  room.order("bea", split(jp));
  assert.deepEqual(read(room, "ada"), divided);
  const bea = read(room, "bea");
  assert.deepEqual(bea.replay, [...before.replay, { time: 0, units: bea.current }]);
  assert.deepEqual(bea.current.map(u => u.counter.part), [{ index: 1, total: 2 }, { index: 2, total: 2 }]);
  // The next visible frame must not encode a gap or count the other side's split.
  const [, child] = family(divided.current);
  room.order("ada", { kind: "reorganize", from: us.ref, to: child.ref, elements: [us.elements[0]] });
  const ada = read(room, "ada");
  assert.deepEqual(ada.replay, [...divided.replay, { time: 0, units: ada.current }]);
  assert.deepEqual(read(room, "bea"), bea);
  assert.deepEqual(family(ada.current).map(u => u.counter), family(divided.current).map(u => u.counter));
  assert.doesNotMatch(JSON.stringify(bea), /wildcat|yorktown|VF-3/);
  assert.doesNotMatch(JSON.stringify(ada), /akagi|A6M2|jp-navy-air/);
  assert.throws(() => room.order("ada", { kind: "zoom", from: us.ref }), /Unknown order/);

  const source = fs.readFileSync(path.join(__dirname, "../interface/web/interface.js"), "utf8");
  const viewport = runInNewContext(source + "\nEskivoskiInterface").createMapViewport(
    { width: 390, height: 740 }, scenario.map);
  const scales = [];
  function render() {
    scales.push(viewport.camera.zoom);
    assert.deepEqual(read(room, "ada"), ada);
    assert.deepEqual(read(room, "bea"), bea);
  }
  for (const factor of [3, 2, 0.1]) {
    viewport.zoomWithButton(factor, () => { viewport.reset(); render(); }, render);
  }
  assert.deepEqual(scales, [3, 6, 1]);
  room.save();
  const restored = reopen();
  assert.deepEqual(read(restored, "ada"), ada);
  assert.deepEqual(read(restored, "bea"), bea);
  const copy = restored.replay("ada");
  copy[0].units[0].counter.profile.id = "changed";
  copy[1].units[0].counter.part.index = 9;
  assert.deepEqual(read(restored, "ada"), ada);
});

test("T06E a Midway diversion keeps its identity while only a human split gets part numbers", options, t => {
  const { room } = exercise(t);
  const { engine } = createSimulation(scenario);
  const game = engine.create({ human: "us", rng: () => 0.5 });
  assert.ok(engine.start(game));
  const flight = game.flights[first];
  flight.state = "air";
  flight.elements = ["yorktown", "midway"].map((landing, index) => ({
    landing, count: index ? 6 : flight.count - 6, status: "landed", serviceRemaining: 25, landedAt: game.time,
    ...(engine.draftMissions ? { ammo: engine.fighterAmmo } : {})
  }));
  engine.tick(game);
  const diverted = Object.values(game.flights).find(group => group.name.diverted);
  const native = projectCounters(scenario, [], [diverted, flight]);
  assert.equal(native.get(first).part, undefined);
  assert.equal(native.get(diverted.id).part, undefined);
  assert.equal(native.get(diverted.id).entryId, first);
  assert.equal(diverted.base, "midway");
  assert.equal(native.get(diverted.id).assignmentId, engine.draftMissions ? "yorktown" : "midway");
  assert.equal(projectCounters(scenario, [], [{ ...diverted, name: flight.name }]).size, 0);

  const [unit] = family(room.current("ada"));
  assert.ok(!unit.counter.part);
  const from = { ...unit.ref, instanceId: diverted.id };
  const elements = unit.elements.slice(-6);
  assert.throws(() => room.order("ada", { kind: "split", from, elements }), /Unknown or retired/);
  room.order("ada", { kind: "split", from: unit.ref, elements });
  const [parent, child] = family(room.current("ada"));
  assert.deepEqual(parent.counter, { ...native.get(first), part: { index: 1, total: 2 } });
  assert.equal(child.parentId, first);
  assert.notEqual(child.ref.instanceId, diverted.id);
  assert.deepEqual(child.counter, { ...native.get(diverted.id), instanceId: child.ref.instanceId,
    assignmentId: "yorktown", part: { index: 2, total: 2 } });
  assert.equal(projectCounters(scenario, [], [{ ...flight, id: child.ref.instanceId }]).size, 0);
});
