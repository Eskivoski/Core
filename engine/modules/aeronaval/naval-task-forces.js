"use strict";

const { isDeepStrictEqual: same } = require("node:util");
const { planFormationRoute, formationPositions } = require("./formation-route.js");

function createTaskForces({ inMap, resolveLeg, returnPoints = {}, navalPriority = () => undefined }) {
  // Midway's navigable area is the bounded sea map. Its chart illustration
  // is schematic and supplies no navigation geometry.
  function leg(query) {
    if (!point(query.from) || !point(query.to)) return null;
    const via = resolveLeg ? resolveLeg(query) : [];
    return validRoute(via) ? via : null;
  }
  const forces = (state, side) => state.taskForces?.[side] ?? [];
  const find = (state, side, number) => forces(state, side).find(force => force.number === number);
  const ownShip = (state, side, id) => Object.hasOwn(state.bases, id) &&
    state.bases[id].side === side && !state.bases[id].island && state.bases[id].hp > 0;
  const compile = (members, waypoints) => planFormationRoute({
    members, waypoints, resolveLeg: leg, allowSingleMember: true
  });
  const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && inMap(p);
  const validRoute = route => Array.isArray(route) && [...route].every(point);
  const end = plan => plan.rendezvousAt + plan.shared.duration;
  const remaining = (track, elapsed) => track.stops.filter(stop => stop.at > elapsed);
  const idsOf = force => force.plan.approaches.map(({ id }) => id);

  function representative(ids, flagshipId, previousId) {
    const ranked = ids.filter(id => navalPriority(id) !== undefined);
    if (!ranked.length) return undefined;
    const best = Math.min(...ranked.map(navalPriority));
    const eligible = ranked.filter(id => navalPriority(id) === best);
    if (eligible.includes(flagshipId)) return flagshipId;
    if (eligible.includes(previousId)) return previousId;
    return eligible.sort()[0];
  }

  function presentation(ids, flagshipId, previousId) {
    const representativeId = representative(ids, flagshipId, previousId);
    return {
      ...(ids.includes(flagshipId) ? { flagshipId } : {}),
      ...(representativeId === undefined ? {} : { representativeId })
    };
  }

  function motion(force, approach, elapsed) {
    const { plan } = force;
    const stops = [];
    if (elapsed < approach.departAt) stops.push({ at: approach.departAt, pos: approach.origin });
    if (elapsed < plan.rendezvousAt) {
      for (const stop of remaining(approach, elapsed - approach.departAt)) {
        const at = Math.min(stop.at + approach.departAt, plan.rendezvousAt);
        if (at > elapsed) stops.push({ at, pos: stop.pos });
      }
    }
    for (const stop of remaining(plan.shared, elapsed - plan.rendezvousAt)) {
      stops.push({ at: stop.at + plan.rendezvousAt, pos: stop.pos });
    }
    return {
      route: stops.map(({ pos }) => ({ ...pos })),
      routeTimes: stops.map(({ at }) => at - elapsed)
    };
  }

  function sample(state, force) {
    const elapsed = state.time - force.startedAt;
    const positions = formationPositions(force.plan, elapsed);
    for (const [index, { id, pos }] of positions.entries()) {
      const ship = state.bases[id];
      if (ship.hp <= 0) continue;
      const { x, y } = ship.pos;
      if (x !== pos.x || y !== pos.y) ship.heading = Math.atan2(pos.y - y, pos.x - x);
      Object.assign(ship, motion(force, force.plan.approaches[index], elapsed), {
        pos, followTarget: null,
        routeSpeed: elapsed < force.plan.rendezvousAt ? ship.speed : force.plan.cruiseSpeed
      });
    }
  }

  function release(ship, stop) {
    if (stop) ship.route = [];
    delete ship.routeTimes;
    ship.routeSpeed = null;
  }

  function dissolve(state, side, force, stop) {
    for (const id of idsOf(force)) release(state.bases[id], stop);
    state.taskForces[side] = forces(state, side).filter(entry => entry !== force);
  }

  function install(state, side, force, prior) {
    if (!state.taskForces) state.taskForces = { jp: [], us: [] };
    state.taskForces[side] = prior
      ? forces(state, side).map(entry => entry === prior ? force : entry)
      : [...forces(state, side), force];
    sample(state, force);
    if (force.withdrawing && !end(force.plan)) dissolve(state, side, force, true);
  }

  function command(state, side, { action, number, ids, route, stop = false, flagshipId }) {
    if (state.phase !== "play") return false;
    const prior = find(state, side, number);
    if (action === "dissolve") {
      if (!prior || typeof stop !== "boolean") return false;
      dissolve(state, side, prior, stop);
      return true;
    }
    if (action === "create" ? number !== undefined : !prior) return false;
    if (action === "flagship") {
      const members = idsOf(prior);
      if (flagshipId !== null && !members.includes(flagshipId)) return false;
      const { flagshipId: previousFlagship, representativeId, ...force } = prior;
      const visual = presentation(members, flagshipId, representativeId);
      state.taskForces[side] = forces(state, side).map(entry => entry === prior ? { ...force, ...visual } : entry);
      return true;
    }
    if (!["create", "course", "join", "withdraw"].includes(action)) return false;
    const adds = action === "create" || action === "join";
    const ships = adds ? ids : [];
    if (!Array.isArray(ships) || (adds && ships.length < (prior ? 1 : 2)) ||
        new Set(ships).size !== ships.length ||
        ships.some(id => !ownShip(state, side, id) ||
          forces(state, side).some(force => idsOf(force).includes(id)))) return false;
    const memberIds = [...(prior ? idsOf(prior) : []), ...ships];
    if (!memberIds.every(id => ownShip(state, side, id))) return false;

    if (flagshipId !== undefined && flagshipId !== null && !memberIds.includes(flagshipId)) return false;
    const visual = presentation(memberIds, flagshipId === undefined ? prior?.flagshipId : flagshipId,
      prior ? representative(idsOf(prior), prior.flagshipId, prior.representativeId) : undefined);

    const withdrawing = action === "withdraw";
    const waypoints = route ?? [];
    if (!validRoute(waypoints) || (!withdrawing && !waypoints.length)) return false;
    const next = state.nextTaskForce?.[side] ?? 1;
    if (!prior && (!Number.isSafeInteger(next) || next >= Number.MAX_SAFE_INTEGER)) return false;
    const members = memberIds.map(id => state.bases[id]);
    const together = prior && state.time - prior.startedAt >= prior.plan.rendezvousAt;
    const meeting = withdrawing ? (together ? members[0].pos : prior.plan.shared.origin) : waypoints[0];
    const path = withdrawing
      ? [meeting, ...(waypoints.length ? waypoints : [returnPoints[side] ?? prior.meeting])]
      : waypoints;
    const plan = compile(members, path);
    if (!plan) return false;
    install(state, side, {
      number: prior?.number ?? next,
      meeting: withdrawing ? prior.meeting : plan.shared.origin,
      startedAt: state.time, withdrawing, waypoints: path.map(({ x, y }) => ({ x, y })), plan, ...visual
    }, prior);
    if (!prior) {
      state.nextTaskForce ??= { jp: 1, us: 1 };
      state.nextTaskForce[side] = next + 1;
    }
    return true;
  }

  function detach(state, side, departing) {
    for (const force of forces(state, side)) {
      const ids = idsOf(force);
      const lost = ids.filter(id => departing.includes(id));
      if (!lost.length) continue;
      const members = ids.filter(id => !lost.includes(id)).map(id => state.bases[id]);
      const elapsed = state.time - force.startedAt;
      const cruiseElapsed = elapsed - force.plan.rendezvousAt;
      const meeting = cruiseElapsed >= 0 ? members[0]?.pos : force.plan.shared.origin;
      const waypoints = [
        meeting, ...remaining(force.plan.shared, cruiseElapsed).map(({ pos }) => pos)
      ];
      const plan = members.length && compile(members, waypoints);
      if (!plan) {
        dissolve(state, side, force, false);
        continue;
      }
      for (const id of lost) release(state.bases[id], false);
      const { flagshipId, representativeId, ...remainingForce } = force;
      const visual = presentation(members.map(({ id }) => id), flagshipId, representativeId);
      install(state, side, { ...remainingForce, startedAt: state.time, waypoints, plan, ...visual }, force);
    }
  }

  function advance(state) {
    const moving = new Set();
    if (!state.taskForces) return moving;
    for (const side of ["jp", "us"]) {
      for (const force of forces(state, side)) {
        sample(state, force);
        for (const id of idsOf(force)) moving.add(id);
        if (force.withdrawing && state.time - force.startedAt >= end(force.plan)) {
          dissolve(state, side, force, true);
        }
      }
    }
    return moving;
  }

  const view = (state, side) => forces(state, side).map(force => ({
    side, number: force.number, memberIds: idsOf(force), meeting: force.meeting,
    phase: force.withdrawing ? "withdrawing" :
      state.time - force.startedAt < force.plan.rendezvousAt ? "assembling" : "formed",
    ...presentation(idsOf(force), force.flagshipId, force.representativeId),
    cruiseSpeed: force.plan.cruiseSpeed
  }));

  function valid(state, sides) {
    if (!Object.hasOwn(state, "taskForces") && !Object.hasOwn(state, "nextTaskForce")) {
      return !Object.values(state.bases).some(ship => Object.hasOwn(ship, "routeTimes"));
    }
    if (!state.taskForces || !state.nextTaskForce ||
        !same(Object.keys(state.taskForces).sort(), [...sides].sort()) ||
        !same(Object.keys(state.nextTaskForce).sort(), [...sides].sort())) return false;
    const assigned = new Set();
    for (const side of sides) {
      const active = state.taskForces[side];
      const next = state.nextTaskForce[side];
      if (!Array.isArray(active) || !Number.isSafeInteger(next) || next < 1) return false;
      let previous = 0;
      for (const force of active) {
        const { number, plan, startedAt, meeting, withdrawing } = force ?? {};
        if (!Number.isSafeInteger(number) || number <= previous || number >= next ||
            !Number.isFinite(startedAt) || startedAt < 0 || startedAt > state.time ||
            !point(meeting) || typeof withdrawing !== "boolean" ||
            !Array.isArray(plan?.approaches) || !Array.isArray(plan.shared?.stops)) return false;
        previous = number;
        const members = plan.approaches.map(approach => ({
          id: approach?.id, pos: approach?.origin, speed: state.bases[approach?.id]?.speed
        }));
        if (members.some(({ id, pos }) => !ownShip(state, side, id) || !point(pos) || assigned.has(id))) return false;
        if ([force.flagshipId, force.representativeId].some(id => id !== undefined && !members.some(member => member.id === id))) return false;
        if (!validRoute(force.waypoints) || !same(compile(members, force.waypoints), plan)) return false;
        const elapsed = state.time - startedAt;
        if (withdrawing && elapsed >= end(plan)) return false;
        for (const [index, { id, pos }] of formationPositions(plan, elapsed).entries()) {
          const ship = state.bases[id];
          const expected = motion(force, plan.approaches[index], elapsed);
          if (!same(ship.pos, pos) || !same(ship.route, expected.route) ||
              !same(ship.routeTimes, expected.routeTimes) || ship.followTarget !== null ||
              ship.routeSpeed !== (elapsed < plan.rendezvousAt ? ship.speed : plan.cruiseSpeed)) return false;
          assigned.add(id);
        }
      }
    }
    return Object.values(state.bases).every(ship => assigned.has(ship.id) === Object.hasOwn(ship, "routeTimes"));
  }

  function validFrame(frame, sides, organized) {
    if (!Object.hasOwn(frame, "taskForces")) return true;
    if (!organized || !Array.isArray(frame.taskForces)) return false;
    const ships = new Map(frame.ships.map(ship => [ship.id, ship]));
    const assigned = new Set();
    const numbers = new Set();
    for (const force of frame.taskForces) {
      const { side, number, memberIds, phase, cruiseSpeed, meeting } = force ?? {};
      const key = side + ":" + number;
      if (!sides.includes(side) || !Number.isSafeInteger(number) || number < 1 || numbers.has(key) ||
          !Array.isArray(memberIds) || !memberIds.length || !point(meeting) ||
          !["formed", "assembling", "withdrawing"].includes(phase) ||
          !Number.isFinite(cruiseSpeed) || cruiseSpeed <= 0) return false;
      if ([force.flagshipId, force.representativeId].some(id => id !== undefined && !memberIds.includes(id))) return false;
      numbers.add(key);
      for (const id of memberIds) {
        const ship = ships.get(id);
        if (ship?.side !== side || ship.island || !(ship.hp > 0) || assigned.has(id)) return false;
        assigned.add(id);
      }
    }
    return true;
  }

  return { command, detach, advance, view, valid, validFrame };
}

module.exports = { createTaskForces };
