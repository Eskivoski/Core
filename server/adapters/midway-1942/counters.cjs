"use strict";

// Midway already persists real diversions as a child ID (parent + "d" + serial)
// and marks the child name as diverted. This also covers pre-counter saves.
const diversionSuffix = /d([1-9]\d*)$/;

function flightEntry(references, flight, diverted) {
  let id = flight.lineage?.entryId ?? flight.id;
  // Repeated diversions may produce children of an earlier detached group.
  while (diverted && !references.has(id) && diversionSuffix.test(id)) id = id.replace(diversionSuffix, "");
  const reference = references.get(id);
  if (reference?.origin && reference.key === flight.type &&
      (!flight.origin || flight.origin === reference.origin)) return id;
}

function projectClassifications({ roles }, bases, flights) {
  const projected = new Map();
  if (!roles?.size) return projected;
  for (const base of bases) {
    const reference = roles.get(base.id);
    if (reference && !reference.origin) projected.set(base.id, reference.classification);
  }
  for (const flight of flights) {
    const entryId = flightEntry(roles, flight, flight.name?.diverted);
    if (entryId) projected.set(flight.id, roles.get(entryId).classification);
  }
  return projected;
}

function displayCounterProfile(scenario, reference) {
  const palettes = scenario.colors?.counterPalettes;
  if (!palettes) return reference.profile;

  // Apply the visual theme after the room's canonical definition is resolved.
  const key = reference.origin ? (reference.affiliation.startsWith("jp-") ? "jpAir" : "usAir") : "surface";
  return { ...reference.profile, ...palettes[key] };
}

function projectCounters(scenario, bases, flights, partNumbers) {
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
      profile: displayCounterProfile(scenario, reference)
    };
    projected.set(unit.id, counter);
    return counter;
  }

  for (const base of bases) {
    const reference = counters.get(base.id);
    if (reference && !reference.origin) project(base, base.id, reference);
  }
  for (const flight of flights) {
    const serial = flight.name?.diverted ? Number(diversionSuffix.exec(flight.id)?.[1]) : 0;
    const entryId = flightEntry(counters, flight, serial);
    if (!entryId) continue;
    const reference = counters.get(entryId);
    const counter = project(flight, entryId, reference);
    counter.originId = reference.origin;
    counter.assignmentId = flight.home ?? flight.base;
    if (flight.lineage && (!serial || manifest.rulesVersion === 5)) counter.parentId = flight.lineage.parentId;
    // Diversions retain their historical reference and effective base.
    // Only the player's organization lineage participates in part numbering.
    if (serial) continue;
    const lineage = lineages.get(entryId) ?? [];
    lineage.push(counter);
    lineages.set(entryId, lineage);
  }
  for (const members of lineages.values()) {
    if (members.length < 2 || !members.some(counter => counter.parentId)) continue;
    const total = members.length;
    const numbers = members.map(({ instanceId }, index) =>
      partNumbers ? partNumbers.get(instanceId)?.number ?? 1 : index + 1);
    const sparse = numbers.some(number => number > total);
    for (const [index, counter] of members.entries()) {
      const number = numbers[index];
      counter.part = { index: number, total, ...(sparse ? { sparse: true } : {}) };
    }
  }
  return projected;
}

module.exports = { displayCounterProfile, projectCounters, projectClassifications };
