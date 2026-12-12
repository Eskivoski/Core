"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const scenario = require("./fixtures/t06a/scenario.json");
const { openPaperRoom } = require("./fixtures/t06b/room.cjs");

const east = "a".repeat(24);
const west = "b".repeat(24);
const split = (from, ...elements) => ({ kind: "split", from, elements });
const read = (dir, id) => fs.readFileSync(path.join(dir, id + ".bin"));

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "t06b-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// Check the entire public shape against the authorized deployment, including
// the second Iris and Elm. No room cursor, orders, pending destination or rival.
function checkCounters(roomId, player, counters, parents) {
  const { side } = scenario.players.find(p => p.id === player);
  const entries = scenario.units.filter(unit => unit.side === side);
  assert.deepEqual(new Set(counters.map(c => c.entryId)), new Set(entries.map(u => u.id)));
  assert.equal(new Set(counters.map(c => c.ref.instanceId)).size, counters.length);
  for (const entry of entries) {
    const { id, typeId, designation, affiliation, scale, originId } = entry;
    const parts = counters.filter(c => c.entryId === id);
    assert.deepEqual(parts.flatMap(c => c.elements).sort(), [...entry.elements].sort());
    for (const [i, counter] of parts.entries()) {
      const { ref: { instanceId }, assignmentId, elements } = counter;
      assert.ok(elements.length);
      assert.ok(scenario.assignments.some(a => a.side === side && a.id === assignmentId));
      const expected = {
        ref: { roomId, scenarioId: scenario.scenarioId, typeId, instanceId },
        entryId: id, designation, affiliation, scale, originId, assignmentId, elements
      };
      if (instanceId !== id) {
        assert.ok(parents.has(instanceId));
        expected.parentId = parents.get(instanceId);
      }
      if (parts.length > 1) expected.part = { index: i + 1, total: parts.length };
      assert.deepEqual(counter, expected);
    }
  }
}

function exercise(directory, id) {
  const parents = new Map();
  const events = [];
  const history = [{ time: 0, at: 0 }];

  function run(options) {
    const result = spawnSync(process.execPath, [path.join(__dirname, "fixtures/t06b/process.cjs")], {
      input: JSON.stringify({ directory, id, ...options }), encoding: "utf8", timeout: 10000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  }

  function checkSave() {
    const saved = v8.deserialize(read(directory, id));
    assert.deepEqual(saved.history, history);
    assert.deepEqual(JSON.parse(saved.state.lineage), { roomId: id, definition: scenario, events });
    assert.equal(saved.state.time, history.at(-1).time);
  }

  let last = run({ create: true }).after;
  checkSave();
  for (const player of ["ada", "bea"]) {
    checkCounters(id, player, last[player].current, parents);
    assert.deepEqual(last[player].frames, [{ time: 0, counters: last[player].current }]);
  }

  // The expected replay is accumulated from live views, never from the save.
  function advance(step, visibleTo) {
    const { before, after } = run({ step });
    assert.deepEqual(before, last);
    const event = step.order ? { kind: "order", playerId: step.player, order: step.order } :
      { kind: "assignmentEffective", from: step.from, assignmentId: step.assignmentId };
    if (step.order?.kind === "split") {
      const known = new Set(before[step.player].current.map(c => c.ref.instanceId));
      const added = after[step.player].current.filter(c => !known.has(c.ref.instanceId));
      assert.equal(added.length, 1);
      event.childId = added[0].ref.instanceId;
      assert.ok(!parents.has(event.childId));
      parents.set(event.childId, step.order.from.instanceId);
    }
    events.push(event);
    history.push({ time: step.time, at: events.length });
    checkSave();
    for (const player of ["ada", "bea"]) {
      if (player !== visibleTo) {
        assert.deepEqual(after[player], before[player]);
        continue;
      }
      const { current, frames } = after[player];
      checkCounters(id, player, current, parents);
      assert.notDeepEqual(current, before[player].current);
      assert.deepEqual(frames, [...before[player].frames, { time: step.time, counters: current }]);
    }
    last = after;
  }

  return {
    order(time, player, order) {
      advance({ time, player, order }, order.kind === "reassign" ? undefined : player);
    },
    confirm(time, player, from, assignmentId) {
      advance({ time, from, assignmentId }, player);
    },
    iris: () => last.ada.current.filter(c => c.entryId === "iris"),
    fern: () => last.bea.current,
    verify() {
      const bytes = read(directory, id);
      assert.deepEqual(run({}).before, last);
      assert.deepEqual(read(directory, id), bytes);
      return last;
    }
  };
}

test("fresh processes resume pending effects, both merges and a new split with independent replays", t => {
  const dir = temporary(t);
  const first = exercise(dir, east);
  const second = exercise(dir, west);
  const a = first.iris()[0].ref;
  const other = second.iris()[0].ref;
  assert.deepEqual(other, { ...a, roomId: west });
  second.order(1, "ada", split(other, "b"));
  const independent = read(dir, west);

  first.order(1, "ada", split(a, "d", "e", "f"));
  const b = first.iris()[1].ref;
  assert.equal(first.iris()[1].parentId, a.instanceId);
  assert.notEqual(b.instanceId, second.iris()[1].ref.instanceId);
  first.order(2, "ada", { kind: "reassign", from: b, assignmentId: "harbour" });
  const pending = openPaperRoom(dir, east);
  assert.throws(() => pending.order(2, "ada", split(b, "e")), /Pending/);
  assert.throws(() => pending.confirmAssignment(2, b, "orchard"), /No matching request/);
  first.order(2, "bea", split(first.fern()[0].ref, "y"));
  const red = first.fern()[1].ref;
  assert.equal(first.fern()[1].parentId, "fern");
  assert.deepEqual(first.iris().map(c => c.assignmentId), ["orchard", "orchard"]);
  first.confirm(3, "ada", b, "harbour");
  assert.deepEqual(first.iris().map(c => c.assignmentId), ["orchard", "harbour"]);
  assert.throws(() => openPaperRoom(dir, east).confirmAssignment(3, b, "harbour"), /No matching request/);

  first.order(3, "ada", split(b, "f"));
  const c = first.iris()[2].ref;
  assert.equal(first.iris()[2].parentId, b.instanceId);
  assert.deepEqual(first.iris()[2].part, { index: 3, total: 3 });
  first.order(4, "ada", { kind: "reorganize", from: b, to: c, elements: ["e"] });
  assert.deepEqual(first.iris().map(unit => unit.elements), [["a", "b", "c"], ["d"], ["f", "e"]]);
  first.order(4, "ada", { kind: "merge", from: b, to: c });
  assert.deepEqual(first.iris().map(unit => unit.ref), [a, c]);
  assert.deepEqual(first.iris()[1].part, { index: 2, total: 2 });
  assert.deepEqual(first.iris()[1].elements, ["f", "e", "d"]);
  first.order(5, "ada", { kind: "reassign", from: a, assignmentId: "harbour" });
  first.order(5, "bea", { kind: "reassign", from: red, assignmentId: "spring" });
  first.confirm(5, "bea", red, "spring");
  assert.equal(first.fern()[1].assignmentId, "spring");
  first.confirm(6, "ada", a, "harbour");
  first.order(6, "ada", { kind: "merge", from: a, to: c });
  assert.deepEqual(first.iris().map(unit => unit.ref), [c]);
  assert.ok(!Object.hasOwn(first.iris()[0], "part"));
  assert.equal(first.iris()[0].parentId, b.instanceId);
  assert.equal(first.iris()[0].assignmentId, "harbour");
  first.order(7, "ada", split(c, "c", "f"));
  const d = first.iris()[1].ref;
  assert.equal(first.iris()[1].parentId, c.instanceId);
  assert.equal(new Set([a, b, c, d].map(ref => ref.instanceId)).size, 4);
  assert.deepEqual(first.iris().map(unit => unit.assignmentId), ["harbour", "harbour"]);

  const { ada, bea } = first.verify();
  assert.deepEqual(ada.frames.map(frame => frame.time), [0, 1, 3, 3, 4, 4, 6, 6, 7]);
  assert.deepEqual(bea.frames.map(frame => frame.time), [0, 2, 5]);
  const resumed = openPaperRoom(dir, east);
  for (const ref of [a, b]) assert.throws(() => resumed.order(8, "ada", split(ref, "a")), /retired/);
  assert.throws(() => resumed.order(8, "bea", split(c, "a")), /Foreign/);
  assert.throws(() => openPaperRoom(dir, west).order(2, "ada", split(a, "c")), /Wrong unit reference/);
  assert.deepEqual(read(dir, west), independent);
  second.verify();
});

test("perspective reads reject nonparticipants and return detached frames", t => {
  const dir = temporary(t);
  const room = openPaperRoom(dir, east, { create: true });
  room.order(1, "ada", split(room.current("ada")[0].ref, "a"));
  room.save();
  const restored = openPaperRoom(dir, east);
  for (const id of ["auto", "unknown", undefined]) {
    assert.throws(() => restored.current(id), /human/);
    assert.throws(() => restored.replay(id), /human/);
  }
  const frames = restored.replay("ada");
  frames[0].counters[0].elements.pop();
  frames[1].counters[0].ref.roomId = west;
  assert.deepEqual(restored.replay("ada"), room.replay("ada"));
  assert.deepEqual(restored.current("ada"), room.current("ada"));
});

test("incompatible T03 headers, journals and captures survive recovery and neighbouring writes byte for byte", t => {
  const dir = temporary(t);
  const room = openPaperRoom(dir, east, { create: true });
  const neighbour = openPaperRoom(dir, west, { create: true });
  const root = room.current("ada")[0].ref;
  room.order(1, "ada", split(root, "b"));
  const child = room.current("ada").find(c => c.parentId === "iris").ref;
  room.order(2, "ada", { kind: "merge", from: child, to: root });
  room.order(3, "ada", split(root, "c"));
  room.save();
  const original = read(dir, east);
  const file = path.join(dir, east + ".bin");

  function preserved(bytes, error, options) {
    fs.writeFileSync(file, bytes);
    assert.throws(() => openPaperRoom(dir, east, options), error);
    assert.throws(() => openPaperRoom(dir, east, { create: true }), /already exists/);
    neighbour.save();
    assert.deepEqual(read(dir, east), bytes);
  }

  preserved(original, /Incompatible definition/, { scenario: { ...scenario, allowReassignment: false } });
  preserved(original.subarray(0, 10), /deserialize/i);
  function alterJournal(saved, change) {
    const journal = JSON.parse(saved.state.lineage);
    change(journal);
    saved.state.lineage = JSON.stringify(journal);
  }
  for (const [change, error] of [
    [r => r.id = west, /Invalid room header/],
    [r => r.activeAt = NaN, /Invalid room header/],
    [r => r.scenario.rulesVersion++, /Incompatible scenario/],
    [r => r.definition.sha256 = "0".repeat(64), /Incompatible definition/],
    [r => r.saveVersion++, /Incompatible saveVersion/],
    [r => r.historyVersion++, /Incompatible historyVersion/],
    [r => delete r.historyVersion, /Incompatible historyVersion/],
    [r => {
      delete r.saveVersion;
      delete r.historyVersion;
      delete r.definition;
    }, /No unversioned/],
    [r => delete r.state.lineage, /Missing lineage/],
    [r => alterJournal(r, j => j.roomId = west), /Wrong room/],
    [r => alterJournal(r, j => j.definition.allowReassignment = false), /Wrong scenario/],
    [r => alterJournal(r, j => j.events[0].order.from.roomId = west), /Wrong unit reference/],
    [r => alterJournal(r, j => j.events[2].childId = child.instanceId), /Duplicate ID/],
    [r => alterJournal(r, j => j.events[2].order.elements = ["c", "c"]), /Duplicate element/],
    [r => r.history.pop(), /Incomplete history/],
    [r => r.history[1].at++, /Invalid capture order/],
    [r => r.history[2].time = 0, /Invalid capture time/],
    [r => r.state.time++, /Invalid room time/]
  ]) {
    const saved = v8.deserialize(original);
    change(saved);
    preserved(v8.serialize(saved), error);
  }
  fs.writeFileSync(file, original);
  assert.deepEqual(openPaperRoom(dir, east).replay("ada"), room.replay("ada"));
  assert.deepEqual(read(dir, east), original);
  assert.deepEqual(openPaperRoom(dir, west).current("ada"), neighbour.current("ada"));
});
