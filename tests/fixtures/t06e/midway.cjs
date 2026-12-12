"use strict";

const assert = require("node:assert/strict");
const { projectCounters } = require("../../../server/adapters/midway-1942/counters.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");
const { openPaperRoom } = require("../t06b/room.cjs");

// Test-only permissions and selections. Scenario costs for reorganization
// and reunion and the criteria for operational grouping remain undecided.
// Only deployment entries seed the exercise. Neither runtime diversions nor
// similar designations establish a player-created parent/child relationship.
function exerciseDefinition(scenario) {
  const { groups, surface } = scenario.deployment;
  const entries = ["yorktown-wildcat-1", "yorktown-wildcat-2", "midway-wildcat-1", "akagi-zero-1"].map(id => {
    const entry = groups.find(group => group.id === id);
    assert.ok(entry?.historical, "Missing historical group: " + id);
    return entry;
  });
  const bases = new Set(entries.map(entry => entry.base));
  const assignments = surface.filter(base => bases.has(base.id)).map(({ id, side }) => ({ id, side }));
  return {
    scenarioId: scenario.manifest.id,
    source: definitionFor(scenario),
    typeIds: [...new Set(entries.map(entry => entry.typeId))],
    allowReassignment: true,
    players: [{ id: "ada", side: "us", human: true }, { id: "bea", side: "jp", human: true }],
    assignments,
    units: entries.map(({ id, typeId, base, historical, count }) => ({
      id, typeId, side: assignments.find(a => a.id === base).side,
      designation: historical.designation, affiliation: historical.affiliation,
      originId: base, assignmentId: base, scale: "group",
      // Synthetic member IDs allow selections without inventing historical subunits.
      elements: Array.from({ length: count }, (_, i) => id + "." + (i + 1))
    }))
  };
}

// Resolve each authorized part separately at its own effective home. Midway
// sees one original entry at a time, never an invented diversion or a batch
// of duplicate map keys. T06A alone supplies instance identity and numbering.
function projectPart(scenario, { ref, entryId, originId, assignmentId, parentId, elements, part }) {
  const flight = { id: entryId, type: scenario.units[ref.typeId].key, origin: originId, home: assignmentId };
  const counter = projectCounters(scenario, [], [flight]).get(entryId);
  assert.ok(counter, "Unresolved Midway entry: " + entryId);
  assert.equal(counter.scenarioId, ref.scenarioId);
  assert.equal(counter.typeId, ref.typeId);
  counter.instanceId = ref.instanceId;
  counter.profile = { ...counter.profile };
  if (part) counter.part = part;
  const unit = { ref, elements, counter };
  if (parentId) unit.parentId = parentId;
  return unit;
}

function openExercise(directory, roomId, scenario, create = false) {
  const room = openPaperRoom(directory, roomId, { create, scenario: exerciseDefinition(scenario) });
  const project = visible => visible.map(part => projectPart(scenario, part));
  return {
    // No simulation clock. A shared event ordinal would leak the other seat's activity.
    order: (player, order) => room.order(0, player, order),
    confirmAssignment: (ref, assignmentId) => room.confirmAssignment(0, ref, assignmentId),
    current: player => project(room.current(player)),
    replay: player => room.replay(player).map(({ time, counters }) => ({ time, units: project(counters) })),
    save: room.save
  };
}

module.exports = { openExercise };
