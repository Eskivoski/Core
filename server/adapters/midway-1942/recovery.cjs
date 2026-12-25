"use strict";

const { isDeepStrictEqual } = require("node:util");
const { planFormationRoute } = require("../../../engine/modules/aeronaval/formation-route.js");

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

function validState(state, mode, { deployment, units }, retired, engine) {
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
    state.bases[group.base]?.side === group.side &&
    (engine.draftMissions ? state.bases[group.home]?.side === group.side : group.home === group.base)) &&
    isRecord(state.midwayIntel) && isRecord(state.intel) && isRecord(state.events) &&
    isRecord(state.airContactNumbers) && sides.every(side =>
      isRecord(state.intel[side]) && Array.isArray(state.events[side]) && state.airContactNumbers[side] instanceof Map) &&
    Array.isArray(state.engagements) && Array.isArray(state.reports) && Array.isArray(state.audit);
}

// Recompute deck loads from the restored groups, including elements that
// arrived before the rest of their flight. Never trust a saved occupancy total.
function validDeckLoads(state, engine) {
  for (const g of Object.values(state.flights)) {
    if (!Number.isSafeInteger(g.count) || g.count < 0 || !Number.isSafeInteger(g.initial) ||
        g.count > g.initial || (g.state === "lost" && g.count !== 0)) return false;
    if (g.state !== "air") continue;
    let survivors = 0;
    for (const e of g.elements) {
      if (!Number.isSafeInteger(e.count) || e.count < 0 || e.group !== g.id ||
          !["air", "landed", "lost"].includes(e.status) || (e.status === "lost" && e.count)) return false;
      if (e.status === "landed" && state.bases[e.landing]?.side !== g.side) return false;
      survivors += e.count;
    }
    if (survivors !== g.count) return false;
  }
  return Object.values(state.bases).every(b => b.kind !== "carrier" ||
    engine.aboard(state, b) <= engine.carrierCapacity(b));
}

function validFlightProfiles({ flights, time }) {
  const validLevel = level => Number.isInteger(level) && level >= 0 && level <= 2;
  return Object.values(flights).every(g =>
    (!Object.hasOwn(g, "flightLevel") || validLevel(g.flightLevel)) &&
    (!Object.hasOwn(g, "maxSpeed") || typeof g.maxSpeed === "boolean") &&
    g.elements.every(e => isRecord(e) && validLevel(e.level) && validLevel(e.levelTarget) &&
      Number.isFinite(e.fuel) && e.fuel >= 0 &&
      (e.levelChangeAt === null ? e.level === e.levelTarget :
        e.level !== e.levelTarget && Number.isFinite(e.levelChangeAt) &&
        (e.status !== "air" || e.engagement || e.levelChangeAt >= time) && e.levelChangeAt <= time + 3)));
}

function validMissionState(state, engine) {
  const points = (route, minimum) => Array.isArray(route) && route.length >= minimum && route.length <= 32 &&
    [...route].every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && engine.inMap(p));
  const validAmmo = ammo => Number.isFinite(ammo) && ammo >= 0 && ammo <= engine.fighterAmmo;
  return Object.values(state.flights).every(g =>
    (g.order?.requiresStrike === undefined || (g.order.kind === "route" && g.order.requiresStrike === true)) &&
    (g.order?.payload === undefined || (g.order.kind === "route" && g.type === "kate" &&
      g.state !== "air" && ["bombs", "torpedo"].includes(g.order.payload))) &&
    (g.order?.kind !== "attack" || g.order.route === undefined || points(g.order.route, 1)) &&
    g.elements.every(e => e.kind !== "attack" || points(e.route, 0)) &&
    (!Object.hasOwn(g, "payload") || (g.type === "kate" && ["bombs", "torpedo"].includes(g.payload))) &&
    (!Object.hasOwn(g, "serviceAmmo") || (engine.TYPES[g.type].fighter && validAmmo(g.serviceAmmo))) &&
    (g.state !== "service" || (Number.isFinite(g.serviceRemaining) && g.serviceRemaining >= 0)) &&
    g.elements.every(e => !engine.TYPES[g.type].fighter || validAmmo(e.ammo))) &&
    state.engagements.every(fight => isRecord(fight) && Number.isFinite(fight.startedAt) &&
      fight.startedAt <= state.time && Number.isFinite(fight.until) && fight.until > state.time &&
      typeof fight.defenderArmed === "boolean" &&
      [fight.a, fight.d, ...(fight.escort ? [fight.escort] : [])].every(e =>
        e?.engagement === fight && state.flights[e.group]?.elements.includes(e)));
}

function validAirWaves(state, engine, retired) {
  const { flights, nextWave, time } = state;
  const airWaves = Object.hasOwn(state, "airWaves") ? state.airWaves : new Map();
  if (!(airWaves instanceof Map) || (state.phase === "setup" && airWaves.size) ||
      airWaves.size > Object.keys(flights).length) return false;
  const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && engine.inMap(p);
  for (const [key, wave] of airWaves) {
    if (!isRecord(wave) || !Number.isSafeInteger(wave.wave) || wave.wave < 1 ||
        typeof wave.withdrawing !== "boolean" || !Array.isArray(wave.ids) || !wave.ids.length ||
        wave.ids.length > 100 || new Set(wave.ids).size !== wave.ids.length ||
        !Array.isArray(wave.route) || wave.route.length > 33 || ![...wave.route].every(point) ||
        (Object.hasOwn(wave, "meeting") && !point(wave.meeting)) ||
        (Object.hasOwn(wave, "firstMeeting") && (!engine.draftMissions || !point(wave.firstMeeting)))) return false;
    const side = sides.find(candidate => key === candidate + ":" + wave.wave);
    if (!side || !Number.isSafeInteger(nextWave?.[side]) || wave.wave >= nextWave[side]) return false;
    const roster = wave.ids.map(id => typeof id === "string" && (Object.hasOwn(flights, id) ? flights[id] : retired?.get(id)));
    if (!roster.every(g => g?.side === side && engine.TYPES[g.type])) return false;
    if (Object.hasOwn(wave, "appointment")) {
      const { appointment } = wave;
      if (!engine.draftMissions || wave.withdrawing || !wave.firstMeeting || !isRecord(appointment) ||
          !Number.isFinite(appointment.orderedAt) || appointment.orderedAt < 0 || appointment.orderedAt > time ||
          !Number.isFinite(appointment.at) || appointment.at < appointment.orderedAt ||
          typeof appointment.requiresStrike !== "boolean" || !isRecord(appointment.departures) ||
          Object.keys(appointment.departures).length !== roster.length ||
          !wave.ids.every(id => Object.hasOwn(appointment.departures, id) &&
            Number.isFinite(appointment.departures[id]) &&
            appointment.departures[id] >= appointment.orderedAt && appointment.departures[id] <= appointment.at) ||
          Object.hasOwn(wave, "plan")) return false;
      if (Object.hasOwn(appointment, "cruiseIds")) {
        const { cruiseIds } = appointment;
        if (!Array.isArray(cruiseIds) || new Set(cruiseIds).size !== cruiseIds.length ||
            ![...cruiseIds].every(id => wave.ids.includes(id)) || appointment.at > time ||
            !isDeepStrictEqual(wave.meeting, wave.firstMeeting)) return false;
      } else if (wave.meeting || !isDeepStrictEqual(wave.route[0], wave.firstMeeting)) return false;
    }
    if (!Object.hasOwn(wave, "plan")) {
      if (Object.hasOwn(wave, "startedAt")) return false;
      continue;
    }
    const { plan, startedAt } = wave;
    if (!isRecord(plan) || !Array.isArray(plan.approaches) || plan.approaches.length !== roster.length ||
        !Number.isFinite(startedAt) || startedAt < 0 || startedAt > time) return false;
    const members = roster.map((g, index) => {
      const approach = plan.approaches[index];
      const legalSpeeds = [engine.flightPerformance({ type: g.type }).speed];
      if (engine.draftFlight) {
        legalSpeeds.push(engine.flightPerformance({ type: g.type, maxSpeed: true }, 0, true).speed,
          engine.flightPerformance({ type: g.type, maxSpeed: true }).speed);
      }
      return approach?.id === g.id && point(approach.origin) && legalSpeeds.includes(approach.speed)
        ? { id: g.id, pos: approach.origin, speed: approach.speed } : null;
    });
    if (members.includes(null)) return false;
    const expected = planFormationRoute({ members, waypoints: wave.route, resolveLeg: () => [] });
    if (!expected || !isDeepStrictEqual(plan, expected)) return false;
  }
  return Object.values(flights).every(g => {
    const withdrawing = g.order?.kind === "return" && g.order.formation === true;
    if (g.package == null || (!withdrawing && g.order?.kind !== "route")) return true;
    const wave = airWaves.get(g.side + ":" + g.package);
    return wave?.withdrawing === withdrawing && wave.ids.includes(g.id) &&
      (wave.appointment?.requiresStrike ?? false) === (g.order.requiresStrike === true);
  });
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

function validCoordinated(room, engine) {
  const s = room.state;
  const plans = s.coordinated ?? [];
  if (!Array.isArray(plans) || (plans.length && (!engine.coordination || s.phase === "setup"))) return false;
  const used = new Set(), keys = new Set();
  const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && engine.inMap(p);
  const limit = s.demo ? engine.DEMO_LIMIT : engine.LIMIT;
  const clock = t => Number.isFinite(t) && t >= 0 && t < limit && Number.isInteger(t * 4);
  for (const p of plans) {
    if (!isRecord(p) || !sides.includes(p.side) || p.side === s.computerSide ||
        !Number.isSafeInteger(p.wave) || p.wave < 1 || !(p.wave < s.nextWave?.[p.side]) ||
        p.id !== p.side + "-" + p.wave || keys.has(p.id) || !point(p.point) ||
        !Array.isArray(p.route) || p.route.length > 31 || !p.route.every(point) ||
        !clock(p.meetAt) || !clock(p.deadline) || p.deadline < p.meetAt ||
        typeof p.target !== "string" || (p.target === "midway" ? p.side !== "jp" :
          !Object.hasOwn(s.bases, p.target) || s.bases[p.target].side === p.side) ||
        !["proceed", "cancel"].includes(p.fallback) || typeof p.awaiting !== "boolean" ||
        (p.awaiting && (room.mode === "pvp" || !room.paused || s.time < p.deadline)) ||
        !Array.isArray(p.ids) || p.ids.length < 2 || p.ids.length > 100) return false;
    keys.add(p.id);
    for (const id of p.ids) {
      const g = s.flights[id];
      if (!g || g.side !== p.side || used.has(id)) return false;
      used.add(id);
      // A member may already have returned or been lost before the deadline.
      if (g.order?.coordination && (g.order.coordination !== p.id || !clock(g.order.launchAt) ||
          g.order.launchAt > p.meetAt || (g.order.kind === "attack" ?
            g.order.target !== p.target || g.package !== p.wave :
            g.order.kind !== "escort" || g.order.escortPackage !== p.wave))) return false;
    }
  }
  return Object.values(s.flights).every(g =>
    (!g.order?.coordination || used.has(g.id)) &&
    g.elements.every(e => e.kind !== "rendezvous" || e.returning || e.status !== "air" ||
      (g.order?.coordination && point(e.posOrder))));
}

function validComputerReadiness(room, policy, engine) {
  const s = room.state;
  const computerSide = room.mode === "pvp" ? null : engine.other(room.hostSide);
  if (s.computerSide !== computerSide) return false;
  return Object.values(s.flights).every(g => {
    if (!Object.hasOwn(g, "navalReadyAt")) return true;
    return computerSide === "jp" && g.side === "jp" && g.state === "ready" && !g.order &&
      g.count > 0 && ["val", "kate"].includes(g.type) && policy.midwayStrikeByOrigin[g.origin] !== g.type &&
      Number.isFinite(g.navalReadyAt) && g.navalReadyAt >= 0 && g.navalReadyAt <= s.time + 6;
  });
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
        !isRecord(room.seats?.[room.hostSide]) || !validState(room.state, room.mode, scenario, retired, engine)) {
      throw new Error("Invalid Midway room or state for this definition");
    }
    if ((!validateOrganization && (Object.hasOwn(room.state, "taskForces") ||
        Object.hasOwn(room.state, "nextTaskForce"))) || !engine.taskForces.valid(room.state, sides)) {
      throw new Error("Invalid Midway task forces");
    }
    if (scenario.balance.japaneseAI && !validComputerReadiness(room, scenario.balance.japaneseAI, engine)) {
      throw new Error("Invalid Midway computer side or naval reserve preparation");
    }
    if (engine.coordination && !validCoordinated(room, engine)) throw new Error("Invalid coordinated strike");
    if (engine.aircraftCapacity && !validDeckLoads(room.state, engine)) throw new Error("Invalid Midway aircraft inventory");
    if (engine.draftFlight && !validFlightProfiles(room.state)) throw new Error("Invalid Midway flight profiles");
    if (engine.draftMissions && !validMissionState(room.state, engine)) throw new Error("Invalid Midway mission state");
    if (!validAirWaves(room.state, engine, retired)) throw new Error("Invalid Midway air waves");
    if (!validHistory(room.history, room.state, scenario.deployment, retired, engine)) throw new Error("Invalid Midway replay history");
    engine.attachRandom(room.state);
  };
}

module.exports = { createRecovery, supportsLegacy };
