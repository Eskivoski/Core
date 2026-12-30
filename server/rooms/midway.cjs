"use strict";

const { randomBytes } = require("node:crypto");
const { isDeepStrictEqual: same } = require("node:util");
const { projectClassifications } = require("../adapters/midway-1942/counters.cjs");

function actors({ sides }, { mode, hostSide }) {
  if (!sides.includes(hostSide)) throw new Error("Invalid host side");
  return mode === "pvp" ? sides : [hostSide];
}

function create({ engine, sides }, { mode, hostSide }) {
  const computerSide = mode === "pvp" ? null : engine.other(hostSide);
  return {
    mode, hostSide, secret: randomBytes(24).toString("hex"), invitation: null,
    ready: Object.fromEntries(sides.map(side => [side, false])),
    pauseVote: null, paused: false, pauseReason: null, speed: 1, clock: 0, history: [],
    state: engine.create({ human: hostSide, computerSide, demo: mode === "demo" })
  };
}

// Private T03 frames follow the HTTP server's capture format. The integration
// test compares these against server.cjs without introducing a listener here.
function capture({ engine, sides, scenario }, { state, history }) {
  const v07 = scenario.manifest.rulesVersion === 5;
  const ships = Object.values(state.bases).map(b => ({
    id: b.id, side: b.side, name: b.name, kind: b.kind, island: b.island,
    ...(engine.aircraftCapacity && Number.isFinite(engine.carrierCapacity(b)) && {
      capacity: engine.carrierCapacity(b), aboard: engine.aboard(state, b), capacityUnit: "aircraft"
    }),
    pos: b.pos, heading: b.heading ?? 0, route: b.route, hp: b.hp, installations: b.installations,
    deck: b.deck, runways: b.runways, disabledUntil: b.disabledUntil, lostAt: b.lostAt
  }));
  const flights = Object.values(state.flights).map(g => ({
    id: g.id, side: g.side, name: g.name, type: g.type, base: g.base, home: g.home, origin: g.origin,
    ...(v07 && g.lineage && { lineage: g.lineage }),
    ...(engine.draftMissions && g.transferDestination ? { transferDestination: g.transferDestination } : {}),
    count: g.count, initial: g.initial, state: g.state,
    ...(engine.draftFlight ? { flightLevel: g.flightLevel ?? 0, maxSpeed: Boolean(g.maxSpeed) } : {}),
    pos: g.state === "air" ? engine.getPosition(g) : null,
    lostAt: g.lostAt, lostPosition: g.lostPosition,
    serviceBlocked: g.state === "service" && engine.serviceBlocked(state, state.bases[g.base]),
    ...(engine.draftMissions ? { payload: g.payload, serviceAmmo: g.serviceAmmo, serviceRemaining: g.serviceRemaining,
      launchPriority: g.launchPriority } : {}),
    until: g.until,
    airborne: g.elements.filter(e => e.status === "air").map(e => ({
      pos: e.pos, heading: e.heading, fuel: e.fuel, count: e.count, kind: e.kind, engaged: Boolean(e.engagement),
      ...(v07 && typeof e.returning === "boolean" && { returning: e.returning }),
      ...(engine.draftMissions && e.ammo !== undefined ? { ammo: e.ammo } : {}),
      ...(engine.draftFlight ? { level: e.level, levelTarget: e.levelTarget, levelChangeAt: e.levelChangeAt,
        maxSpeed: Boolean(g.maxSpeed) } : {})
    })),
    heading: g.elements.find(e => e.status === "air")?.heading ?? 0
  }));
  const contacts = Object.fromEntries(sides.map(side => {
    const visible = engine.visibleContacts(Object.values(state.intel[side]), state.time);
    return [side, v07 ? visible.map(({ confusionAt, visualSince, ...c }) => c) : visible];
  }));
  history.push(structuredClone({ time: state.time, ships, flights, contacts, midwayIntel: state.midwayIntel }));
}

function command(context, room, side, order) {
  const { engine, sides } = context;
  const { state, ready } = room;
  if (state.phase === "setup" && same(order, { kind: "ready" })) {
    ready[side] = !ready[side];
    if (room.mode !== "pvp" || sides.every(team => ready[team])) {
      if (!engine.start(state)) return false;
      capture(context, room);
    }
    return true;
  }
  const { ids, route } = order ?? {};
  return same(order, { kind: "course", ids, route }) &&
    Array.isArray(ids) && ids.length <= 100 && ids.every(id => typeof id === "string" && Object.hasOwn(state.bases, id)) &&
    Array.isArray(route) && route.length <= 32 && route.every(p =>
      Number.isFinite(p?.x) && Number.isFinite(p?.y) && same(p, { x: p.x, y: p.y })) &&
    engine.setCourses(state, side, ids, route);
}

function tick(context, room) {
  if (room.paused || room.state.phase !== "play") return false;
  context.engine.tick(room.state);
  if (room.state.phase === "end" || room.state.time % 1 === 0) capture(context, room);
  return true;
}

function project({ projectCounters, scenario }, { state, ready }, side) {
  const own = units => Object.values(units).filter(unit => unit.side === side);
  const bases = own(state.bases);
  const flights = own(state.flights);
  const counters = projectCounters(bases, flights);
  const classifications = projectClassifications(scenario, bases, flights);
  return {
    phase: state.phase, time: state.time, human: side, ready: ready[side],
    bases: bases.map(({ id, pos, route, hp }) => ({ id, pos, route, hp,
      counter: counters.get(id), classification: classifications.get(id) })),
    flights: flights.map(({ id, type, count, base }) => ({ id, type, count, base,
      counter: counters.get(id), classification: classifications.get(id) }))
  };
}

module.exports = { actors, create, command, tick, project };
