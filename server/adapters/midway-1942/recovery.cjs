"use strict";

const { definitionFor } = require("../../room-format.cjs");
const { sides } = require("./content.cjs");
const grouping = require("./operational-groups.cjs");

// IC 004 and the unversioned pilot predate the fingerprint. Pin the verified
// Library db385da definition. Historical labels and counters were absent then.
const legacyHash = "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31";

function supportsLegacy({ deployment, counters, ...content }) {
  const original = entries => entries.map(({ historical, ...entry }) => entry);
  return definitionFor({ ...content, deployment: { ...deployment,
    surface: original(deployment.surface), groups: original(deployment.groups)
  } }).sha256 === legacyHash;
}

const isRecord = value => Boolean(value && Object.getPrototypeOf(value) === Object.prototype);

function validState(state, mode, { deployment, units }, retired) {
  if (!isRecord(state) || !["setup", "play", "end"].includes(state.phase) || !Number.isFinite(state.time) ||
      state.demo !== (mode === "demo") || !Number.isInteger(state.randomState) ||
      !isRecord(state.bases) || !isRecord(state.flights)) return false;
  // The end phase unlocks both sides of the replay. The engine always
  // records the winner and both scores in the same step.
  const { results } = state;
  if (state.phase === "end") {
    if (!isRecord(results) || !(results.winner === "draw" || sides.includes(results.winner)) ||
        !sides.every(side => Number.isFinite(results[side]))) return false;
  } else if (results != null) return false;
  const fleet = deployment.surface.filter(entry => !state.demo || entry.demo);
  const groups = deployment.groups.filter(entry => !state.demo || entry.demoCount !== undefined);
  return Object.keys(state.bases).length === fleet.length && fleet.every(({ id, typeId, side }) => {
    const base = state.bases[id];
    return isRecord(base) && base.id === id && base.side === side && base.kind === units[typeId].kind &&
      isRecord(base.pos) && Array.isArray(base.route);
  }) && groups.every(({ id, typeId, base }) => {
    const group = state.flights[id] ?? retired?.get(id);
    return group?.type === units[typeId].key && group.origin === base;
  }) && Object.entries(state.flights).every(([id, group]) =>
    isRecord(group) && group.id === id && Array.isArray(group.elements) &&
    sides.includes(group.side) && state.bases[group.origin]?.side === group.side &&
    state.bases[group.base]?.side === group.side && group.home === group.base) &&
    isRecord(state.midwayIntel) && isRecord(state.intel) && isRecord(state.events) &&
    isRecord(state.airContactNumbers) && sides.every(side =>
      isRecord(state.intel[side]) && Array.isArray(state.events[side]) && state.airContactNumbers[side] instanceof Map) &&
    Array.isArray(state.engagements) && Array.isArray(state.reports) && Array.isArray(state.audit);
}

function validHistory(history, state, deployment, retired, engine) {
  if (!Array.isArray(history)) return false;
  if (state.phase === "setup" && !retired) return history.length === 0;
  if (!history.length || (state.phase === "end" && history.at(-1)?.time !== state.time)) return false;

  const shipCount = Object.keys(state.bases).length;
  // Standard games keep every deployed group, including losses. Diversions
  // can add groups later. Version 2 validates its changing roster in the ledger.
  let required = retired ? null : deployment.groups
    .filter(entry => !state.demo || entry.demoCount !== undefined).map(entry => entry.id);
  let time = 0;
  for (const frame of history) {
    if (!isRecord(frame) || !Number.isFinite(frame.time) || frame.time < time || frame.time > state.time ||
        !isRecord(frame.midwayIntel) || !sides.every(side => Array.isArray(frame.contacts?.[side])) ||
        !Array.isArray(frame.ships) || frame.ships.length !== shipCount ||
        !Array.isArray(frame.flights) || !frame.flights.length) return false;
    time = frame.time;
    const ships = new Set();
    for (const ship of frame.ships) {
      if (!isRecord(ship) || typeof ship.id !== "string" || ships.has(ship.id) ||
          !Object.hasOwn(state.bases, ship.id) || ship.side !== state.bases[ship.id].side) return false;
      ships.add(ship.id);
    }
    const flights = new Set();
    for (const group of frame.flights) {
      if (!isRecord(group) || typeof group.id !== "string" || flights.has(group.id) ||
          (!retired && group.lineage)) return false;
      const flight = state.flights[group.id] ?? retired?.get(group.id);
      if (!flight || flight.id !== group.id || flight.type !== group.type || flight.side !== group.side ||
          state.bases[group.base]?.side !== group.side ||
          (group.home !== undefined && state.bases[group.home]?.side !== group.side) ||
          (group.origin !== undefined && group.origin !== flight.origin)) return false;
      flights.add(group.id);
    }
    if (!grouping.validFrame(frame, engine, Boolean(retired)) ||
        !engine.taskForces.validFrame(frame, sides, Boolean(retired))) return false;
    if (required) {
      for (const id of required) if (!flights.has(id)) return false;
      required = flights;
    }
  }
  return true;
}

function createRecovery(scenario, engine, validateOrganization) {
  const legacyCompatible = supportsLegacy(scenario);
  return (room, legacy) => {
    if (legacy) {
      if (!legacyCompatible) throw new Error("Unversioned room requires the original IC 004 Midway definition");
      room.mode ??= "pvp";
    }
    if (!validateOrganization && (Object.hasOwn(room, "organization") ||
        Object.values(room.state?.flights ?? {}).some(g => g?.lineage))) {
      throw new Error("Unexpected organization data in a standard Midway room");
    }
    const retired = validateOrganization?.({ scenario, engine }, room);
    if (!scenario.manifest.modes.includes(room.mode) || !sides.includes(room.hostSide) ||
        !isRecord(room.seats?.[room.hostSide]) || !validState(room.state, room.mode, scenario, retired)) {
      throw new Error("Invalid Midway room or state for this definition");
    }
    if ((!validateOrganization && (Object.hasOwn(room.state, "taskForces") ||
        Object.hasOwn(room.state, "nextTaskForce"))) || !engine.taskForces.valid(room.state, sides)) {
      throw new Error("Invalid Midway task forces");
    }
    if (!validHistory(room.history, room.state, scenario.deployment, retired, engine)) throw new Error("Invalid Midway replay history");
    engine.attachRandom(room.state);
  };
}

module.exports = { createRecovery, supportsLegacy };
