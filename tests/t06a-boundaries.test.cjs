"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openRoom } = require("./fixtures/t06a/lineage.cjs");
const scenario = require("./fixtures/t06a/scenario.json");

const split = (from, ...elements) => ({ kind: "split", from, elements });
const daughter = room => room.view("ada").find(unit => unit.parentId === "iris").ref;

test("the fixture rejects duplicate identities, invalid definitions and disabled reassignment", () => {
  for (const [change, error] of [
    [copy => copy.units.push(copy.units[0]), /Duplicate ID/],
    [copy => copy.typeIds.push("kite"), /Duplicate ID/],
    [copy => copy.units[1].elements.push("a"), /Duplicate ID/],
    [copy => copy.units[0].elements = [], /Empty unit/],
    [copy => copy.units[0].typeId = "missing", /Unknown type/],
    [copy => copy.units[0].originId = "missing", /Invalid origin/],
    [copy => copy.units[0].assignmentId = "grove", /Invalid assignment/]
  ]) {
    const copy = structuredClone(scenario);
    change(copy);
    assert.throws(() => openRoom("east", copy), error);
  }
  const room = openRoom("east", { ...scenario, allowReassignment: false });
  const from = room.view("ada")[0].ref;
  assert.throws(() => room.order("ada", { kind: "reassign", from, assignmentId: "harbour" }), /disabled/);
});

test("deployment names, diversion suffixes, zoom and operational grouping do not create parts", () => {
  const room = openRoom("east", scenario);
  const [first, second] = room.view("ada");
  assert.equal(first.designation, second.designation);
  assert.equal(second.entryId, "irisd1");
  assert.notEqual(first.entryId, second.entryId);
  assert.equal(first.part, undefined);
  assert.equal(second.part, undefined);
  const saved = room.serialize();
  for (const kind of ["zoom", "divert", "group"]) {
    assert.throws(() => room.order("ada", { kind, from: first.ref }), /Unknown order/);
  }
  for (const actor of [undefined, "unknown", "auto"]) {
    assert.throws(() => room.order(actor, split(first.ref, "a")), /human/);
  }
  assert.throws(() => room.order("bea", split(first.ref, "a")), /Foreign unit/);
  assert.equal(room.serialize(), saved);
});

test("invalid selections, references and incompatible lineages fail without changing state or history", () => {
  const room = openRoom("east", scenario);
  const [first, second, otherType] = room.view("ada");
  const from = first.ref;
  const order = command => room.order("ada", command);
  const before = room.serialize();
  for (const fields of [{ scenarioId: "other" }, { roomId: "west" }, { typeId: "glider" }]) {
    assert.throws(() => order(split({ ...from, ...fields }, "a")), /Wrong unit reference/);
  }
  for (const [command, error] of [
    [split(from), /proper subset/],
    [split(from, ...first.elements), /proper subset/],
    [split(from, "a", "a"), /Duplicate element/],
    [split(from, "g"), /outside source/],
    [split({ ...from, instanceId: "1/2" }, "a"), /Unknown or retired/],
    [{ ...split(from, "a"), part: "2/2" }, /Invalid order fields/],
    [{ kind: "reassign", from, assignmentId: "grove" }, /Invalid assignment/],
    [{ kind: "reassign", from, assignmentId: "unknown" }, /Invalid assignment/],
    [{ kind: "merge", from, to: from }, /Same instance/]
  ]) assert.throws(() => order(command), error);
  for (const to of [second.ref, otherType.ref, room.view("bea")[0].ref]) {
    assert.throws(() => order({ kind: "merge", from, to }), /Different lineage/);
    assert.throws(() => order({ kind: "reorganize", from, to, elements: ["b"] }), /Different lineage/);
  }
  assert.equal(room.serialize(), before);
  assert.deepEqual(room.view("ada"), [first, second, otherType]);

  order(split(from, "a", "b"));
  const to = daughter(room);
  const divided = room.serialize();
  for (const command of [
    { kind: "merge", from, to, elements: ["c"] },
    { kind: "reassign", from, assignmentId: "harbour", elements: ["c"] }
  ]) assert.throws(() => order(command), /Invalid order fields/);
  assert.throws(() => order({ kind: "reorganize", from, to, elements: ["c", "c"] }), /Duplicate element/);
  assert.throws(() => order({ kind: "reorganize", from, to, elements: ["a"] }), /outside source/);
  assert.equal(room.serialize(), divided);
  order({ kind: "reassign", from: to, assignmentId: "harbour" });
  assert.throws(() => order(split(to, "a")), /Pending/);
  room.confirmAssignment(to, "harbour");
  const after = room.serialize();
  assert.throws(() => order({ kind: "merge", from, to }), /Incompatible/);
  assert.throws(() => order({ kind: "reorganize", from, to, elements: ["c"] }), /Incompatible/);
  assert.equal(room.serialize(), after);
});

test("the same deployment in a second room has an independent history and retired IDs stay reserved", () => {
  const east = openRoom("east", scenario);
  const west = openRoom("west", scenario);
  const westSave = west.serialize();
  const root = east.view("ada")[0].ref;
  east.order("ada", split(root, "b", "c"));
  const retired = daughter(east);
  east.order("ada", { kind: "merge", from: retired, to: root });
  const saved = east.serialize();
  assert.throws(() => openRoom("west", scenario, saved), /Wrong room/);
  assert.throws(() => openRoom("east", { ...scenario, allowReassignment: false }, saved), /Wrong scenario/);
  assert.throws(() => west.order("ada", split(root, "a")), /Wrong unit reference/);
  assert.equal(west.serialize(), westSave);
  const restored = openRoom("east", scenario, saved);
  assert.throws(() => restored.order("ada", split(retired, "b")), /retired/);
  restored.order("ada", split(root, "c"));
  const journal = JSON.parse(restored.serialize());
  for (const id of [root.instanceId, retired.instanceId]) {
    journal.events[2].childId = id;
    assert.throws(() => openRoom("east", scenario, JSON.stringify(journal)), /Duplicate ID/);
  }
  journal.events[0].order.elements = ["b", "b"];
  assert.throws(() => openRoom("east", scenario, JSON.stringify(journal)), /Duplicate element/);
});

test("each perspective sees only its own counters, including when revisiting earlier changes", () => {
  const room = openRoom("east", scenario);
  const red = room.view("bea");
  assert.deepEqual(red, [{
    ref: { roomId: "east", scenarioId: "paper-sky", typeId: "kite", instanceId: "fern" },
    entryId: "fern", designation: "Fern", affiliation: "forest", scale: "team",
    originId: "grove", assignmentId: "grove", elements: ["x", "y", "z"]
  }]);
  const command = split(room.view("ada")[0].ref, "a", "b");
  room.order("ada", command);
  const blue = room.view("ada");
  command.elements.length = 0;
  assert.deepEqual(room.view("bea"), red);
  room.order("bea", split(red[0].ref, "y"));
  const from = room.view("bea")[1].ref;
  room.order("bea", { kind: "reassign", from, assignmentId: "spring" });
  room.confirmAssignment(from, "spring");
  const restored = openRoom("east", scenario, room.serialize());
  assert.equal(restored.view("bea")[1].assignmentId, "spring");
  assert.deepEqual(restored.view("bea", 1), red);
  for (const at of [1, 2, 3, 4]) assert.deepEqual(restored.view("ada", at), blue);
  const copy = restored.view("ada");
  copy[0].elements.push("x");
  copy[0].ref.instanceId = "fern";
  assert.deepEqual(restored.view("ada"), blue);
  assert.throws(() => restored.view("unknown"), /human/);
});
