"use strict";

// Test-only model. Its private journal is neither a room save nor a client payload.
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

// A merge consumes a whole part. Never silently accept a partial selection on it.
const orderFields = new Map([
  ["split", ["elements", "from", "kind"]],
  ["reassign", ["assignmentId", "from", "kind"]],
  ["reorganize", ["elements", "from", "kind", "to"]],
  ["merge", ["from", "kind", "to"]]
]);

function validateId(id) {
  assert.match(id, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, "Invalid ID");
}

function register(ids, id) {
  validateId(id);
  assert.ok(!ids.has(id), "Duplicate ID: " + id);
  ids.add(id);
}

function index(entries) {
  const result = new Map();
  for (const entry of entries) {
    validateId(entry.id);
    assert.ok(!result.has(entry.id), "Duplicate ID: " + entry.id);
    result.set(entry.id, entry);
  }
  return result;
}

function openRoom(roomId, scenario, saved) {
  const definition = structuredClone(scenario);
  const { scenarioId, typeIds, units } = definition;
  validateId(roomId);
  validateId(scenarioId);
  const types = new Set();
  for (const id of typeIds) register(types, id);
  const players = index(definition.players);
  const assignments = index(definition.assignments);
  const entries = index(units);
  const initial = { active: new Map(), issued: new Set(entries.keys()) };
  const elements = new Set();
  for (const unit of units) {
    const { id, typeId, side, originId, assignmentId } = unit;
    assert.ok(types.has(typeId), "Unknown type");
    assert.ok(side && assignments.get(originId)?.side === side, "Invalid origin");
    assert.equal(assignments.get(assignmentId)?.side, side, "Invalid assignment");
    assert.ok(Array.isArray(unit.elements) && unit.elements.length, "Empty unit");
    for (const element of unit.elements) register(elements, element);
    initial.active.set(id, {
      ref: { roomId, scenarioId, typeId, instanceId: id },
      entryId: id, assignmentId, elements: unit.elements
    });
  }

  function person(playerId) {
    const player = players.get(playerId);
    assert.ok(player?.human === true, "Expected a human player");
    return player;
  }

  function resolve(state, ref) {
    const part = state.active.get(ref.instanceId);
    assert.ok(part, "Unknown or retired instance");
    assert.deepEqual(ref, part.ref, "Wrong unit reference");
    return part;
  }

  // Both live changes and historical reads use the same validated transitions.
  function apply(state, event) {
    if (event.kind === "assignmentEffective") {
      const part = resolve(state, event.from);
      assert.ok(part.pending && part.pending === event.assignmentId, "No matching request");
      part.assignmentId = part.pending;
      delete part.pending;
      return;
    }

    assert.equal(event.kind, "order");
    const { side } = person(event.playerId);
    const { kind, from, to, assignmentId, elements: selected } = event.order;
    assert.ok(orderFields.has(kind), "Unknown order");
    assert.deepEqual(Object.keys(event.order).sort(), orderFields.get(kind), "Invalid order fields");
    const source = resolve(state, from);
    assert.equal(entries.get(source.entryId).side, side, "Foreign unit");
    assert.ok(!source.pending, "Pending assignment");
    if (kind === "reassign") {
      assert.equal(definition.allowReassignment, true, "Reassignment disabled");
      assert.equal(assignments.get(assignmentId)?.side, side, "Invalid assignment");
      assert.notEqual(assignmentId, source.assignmentId, "Already assigned");
      source.pending = assignmentId;
      return;
    }

    let target;
    if (kind === "split") {
      register(state.issued, event.childId);
      target = {
        ref: { ...from, instanceId: event.childId }, entryId: source.entryId,
        parentId: from.instanceId, assignmentId: source.assignmentId, elements: []
      };
      state.active.set(event.childId, target);
    } else {
      target = resolve(state, to);
      assert.notEqual(source, target, "Same instance");
      assert.equal(source.entryId, target.entryId, "Different lineage");
      assert.ok(!target.pending && source.assignmentId === target.assignmentId, "Incompatible assignments");
    }

    if (kind === "merge") {
      target.elements.push(...source.elements);
      state.active.delete(from.instanceId);
      return;
    }
    assert.ok(Array.isArray(selected) && selected.length && selected.length < source.elements.length,
      "Select a nonempty proper subset");
    const moving = new Set(selected);
    assert.equal(moving.size, selected.length, "Duplicate element");
    for (const id of moving) assert.ok(source.elements.includes(id), "Element outside source");
    source.elements = source.elements.filter(id => !moving.has(id));
    target.elements.push(...selected);
  }

  const journal = saved === undefined ? { roomId, definition, events: [] } : JSON.parse(saved);
  assert.equal(journal.roomId, roomId, "Wrong room");
  assert.deepEqual(journal.definition, definition, "Wrong scenario definition");
  const { events } = journal;
  assert.ok(Array.isArray(events));

  function replay(at) {
    assert.ok(Number.isSafeInteger(at) && at >= 0 && at <= events.length, "Invalid instant");
    const state = structuredClone(initial);
    for (let i = 0; i < at; i++) apply(state, events[i]);
    return state;
  }

  let current = replay(events.length);
  function record(event) {
    const next = structuredClone(current);
    apply(next, event);
    current = next;
    events.push(event);
  }

  // Trusted caller selects the instant. Never project the room cursor or other sides' events.
  function view(playerId, at) {
    const { side } = person(playerId);
    const state = at === undefined ? current : replay(at);
    const counters = [];
    const lineages = new Map();
    for (const part of state.active.values()) {
      const entry = entries.get(part.entryId);
      if (entry.side !== side) continue;
      const { designation, affiliation, scale, originId } = entry;
      const counter = {
        ref: { ...part.ref }, entryId: part.entryId, designation, affiliation, scale,
        originId, assignmentId: part.assignmentId, elements: [...part.elements]
      };
      if (part.parentId) counter.parentId = part.parentId;
      counters.push(counter);
      if (!lineages.has(part.entryId)) lineages.set(part.entryId, []);
      lineages.get(part.entryId).push(counter);
    }
    for (const parts of lineages.values()) {
      if (parts.length > 1) parts.forEach((counter, i) => {
        counter.part = { index: i + 1, total: parts.length };
      });
    }
    return counters;
  }

  return {
    order(playerId, order) {
      const event = { kind: "order", playerId, order: structuredClone(order) };
      if (order.kind === "split") event.childId = randomUUID();
      record(event);
    },
    confirmAssignment(from, assignmentId) {
      record({ kind: "assignmentEffective", from: { ...from }, assignmentId });
    },
    view,
    serialize: () => JSON.stringify(journal)
  };
}

module.exports = { openRoom };
