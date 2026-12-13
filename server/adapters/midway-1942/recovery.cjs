"use strict";

const { definitionFor } = require("../../room-format.cjs");
const { sides } = require("./content.cjs");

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
    isRecord(group) && group.id === id && Array.isArray(group.elements) && Object.hasOwn(state.bases, group.base)) &&
    isRecord(state.midwayIntel) && isRecord(state.intel) && isRecord(state.events) &&
    isRecord(state.airContactNumbers) && sides.every(side =>
      isRecord(state.intel[side]) && Array.isArray(state.events[side]) && state.airContactNumbers[side] instanceof Map) &&
    Array.isArray(state.engagements) && Array.isArray(state.reports) && Array.isArray(state.audit);
}

function validHistory(history, state, retired) {
  return Array.isArray(history) && (state.phase === "setup" && !retired ? history.length === 0 : history.length > 0) &&
    history.every((frame, i) => isRecord(frame) && Number.isFinite(frame.time) && frame.time >= 0 && frame.time <= state.time &&
      (!i || frame.time >= history[i - 1].time) &&
      Array.isArray(frame.ships) && frame.ships.length === Object.keys(state.bases).length &&
      frame.ships.every(ship => Object.hasOwn(state.bases, ship?.id)) &&
      Array.isArray(frame.flights) && frame.flights.length > 0 && frame.flights.every(group => {
        const flight = state.flights[group?.id] ?? retired?.get(group?.id);
        return flight && flight.type === group.type && flight.side === group.side && Object.hasOwn(state.bases, group.base) &&
          (group.home === undefined || Object.hasOwn(state.bases, group.home)) &&
          (group.origin === undefined || group.origin === flight.origin);
      }) &&
      isRecord(frame.midwayIntel) && sides.every(side => Array.isArray(frame.contacts?.[side])));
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
    if (!validHistory(room.history, room.state, retired)) throw new Error("Invalid Midway replay history");
    engine.attachRandom(room.state);
  };
}

module.exports = { createRecovery, supportsLegacy };
