"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openRoom } = require("./fixtures/t06a/lineage.cjs");
const scenario = require("./fixtures/t06a/scenario.json");

const iris = { roomId: "east", scenarioId: "paper-sky", typeId: "kite", instanceId: "iris" };
const parts = (room, at) => room.view("ada", at).filter(unit => unit.entryId === "iris");
const labels = units => units.map(({ part }) => part && part.index + "/" + part.total);

function assertConserved(room, at) {
  for (const { id, side, human } of scenario.players) {
    if (!human) continue;
    const visible = room.view(id, at);
    const expected = scenario.units.filter(unit => unit.side === side);
    assert.deepEqual(new Set(visible.map(unit => unit.entryId)), new Set(expected.map(unit => unit.id)));
    for (const entry of expected) {
      const family = visible.filter(unit => unit.entryId === entry.id);
      assert.deepEqual(family.flatMap(unit => unit.elements).sort(), [...entry.elements].sort());
      for (const unit of family) {
        assert.ok(unit.elements.length > 0);
        assert.equal(unit.ref.typeId, entry.typeId);
        for (const key of ["originId", "affiliation", "designation", "scale"]) {
          assert.equal(unit[key], entry[key]);
        }
      }
    }
  }
}

test("a human splits, reassigns one part, reorganizes, merges twice and splits the survivor again", () => {
  const room = openRoom("east", scenario);
  const order = command => room.order("ada", command);
  const before = room.view("ada");
  assert.deepEqual(before[0].ref, iris);
  assert.ok(before.every(unit => !Object.hasOwn(unit, "part")));

  order({ kind: "split", from: iris, elements: ["d", "e", "f"] });
  const first = parts(room);
  const detached = first[1].ref;
  assert.deepEqual(first[0].ref, iris);
  assert.deepEqual(detached, { ...iris, instanceId: detached.instanceId });
  assert.notEqual(detached.instanceId, iris.instanceId);
  assert.equal(first[1].parentId, iris.instanceId);
  assert.deepEqual(labels(first), ["1/2", "2/2"]);
  assert.deepEqual(first.map(unit => unit.elements), [["a", "b", "c"], ["d", "e", "f"]]);

  order({ kind: "reassign", from: detached, assignmentId: "harbour" });
  assert.deepEqual(parts(room), first);
  room.confirmAssignment(detached, "harbour");
  assert.deepEqual(parts(room), [first[0], { ...first[1], assignmentId: "harbour" }]);

  order({ kind: "split", from: detached, elements: ["f"] });
  const third = parts(room)[2];
  assert.equal(third.parentId, detached.instanceId);
  assert.equal(third.assignmentId, "harbour");
  assert.deepEqual(labels(parts(room)), ["1/3", "2/3", "3/3"]);
  order({ kind: "reorganize", from: detached, to: third.ref, elements: ["e"] });
  assert.deepEqual(parts(room).map(unit => unit.elements), [["a", "b", "c"], ["d"], ["f", "e"]]);

  order({ kind: "merge", from: detached, to: third.ref });
  const partial = parts(room);
  assert.deepEqual(labels(partial), ["1/2", "2/2"]);
  assert.deepEqual(partial[1].ref, third.ref);
  assert.deepEqual(partial[1].elements, ["f", "e", "d"]);
  assert.deepEqual(partial.map(unit => unit.assignmentId), ["orchard", "harbour"]);

  order({ kind: "reassign", from: iris, assignmentId: "harbour" });
  room.confirmAssignment(iris, "harbour");
  order({ kind: "merge", from: iris, to: third.ref });
  const united = parts(room);
  assert.equal(united.length, 1);
  assert.ok(!Object.hasOwn(united[0], "part"));
  assert.deepEqual(united[0].ref, third.ref);
  assert.equal(united[0].entryId, "iris");
  assert.equal(united[0].assignmentId, "harbour");

  const restored = openRoom("east", scenario, room.serialize());
  restored.order("ada", { kind: "split", from: third.ref, elements: ["c", "f"] });
  const again = parts(restored);
  assert.deepEqual(labels(again), ["1/2", "2/2"]);
  assert.deepEqual(again[0].ref, third.ref);
  assert.equal(again[1].parentId, third.ref.instanceId);
  assert.equal(new Set([iris, detached, third.ref, again[1].ref].map(ref => ref.instanceId)).size, 4);
  assert.deepEqual(restored.view("ada").filter(unit => unit.entryId !== "iris"), before.slice(1));

  const saved = restored.serialize();
  const { events } = JSON.parse(saved);
  assert.equal(events.length, 10);
  assert.equal(events[0].playerId, "ada");
  assert.equal(events[0].childId, detached.instanceId);
  assert.deepEqual(events[5].order, { kind: "merge", from: detached, to: third.ref });
  assert.doesNotMatch(saved, /"part"|[123]\/[23]/);
  const replay = openRoom("east", scenario, saved);
  assert.equal(replay.serialize(), saved);
  assert.deepEqual(replay.view("ada", 0), before);
  assert.deepEqual(parts(replay, 2), first);
  assert.equal(parts(replay, 3)[1].assignmentId, "harbour");
  assert.deepEqual(parts(replay, 6), partial);
  assert.deepEqual(parts(replay, 9), united);
  assert.deepEqual(parts(replay), again);
  for (let at = 0; at <= events.length; at++) assertConserved(replay, at);
});

test("pending changes survive a round trip and only a matching effect changes the legend", () => {
  const room = openRoom("east", scenario);
  room.order("ada", { kind: "split", from: iris, elements: ["f"] });
  const [original, child] = parts(room);
  room.order("ada", { kind: "reassign", from: child.ref, assignmentId: "harbour" });
  const saved = room.serialize();
  const restored = openRoom("east", scenario, saved);
  assert.throws(() => restored.confirmAssignment(iris, "harbour"), /No matching request/);
  assert.throws(() => restored.confirmAssignment(child.ref, "orchard"), /No matching request/);
  assert.throws(() => restored.order("ada", { kind: "merge", from: iris, to: child.ref }), /Incompatible/);
  assert.equal(restored.serialize(), saved);
  restored.confirmAssignment(child.ref, "harbour");
  assert.throws(() => restored.confirmAssignment(child.ref, "harbour"), /No matching request/);
  assert.deepEqual(parts(restored), [original, { ...child, assignmentId: "harbour" }]);
  assert.deepEqual(parts(restored, 2), [original, child]);
  for (const at of [-1, 0.5, 4]) assert.throws(() => parts(restored, at), /Invalid instant/);
});

test("every proper selection of Iris's six elements is conserved with either survivor", () => {
  const { elements } = scenario.units.find(unit => unit.id === iris.instanceId);
  for (let mask = 1; mask < 2 ** elements.length - 1; mask++) {
    const selected = elements.filter((_, i) => mask & (1 << i));
    const room = openRoom("east", scenario);
    room.order("ada", { kind: "split", from: iris, elements: selected });
    const child = parts(room)[1];
    assert.deepEqual(child.elements, selected);
    assertConserved(room);
    for (const [from, to] of [[iris, child.ref], [child.ref, iris]]) {
      const restored = openRoom("east", scenario, room.serialize());
      restored.order("ada", { kind: "merge", from, to });
      assertConserved(restored);
      assert.deepEqual(parts(restored).map(part => part.ref), [to]);
      assert.ok(!Object.hasOwn(parts(restored)[0], "part"));
    }
  }
});
