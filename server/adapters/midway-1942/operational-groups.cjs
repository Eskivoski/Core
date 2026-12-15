"use strict";

function eligible(engine, flight, pos) {
  return flight.state === "air" && Number.isSafeInteger(flight.count) && flight.count > 0 &&
    engine.TYPES[flight.type]?.strike && Number.isFinite(pos?.x) && Number.isFinite(pos.y) && engine.inMap(pos);
}

// The engine can keep a wave number on the return leg. Only active
// membership qualifies. A centroid can hide separate element positions.
function activeWave(engine, flight) {
  if (flight.elements.length !== 1) return;
  const [element] = flight.elements;
  if (eligible(engine, flight, element?.pos) && element.group === flight.id && element.status === "air" &&
      element.returning === false && element.count === flight.count && !element.engagement && engine.isWaveMember(flight)) {
    return flight.package;
  }
}

// Midway pilot policy for one instant. Both projections use exactly the
// native coordinates. Screen projection and zoom never enter the key.
function groupAtPosition(flights, waveOf, positionOf) {
  const cells = new Map();
  const seen = new Set();
  for (const flight of flights) {
    const wave = waveOf(flight);
    if (!Number.isSafeInteger(wave) || wave < 1) continue;
    const pos = positionOf(flight);
    const { id, side } = flight;
    if (seen.has(id)) return [];
    seen.add(id);
    const key = [side, wave, pos.x, pos.y].join(":");
    const group = cells.get(key) ?? { side, memberIds: [] };
    group.memberIds.push(id);
    cells.set(key, group);
  }
  const groups = [...cells.values()].filter(group => group.memberIds.length >= 2);
  for (const group of groups) group.memberIds.sort();
  return groups.sort((a, b) => a.memberIds[0] < b.memberIds[0] ? -1 : 1);
}

// The caller supplies exactly the flights visible in this projection.
function live(engine, flights) {
  return groupAtPosition(flights, g => activeWave(engine, g), engine.getPosition);
}

// Keep only the engine's membership evidence for grouped flights on existing
// samples. An older frame with no evidence must never inherit a later wave.
function withGroups(capture, contextOf) {
  return room => {
    const frame = capture(room);
    if (!room.organization) return;
    const { flights } = room.state;
    const groups = live(contextOf(room).engine, Object.values(flights));
    if (groups.length) {
      frame.activeWaves = new Map(groups.flatMap(group => group.memberIds.map(id => [id, flights[id].package])));
    }
  };
}

function frameGroups({ flights, activeWaves }) {
  return groupAtPosition(flights, g => activeWaves.get(g.id), g => g.pos);
}

function validFrame(frame, engine, organized) {
  if (Object.hasOwn(frame, "operationalGroups")) return false;
  if (!Object.hasOwn(frame, "activeWaves")) return true;
  const { activeWaves, flights } = frame;
  if (!organized || !(activeWaves instanceof Map) || activeWaves.size < 2 || activeWaves.size > flights.length) return false;
  for (const flight of flights) {
    if (!activeWaves.has(flight.id)) continue;
    if (!eligible(engine, flight, flight.pos) || !Array.isArray(flight.airborne) || flight.airborne.length !== 1) return false;
    const [element] = flight.airborne;
    if (element?.count !== flight.count || element.engaged !== false || !["attack", "orbit"].includes(element.kind) ||
        element.pos?.x !== flight.pos?.x || element.pos?.y !== flight.pos?.y) return false;
  }
  // The roster already has unique IDs. Every reference must resolve to a
  // qualifying group in this exact frame, including same-time captures.
  return frameGroups(frame).reduce((sum, group) => sum + group.memberIds.length, 0) === activeWaves.size;
}

function replay(frame, enabled) {
  const { activeWaves, ...sample } = frame;
  if (enabled) sample.operationalGroups = frameGroups(frame);
  return sample;
}

module.exports = { live, withGroups, validFrame, replay };
