"use strict";

// Midway already persists real diversions as a child ID (parent + "d" + serial)
// and marks the child name as diverted. This also covers pre-counter saves.
const diversionSuffix = /d([1-9]\d*)$/;

function projectCounters(scenario, bases, flights) {
  const { manifest, counters } = scenario;
  const projected = new Map();
  const lineages = new Map();

  function project(unit, entryId, reference) {
    const counter = {
      scenarioId: manifest.id,
      typeId: reference.typeId,
      instanceId: unit.id,
      entryId,
      affiliation: reference.affiliation,
      designation: reference.designation,
      formation: reference.formation,
      silhouetteKey: reference.key,
      profile: reference.profile
    };
    projected.set(unit.id, counter);
    return counter;
  }

  for (const base of bases) {
    const reference = counters.get(base.id);
    if (reference && !reference.origin) project(base, base.id, reference);
  }
  for (const flight of flights) {
    let entryId = flight.lineage?.entryId ?? flight.id;
    let reference = counters.get(entryId);
    const serial = flight.name?.diverted ? Number(diversionSuffix.exec(flight.id)?.[1]) : 0;
    if (!reference && serial) {
      // Repeated diversions may produce children of an earlier detached group.
      while (!reference && diversionSuffix.test(entryId)) {
        entryId = entryId.replace(diversionSuffix, "");
        reference = counters.get(entryId);
      }
    }
    if (!reference?.origin || reference.key !== flight.type ||
        (flight.origin && flight.origin !== reference.origin)) continue;
    const counter = project(flight, entryId, reference);
    counter.originId = reference.origin;
    counter.assignmentId = flight.home ?? flight.base;
    // Diversions retain their historical reference and effective base.
    // Only the player's organization lineage participates in part numbering.
    if (serial) continue;
    if (flight.lineage) counter.parentId = flight.lineage.parentId;
    const lineage = lineages.get(entryId) ?? [];
    lineage.push(counter);
    lineages.set(entryId, lineage);
  }
  for (const members of lineages.values()) {
    if (members.length < 2 || !members.some(counter => counter.parentId)) continue;
    members.forEach((counter, index) => {
      counter.part = { index: index + 1, total: members.length };
    });
  }
  return projected;
}

module.exports = { projectCounters };
