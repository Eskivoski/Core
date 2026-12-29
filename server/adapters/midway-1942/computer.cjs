"use strict";

// A diversion changes the launch deck, never the original raid assignment.
const midwayRaid = { akagi: "val", kaga: "val", soryu: "kate", hiryu: "kate" };
const raidGroup = g => g.side === "jp" && midwayRaid[g.origin] === g.type;
const navalReserve = g => g.side === "jp" && (g.type === "kate" || g.type === "val") && !raidGroup(g);

module.exports = ({
  splitRaids, recentNavalReport, distanceFuel, interceptionFuel,
  timeLimit, RESERVE, TYPES, INTERCEPT, LAUNCH, advanceBase, assignedHome, canFollow, clamp, compatibleLandingBase,
  distance, facility, hasLandingSpace, holdingStrike, inCombat, known, landingPlan, launchCanReach, lead, log,
  navalReference, order, other, pendingStrike, reachable, retargetWave, returnWave, routeRisk, sectorPoint,
  setCourse, targetElement, validOrder, visualScouts, waveGroups, waveReturnGroups, draftFlight, flightEstimate,
  flightPerformance, withReserve, flightBudget, flightPlan
}) => {
  function permitted(g, contact) {
    if (!splitRaids || g.side !== "jp") return true;
    if (contact.id === "midway") return raidGroup(g);
    return !navalReserve(g) || contact.unitType === "carrier";
  }

  function strikeRecoveryFits(s, g, e, target, outboundTime) {
    const arrival = s.time + outboundTime;
    const reserve = e.fuel - outboundTime - RESERVE;
    if (arrival >= timeLimit(s) || reserve <= 0) return false;
    return Object.values(s.bases).some(b => {
      if (!compatibleLandingBase(s, g, b) || !hasLandingSpace(s, b, e)) return false;
      const base = { ...b, route: b.route.slice() };
      advanceBase(base, outboundTime);
      const recovery = landingPlan({ time: arrival }, base, target, TYPES[g.type].speed);
      return recovery && reserve > recovery.eta;
    });
  }

  function redirectWaitingStrikes(s, side, flights, naval) {
    const handled = new Set();
    const contacts = naval.filter(c => c.live);
    for (const g of flights) {
      if (g.side !== side || g.order?.kind !== "orbit" || !g.armed || g.spent ||
          !g.elements.some(holdingStrike)) continue;
      const wave = g.package;
      const key = wave ?? g.id;
      if (handled.has(key)) continue;
      handled.add(key);
      const groups = wave == null ? [g] : waveGroups(s, side, wave);
      if (groups.some(inCombat)) continue;
      const returning = wave == null
        ? flights.filter(unit => unit === g || (unit.side === side &&
          unit.order?.kind === "escort" && unit.order.target === g.id))
        : waveReturnGroups(s, side, wave);
      const speed = Math.min(...groups.map(unit => TYPES[unit.type].speed));
      const options = [];
      for (const contact of contacts) {
        const attack = { kind: "attack", target: contact.id };
        if (groups.some(unit => !permitted(unit, contact) || !validOrder(s, unit, attack))) continue;
        let timeToTarget = 0;
        const viable = groups.every(unit => {
          if (draftFlight) {
            const estimate = flightEstimate(s, unit, attack);
            if (!estimate || !unit.elements.some(pendingStrike)) return false;
            timeToTarget = Math.max(timeToTarget, estimate.eta);
            return estimate.returnMargin > 0 && s.time + estimate.eta < timeLimit(s);
          }
          const pending = unit.elements.filter(pendingStrike);
          return pending.length > 0 && pending.every(e => {
            const eta = distance(e.pos, contact.pos) * 60 / speed;
            timeToTarget = Math.max(timeToTarget, eta);
            return strikeRecoveryFits(s, unit, e, contact.pos, eta);
          });
        });
        if (viable) options.push({ contact, attack, timeToTarget });
      }
      options.sort((a, b) =>
        Number(b.contact.unitType === "carrier") - Number(a.contact.unitType === "carrier") ||
        a.timeToTarget - b.timeToTarget);
      const next = options[0];
      if (next) {
        const ids = wave == null ? order(s, side, [g.id], next.attack) :
          retargetWave(s, side, g.id, next.contact.id);
        for (const id of ids) {
          log(s, side, "evStrikeRedirected", s.flights[id].name, navalReference(next.contact));
        }
        if (ids.length) continue;
      }
      if (returning.some(inCombat)) continue;
      const ids = wave == null ? order(s, side, returning.map(unit => unit.id), { kind: "return" }) :
        returnWave(s, side, wave);
      // Report the accepted returns in the same flight order as movement.
      // Package membership can follow a restored ledger's insertion order.
      const reports = splitRaids ? flights.filter(unit => groups.includes(unit)) : groups;
      for (const unit of reports) {
        if (ids.includes(unit.id)) log(s, side, "evStrikeReturning", unit.name);
      }
    }
  }

  // Follow the same roster order as detection and launch, including after reload.
  function ai(s, side, all, bases) {
    const available = g => g.state === "ready" && !g.order;
    const sightings = known(s, side);
    const ships = bases.filter(b => b.side === side && b.hp > 0);
    const naval = sightings.filter(c => recentNavalReport(s, c));
    const airborne = sightings.filter(c => c.kind === "air" && c.live);
    if (splitRaids && side === "jp") {
      // Any recent naval report starts preparation. Only an identified
      // carrier can receive a reserve strike order.
      for (const g of all) {
        if (!navalReserve(g) || !available(g)) continue;
        if (naval.length && facility(s, s.bases[g.base])) g.navalReadyAt ??= s.time + LAUNCH;
        else delete g.navalReadyAt;
      }
    }
    redirectWaitingStrikes(s, side, all, naval);
    const committed = new Map();
    for (const g of all) {
      if (g.side !== side || g.order?.kind !== "attack" || g.spent || g.state === "lost" ||
          (g.state === "air" && !g.elements.some(e => e.status === "air" && !e.returning))) continue;
      committed.set(g.order.target, (committed.get(g.order.target) || 0) + 1);
    }
    const scoutingGroups = all.filter(g => g.side === side && TYPES[g.type].scout);
    const maintainingContact = e => e.status === "air" && !e.returning &&
      e.kind === "follow" && s.intel[side][e.target]?.live;
    const trackedContacts = new Set(scoutingGroups.flatMap(g => g.elements.filter(maintainingContact).map(e => e.target)));
    for (const [index, b] of ships.entries()) {
      const mine = all.filter(g => g.base === b.id);
      const objectives = naval.slice().sort((a, c) =>
        distance(b.pos, a.pos) - distance(b.pos, c.pos) + (a.live ? 0 : 8) - (c.live ? 0 : 8));
      const [objective] = objectives;
      if (!b.island && !b.route.length) {
        b.legNumber = (b.legNumber || 0) + 1;
        const outer = b.legNumber % 2 === 0;
        const lane = clamp((b.stationLane ?? .5) + (outer ? -.10 : .10), .02, .98);
        const closing = side === "jp" && (naval.length || s.time > 75);
        const radius = (closing ? (outer ? 48 : 28) : (outer && !s.demo ? 108 : 77)) - (b.kind === "cruiser" ? 9 : 0);
        const goal = sectorPoint(side, lane, radius);
        if (!routeRisk(s, [{ ...b, route: [goal] }]).length) setCourse(s, b, [goal]);
      }
      const scouts = mine.filter(g => TYPES[g.type].scout);
      for (const g of scouts) {
        const lane = (scoutingGroups.indexOf(g) + g.searchSorties * 3) % scoutingGroups.length;
        const fraction = (lane + .5) / scoutingGroups.length;
        const aim = g.type === "pby" && !g.opening && !g.searchSorties ? sectorPoint("jp", .5, 112) : sectorPoint(other(side), fraction, g.searchSorties % 2 ? 82 : 108);
        const reserve = side === "us" && !b.island && index > 0 && s.time < 60 &&
          scoutingGroups.filter(unit => unit.state === "air").length >= 2;
        if (available(g) && !reserve && s.time < timeLimit(s) - 30) {
          const sweep = sectorPoint(other(side), clamp(fraction + (fraction < .5 ? .17 : -.17), 0, 1), 70);
          order(s, side, [g.id], { kind: "search", route: [aim, sweep] });
          g.searchSorties++;
        } else if (splitRaids && g.state === "air") {
          // v.07 assigns a scout only to the base's leading live objective.
          // Following a second contact changes subsequent identification rolls.
          if (objective?.live && !scoutingGroups.some(unit => unit.elements.some(e =>
            maintainingContact(e) && e.target === objective.id))) {
            order(s, side, [g.id], { kind: "follow", target: objective.id });
          }
        } else if (g.state === "air" && !g.elements.some(maintainingContact)) {
          const target = objectives.find(c => c.live && !trackedContacts.has(c.id) && canFollow(s, g, c.id));
          if (target && order(s, side, [g.id], { kind: "follow", target: target.id }).length) {
            trackedContacts.add(target.id);
          }
        }
      }
      const fighters = mine.filter(g => TYPES[g.type].fighter);
      for (const fighter of fighters.filter(g => g.state === "air")) {
        const unit = fighter.elements.find(e => e.status === "air" && !e.engagement && !e.returning &&
          (e.kind === "patrol" || e.kind === "route"));
        if (!unit) continue;
        const anchor = unit.posOrder || s.bases[assignedHome(fighter, unit)].pos;
        const defending = unit.kind === "patrol" && distance(unit.pos, anchor) <= 8;
        const reserve = reachable(s, fighter, unit);
        if (!reserve) continue;
        const scout = visualScouts(s, fighter).find(c => {
          const target = targetElement(s, c.id);
          if (!target || target.engagement || unit.fought?.has(c.id) ||
              all.some(g => g.side === side && g.elements.some(e => e.status === "air" &&
                !e.returning && e.kind === "intercept" && e.target === c.id))) return false;
          if (defending && (distance(c.pos, anchor) > 8 ||
              airborne.some(threat => !TYPES[threat.unitType]?.scout && distance(threat.pos, anchor) < 22))) return false;
          if (distanceFuel) return unit.fuel > withReserve(reserve) + interceptionFuel(s, fighter, unit, c);
          if (draftFlight) {
            const plan = flightPlan(fighter, unit, s.time);
            const approach = lead(unit.pos, c, plan[0].speed);
            const trip = flightBudget(plan, distance(unit.pos, approach), true);
            return unit.fuel > withReserve(reserve) + trip.fuelCost +
              INTERCEPT * flightPerformance(fighter, trip.level, false, true).rate;
          }
          const approach = lead(unit.pos, c, TYPES[fighter.type].speed);
          const eta = distance(unit.pos, approach) * 60 / TYPES[fighter.type].speed;
          return unit.fuel > reserve.eta + RESERVE + INTERCEPT + eta;
        });
        if (scout) order(s, side, [fighter.id], { kind: "intercept", target: scout.id });
      }
      if (!facility(s, b)) continue;
      const standing = fighters.some(g => g.order?.kind === "patrol" && (g.state === "launching" ||
        g.elements.some(e => e.status === "air" && !e.returning)));
      if ((!standing || (b.island && fighters.filter(g => g.order?.kind === "patrol").length < 2)) && (b.island || s.time >= 30)) {
        const fighter = fighters.find(available);
        if (fighter) order(s, side, [fighter.id], { kind: "patrol" });
      }
      const reservist = fighters.find(available);
      if (reservist && b.kind === "carrier" && standing && s.time > 32 && !objective &&
          !airborne.some(c => distance(c.pos, b.pos) < 30)) {
        const reinforcement = ships.filter(base => base.id !== b.id && facility(s, base) &&
          airborne.some(c => distance(c.pos, base.pos) < 26 && !TYPES[c.unitType]?.scout) &&
          all.filter(g => g.side === side && TYPES[g.type].fighter && g.count &&
            (g.base === base.id || g.transferDestination === base.id)).length < 4)
          .sort((a, c) => distance(b.pos, a.pos) - distance(b.pos, c.pos))[0];
        if (reinforcement) order(s, side, [reservist.id], { kind: "transfer", target: reinforcement.id });
      }
      if (reservist && available(reservist)) {
        const threat = airborne.filter(c => !TYPES[c.unitType]?.scout && distance(c.pos, b.pos) < 29 &&
          (c.pos.x - b.pos.x) * c.velocity.x + (c.pos.y - b.pos.y) * c.velocity.y < -.3)
          .sort((a, c) => distance(a.pos, b.pos) - distance(c.pos, b.pos))
          .find(c => launchCanReach(s, reservist, c.id, LAUNCH));
        if (threat) order(s, side, [reservist.id], { kind: "intercept", target: threat.id });
      }
      const opening = side === "jp" && s.time < 8;
      const attackers = mine.filter(g => (available(g) || (b.island && g.state === "air" && g.order?.kind === "route" && g.armed && !g.spent && g.elements.some(e => !e.returning))) && TYPES[g.type].strike && !TYPES[g.type].scout);
      if (!attackers.length) continue;
      const priorities = naval.slice();
      const raidLimit = opening ? (splitRaids ? 6 : 20) : Math.max(2, Math.ceil(s.midwayIntel.installations / 7));
      const remainingMidwayRaid = Math.max(0, raidLimit - (committed.get("midway") || 0));
      if (side === "jp" && remainingMidwayRaid && !s.midwayIntel.destroyed) {
        priorities.push({ id: "midway", pos: s.bases.midway.pos, live: true });
      }
      const priority = c => (c.unitType === "cruiser" ? 85 : 0) + (c.damage === "damageHeavy" ? -18 : 0) + (c.id === "midway" && opening ? -500 : 0) + distance(b.pos, c.pos) + 11 * (committed.get(c.id) || 0) +
        (c.live ? 0 : 12) + (c.id === "midway" && naval.length ? 28 : 0);
      priorities.sort((a, c) => priority(a) - priority(c));
      const options = priorities.map(c => {
        const miles = distance(b.pos, c.pos);
        const viable = attackers.filter(g => {
          const attack = { kind: "attack", target: c.id };
          if (!permitted(g, c) || !validOrder(s, g, attack)) return false;
          if (draftFlight) {
            const estimate = flightEstimate(s, g, attack);
            return estimate?.returnMargin > 0 && s.time + estimate.eta < timeLimit(s);
          }
          const type = TYPES[g.type];
          return (g.state === "air" ? g.elements.some(e => !e.returning && e.status === "air" &&
              (distance(e.pos, c.pos) + miles) * 60 / type.speed + RESERVE < e.fuel &&
              s.time + distance(e.pos, c.pos) * 60 / type.speed < timeLimit(s)) :
              miles * 120 / type.speed + RESERVE < type.fuel && s.time + miles * 60 / type.speed + LAUNCH < timeLimit(s));
        }).slice(0, c.id === "midway" ? remainingMidwayRaid : 4);
        return { target: c.id, pos: c.pos, miles, viable };
      });
      const strike = options.find(option => option.viable.length);
      if (!strike) continue;
      const { target, pos, miles, viable } = strike;
      const wave = b.island ? viable.filter(g => (g.type === "fortress") === viable.some(unit => unit.type === "fortress")) : viable;
      const sent = order(s, side, wave.map(g => g.id), { kind: "attack", target });
      committed.set(target, (committed.get(target) || 0) + sent.length);
      const escort = fighters.find(g => {
        if (!available(g)) return false;
        if (!draftFlight) return miles * 120 / TYPES[g.type].speed + 16 < TYPES[g.type].fuel;
        const margin = flightEstimate(s, g, { kind: "route", pos })?.returnMargin;
        const combat = distanceFuel ? INTERCEPT * flightPerformance(g, 0, false, true).rate : 11;
        return margin > combat;
      });
      if (escort && sent.length) order(s, side, [escort.id], { kind: "escort", target: sent[0] });
    }
  }

  return ai;
};

module.exports.navalReserve = navalReserve;
