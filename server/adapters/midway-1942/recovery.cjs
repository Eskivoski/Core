"use strict";

const { isDeepStrictEqual } = require("node:util");
const { planFormationRoute } = require("../../../engine/modules/aeronaval/formation-route.js");

const { definitionFor } = require("../../room-format.cjs");
const { sides } = require("./content.cjs");
const { navalReserve } = require("./computer.cjs");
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

// The only client-authored checkpoint fields. Old seats have no chart.
function validChart(chart, state, side, engine) {
  const exact = (value, keys) => isRecord(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
  if (!exact(chart, ["notes", "fleetOrder"])) return false;
  const { notes, fleetOrder } = chart;
  const bases = Object.values(state.bases).filter(b => b.side === side);
  const used = new Set();
  return Array.isArray(fleetOrder) && fleetOrder.length === bases.length && bases.every(b => fleetOrder.includes(b.id)) &&
    Array.isArray(notes) && notes.length <= 64 && [...notes].every(note => {
      if (!exact(note, ["point", "time", "text", "number"]) || used.has(note.number)) return false;
      used.add(note.number);
      return Number.isSafeInteger(note.number) && note.number > 0 && note.number < Number.MAX_SAFE_INTEGER &&
        Number.isFinite(note.time) && note.time >= 0 && note.time <= state.time &&
        exact(note.point, ["x", "y"]) && Number.isFinite(note.point.x) && Number.isFinite(note.point.y) &&
        engine.inMap(note.point) && typeof note.text === "string" && note.text.trim() && note.text.length <= 1000;
    });
}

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

// A 6/5 checkpoint has no authoritative saved occupancy. Verify the roster,
// partial landings and service clocks before deriving each physical load.
function validDeckLoads(state, engine, deployment, organized) {
  const remaining = new Map(deployment.groups.map(g => [g.id, state.demo ? g.demoCount ?? 0 : g.count]));
  const elements = new Set();
  const nonnegative = n => Number.isFinite(n) && n >= 0;
  const midway = state.bases.midway;
  if (!Array.isArray(midway.runways) || midway.runways.length !== 3 ||
      !midway.runways.every(n => nonnegative(n) && n <= 100) || !nonnegative(midway.runwayRepairAt) ||
      !Number.isSafeInteger(midway.launchBatchSize) || midway.launchBatchSize < 0 ||
      !nonnegative(midway.nextLaunchBatch)) return false;
  for (const g of Object.values(state.flights)) {
    const entry = g.lineage?.entryId ?? g.id;
    if (!remaining.has(entry) || !Number.isSafeInteger(g.initial) || g.initial <= 0 ||
        !Number.isSafeInteger(g.count) || g.count < 0 || g.count > g.initial ||
        !["ready", "launching", "service", "air", "lost"].includes(g.state) ||
        (g.state === "lost") !== (g.count === 0)) return false;
    if (g.lineage && !organized) {
      const parent = state.flights[g.lineage.parentId];
      if (!g.name?.diverted || !parent || (parent.lineage?.entryId ?? parent.id) !== entry ||
          g.id.replace(/d[1-9]\d*$/, "") !== parent.id || g.id === parent.id ||
          g.origin !== parent.origin || g.type !== parent.type) return false;
    }
    remaining.set(entry, remaining.get(entry) - g.initial);
    if (Object.hasOwn(g, "navalReadyAt") && (state.computerSide !== "jp" || !navalReserve(g) ||
        g.state !== "ready" || g.order || !nonnegative(g.navalReadyAt) || g.navalReadyAt > state.time + 6)) return false;
    if (g.state === "launching" && (!g.order || !nonnegative(g.launchReadyAt) || g.until < g.launchReadyAt)) return false;
    if (g.state !== "air" && g.state !== "lost") {
      if (g.elements.length || !nonnegative(g.until) || state.bases[g.base].hp <= 0 ||
          !engine.compatibleLandingBase(state, g, state.bases[g.base])) return false;
      continue;
    }
    let survivors = 0;
    for (const e of g.elements) {
      if (!isRecord(e) || e.group !== g.id || typeof e.id !== "string" || elements.has(e.id) ||
          !Number.isSafeInteger(e.count) || e.count < 0 || !["air", "landed", "lost"].includes(e.status) ||
          (e.status === "lost") !== (e.count === 0)) return false;
      elements.add(e.id);
      if (e.status === "landed" && (!nonnegative(e.serviceRemaining) || !nonnegative(e.landedAt) ||
          e.landedAt > state.time || !engine.compatibleLandingBase(state, g, state.bases[e.landing]) ||
          state.bases[e.landing].hp <= 0)) return false;
      survivors += e.count;
    }
    if (survivors !== g.count) return false;
  }
  return [...remaining.values()].every(n => n === 0) && Object.values(state.bases).every(b =>
    nonnegative(b.disabledUntil) && engine.aboard(state, b) <= engine.carrierCapacity(b));
}

function validIdentification({ intel, idConfusionUsed, time, bases }) {
  if (idConfusionUsed !== undefined && (!isRecord(idConfusionUsed) ||
      !sides.every(side => typeof idConfusionUsed[side] === "boolean"))) return false;
  for (const side of sides) {
    let mistakes = 0;
    for (const c of Object.values(intel[side])) {
      if (!isRecord(c)) return false;
      if (c.kind === "naval" && c.visualSince != null &&
          !(Number.isFinite(c.visualSince) && c.visualSince >= 0 && c.visualSince <= c.seen && c.seen <= time)) return false;
      if (!Object.hasOwn(c, "confusionAt")) continue;
      const b = bases[c.id];
      if (!idConfusionUsed?.[side] || ++mistakes > 1 || c.kind !== "naval" || !b || b.side === side || b.island ||
          !Number.isFinite(c.confusionAt) || !Number.isInteger(c.confusionAt * 4) ||
          c.confusionAt < 4 || !(c.confusionAt <= c.seen && c.seen <= time) ||
          (c.unitType ? c.unitType !== b.kind : c.label || c.observedClass !== (b.kind === "carrier" ? "cruiser" : "carrier"))) return false;
    }
  }
  return true;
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

// Reconcile the live plan with its immutable command and subsequent
// decisions. A resolved ID cannot be resurrected by an old plan record.
function validCoordination(room, engine) {
  const s = room.state;
  const plans = s.coordinated ?? [];
  if (!Array.isArray(plans) || plans.length > Object.keys(s.flights).length / 2) return false;
  const pending = new Map(), issued = new Set(), members = new Set(), released = new Map();
  const limit = s.demo ? engine.DEMO_LIMIT : engine.LIMIT;
  const clock = t => Number.isFinite(t) && t >= 0 && t < limit && Number.isInteger(t * 4);
  const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && engine.inMap(p);
  for (const entry of s.audit) {
    if (entry?.kind === "coordinate") {
      const p = entry.plan;
      if (!isRecord(p) || !sides.includes(p.side) || p.side !== entry.side || issued.has(p.id) ||
          !Number.isSafeInteger(p.wave) || p.wave < 1 || !Number.isSafeInteger(s.nextWave?.[p.side]) ||
          p.wave >= s.nextWave[p.side] || p.id !== p.side + "-" + p.wave ||
          !clock(entry.time) || entry.time > s.time || !clock(p.deadline) || p.awaiting !== false ||
          !Array.isArray(p.ids) || p.ids.length < 2 || p.ids.length > 100) return false;
      issued.add(p.id);
      pending.set(p.id, { ...entry, plan: { ...p } });
    } else if (entry?.kind === "coordination") {
      const order = pending.get(entry.id);
      if (!order || order.side !== entry.side || !Number.isFinite(entry.time) ||
          entry.time < order.time || entry.time > s.time) return false;
      if (entry.decision === "wait") {
        const start = room.mode === "pvp" ? order.plan.deadline : entry.time;
        if (!clock(entry.time) || entry.time < order.plan.meetAt || !clock(entry.deadline) ||
            (room.mode === "pvp" ? entry.time >= start : entry.time < order.plan.deadline) ||
            entry.deadline !== start + 5 || entry.deadline <= order.plan.deadline) return false;
        order.plan.deadline = entry.deadline;
      } else {
        const { launched } = entry;
        if (!["proceed", "cancel"].includes(entry.decision) || !Array.isArray(launched) ||
            (entry.decision === "proceed") !== (launched.length > 0) ||
            new Set(launched).size !== launched.length || !launched.every(id => order.plan.ids.includes(id))) return false;
        if (launched.length) released.set(entry.id, { wave: order.plan.wave, launched });
        pending.delete(entry.id);
      }
    }
  }
  if (pending.size !== plans.length) return false;
  for (const p of plans) {
    const order = pending.get(p?.id);
    const solo = room.mode !== "pvp";
    if (!order || !isRecord(p) || !isDeepStrictEqual({ ...p, awaiting: false }, order.plan) ||
        s.phase !== "play" || !sides.includes(p.side) ||
        (solo ? p.side !== room.hostSide || s.computerSide !== engine.other(p.side) : s.computerSide != null) ||
        !point(p.point) || !Array.isArray(p.route) || p.route.length > 31 || ![...p.route].every(point) ||
        !clock(p.meetAt) || p.meetAt < order.time || p.meetAt > p.deadline ||
        !["proceed", "cancel"].includes(p.fallback) || typeof p.awaiting !== "boolean" ||
        (p.awaiting ? !solo || !room.paused || s.time < p.deadline : s.time >= p.deadline) ||
        typeof p.target !== "string" || (p.target === "midway" ? p.side !== "jp" :
          s.bases[p.target]?.side !== engine.other(p.side) || engine.contactFor(s, p.side, p.target)?.kind !== "naval") ||
        !Array.isArray(order.launches) || order.launches.length !== p.ids.length) return false;
    pending.delete(p.id);
    for (const [i, id] of p.ids.entries()) {
      const g = s.flights[id];
      const at = order.launches[i];
      if (typeof id !== "string" || g?.side !== p.side || members.has(id) ||
          !clock(at) || at < order.time || at > p.meetAt) return false;
      members.add(id);
      // A member may already have returned, been lost or cancelled on deck.
      if (!g.order) continue;
      const o = g.order;
      if (o.coordination !== p.id || o.launchAt !== at ||
          (engine.TYPES[g.type].fighter ? o.kind !== "escort" || o.escortPackage !== p.wave || g.package != null :
            !engine.TYPES[g.type].strike || o.kind !== "attack" || o.target !== p.target || g.package !== p.wave) ||
          (g.state === "launching" && g.launchReadyAt < at) ||
          (g.state === "air" && (g.elements.length !== 1 || g.elements[0].kind !== "rendezvous" ||
            !isDeepStrictEqual(g.elements[0].posOrder, p.point)))) return false;
    }
  }
  return Object.values(s.flights).every(g => {
    const o = g.order;
    if (o?.coordinatedWave !== undefined) {
      const wave = released.get(o.coordinatedWave);
      if (!wave?.launched.includes(g.id) || g.state !== "air" ||
          (engine.TYPES[g.type].fighter ? o.kind !== "escort" || o.escortPackage !== wave.wave :
            o.kind !== "attack" || g.package !== wave.wave)) return false;
    }
    if ((o?.coordination !== undefined || o?.launchAt !== undefined) && !members.has(g.id)) return false;
    return g.elements.every(e => e.kind !== "rendezvous" || e.status !== "air" || o?.coordination);
  });
}

function validHistory(history, state, { deployment, manifest }, retired, engine) {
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
          (!retired && group.lineage && !engine.aircraftCapacity)) return false;
      if (manifest.rulesVersion === 5 && (!Array.isArray(group.airborne) || group.airborne.some(e =>
          !isRecord(e) || (Object.hasOwn(e, "returning") && typeof e.returning !== "boolean")))) return false;
      const flight = state.flights[group.id] ?? retired?.get(group.id);
      if (!retired && engine.aircraftCapacity && !isDeepStrictEqual(group.lineage, flight?.lineage)) return false;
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
    if (legacy && (!legacyCompatible || validateOrganization)) {
      throw new Error("Unversioned room requires the original IC 004 Midway definition");
    }
    // Older IC 004 games could omit mode. Stage that default until the entire
    // replay passes validation, just like the RNG binding and format markers.
    const mode = legacy ? room.mode ?? "pvp" : room.mode;
    if (!validateOrganization && (Object.hasOwn(room, "organization") ||
        (!engine.aircraftCapacity && Object.values(room.state?.flights ?? {}).some(g => g?.lineage)))) {
      throw new Error("Unexpected organization data in a standard Midway room");
    }
    const retired = validateOrganization?.({ scenario, engine }, room);
    if (!scenario.manifest.modes.includes(mode) || !sides.includes(room.hostSide) ||
        !isRecord(room.seats?.[room.hostSide]) || !validState(room.state, mode, scenario, retired, engine)) {
      throw new Error("Invalid Midway room or state for this definition");
    }
    for (const side of sides) {
      const chart = room.seats[side]?.chart;
      const revision = room.seats[side]?.chartRevision;
      if (chart === undefined && revision === undefined) continue;
      if (!Number.isSafeInteger(revision) || revision < 1 || !validChart(chart, room.state, side, engine)) {
        throw new Error("Invalid private chart");
      }
    }
    if ((!validateOrganization && (Object.hasOwn(room.state, "taskForces") ||
        Object.hasOwn(room.state, "nextTaskForce"))) || !engine.taskForces.valid(room.state, sides)) {
      throw new Error("Invalid Midway task forces");
    }
    if (engine.aircraftCapacity && !validDeckLoads(room.state, engine, scenario.deployment, Boolean(retired))) {
      throw new Error("Invalid Midway aircraft inventory or service queue");
    }
    if (scenario.manifest.rulesVersion === 5) {
      if (room.state.randomState < 0 || room.state.randomState > 0xffffffff) throw new Error("Invalid Midway RNG state");
      if (!validIdentification(room.state)) throw new Error("Invalid naval identification");
    }
    if (engine.draftFlight && !validFlightProfiles(room.state)) throw new Error("Invalid Midway flight profiles");
    if (engine.draftMissions && !validMissionState(room.state, engine)) throw new Error("Invalid Midway mission state");
    if (!validAirWaves(room.state, engine, retired)) throw new Error("Invalid Midway air waves");
    if (engine.coordination && !validCoordination(room, engine)) throw new Error("Invalid coordinated strike");
    if (!validHistory(room.history, room.state, scenario, retired, engine)) throw new Error("Invalid Midway replay history");
    if (legacy) room.mode = mode;
    engine.attachRandom(room.state);
  };
}

module.exports = { createRecovery, supportsLegacy, validChart };
