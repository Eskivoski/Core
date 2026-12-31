"use strict";

function createMidwayEngine({ computerFactory, flightOperations, formationRoute, configuration, units, deployment, createTaskForces }) {
  const { types: TYPES, surface, airCombat, patrol } = configuration;
  const { carrierCapacity: CARRIER_CAPACITY, shipVisualRange: visualShip, cruiserVisualRange, cruiserAA, landBase } = surface;
  const { initialInstallations, damagePerHit, runways, runwayDamage, runwayThreshold, runwayRepairDelay,
    runwayRepairRate, runwayLaunchInterval, legacySpeed } = landBase;

  const draftFlight = configuration.rulesVersion >= 2;
  const expandedMap = configuration.rulesVersion === 5;
  const distanceFuel = configuration.rulesVersion === 5;
  const { limitPerformance, planUntil, planAfter, formationPlan, timeToContact } = flightOperations;
  const draftMissions = configuration.rulesVersion === 3 || expandedMap;
  const fighterAmmo = airCombat?.fighterAmmoMinutes;
  const hasAmmo = e => !draftMissions || e.ammo > 0;
  const LEVEL_FUEL_RATE = [1.1, 1, .9];
  const validLevel = level => Number.isInteger(level) && level >= 0 && level < LEVEL_FUEL_RATE.length;
  const flightLevel = e => e?.level ?? 0;
  const levelStep = (current, target) => target > current ? 3 : 1;

  function flightPerformance(g, level = 0, climbing = false, sprint = false) {
    const nominal = TYPES[g.type]?.speed ?? 0;
    if (!draftFlight) return { speed: nominal, rate: 1 };
    const fast = g.maxSpeed || sprint;
    if (distanceFuel) {
      const speed = fast ? nominal * (climbing ? .9 : 1) : TYPES[g.type].cruise;
      const costPerMile = LEVEL_FUEL_RATE[level] * (fast ? 1.15 : 1);
      return { speed, rate: speed * costPerMile / 60, costPerMile, level };
    }
    return {
      speed: nominal * (fast ? climbing ? .9 : 1 : .75),
      rate: LEVEL_FUEL_RATE[level] * (fast ? 1.5 : 1)
    };
  }

  function requestedLevel(e, level, time) {
    const current = flightLevel(e);
    const sameDirection = Math.sign(e.levelTarget - current) === Math.sign(level - current);
    if (level === current) return null;
    return sameDirection && e.levelChangeAt != null ? e.levelChangeAt : time + levelStep(current, level);
  }

  function requestLevel(e, level, time) {
    e.levelChangeAt = requestedLevel(e, level, time);
    e.levelTarget = level;
  }

  function flightPlan(g, e, time, target = e?.levelTarget ?? g.flightLevel ?? 0, sprint = false) {
    let level = flightLevel(e);
    const stages = [];
    if (draftFlight && level !== target) {
      const direction = Math.sign(target - level);
      const step = levelStep(level, target);
      let duration = requestedLevel(e ?? {}, target, time) - time;
      while (level !== target) {
        if (duration > 0) stages.push({ ...flightPerformance(g, level, direction > 0), duration, level });
        duration = step;
        level += direction;
      }
    }
    stages.push({ ...flightPerformance(g, level, false, sprint), duration: Infinity, level });
    return stages;
  }

  // Time is in minutes. Rates price each stage in the reader's own fuel
  // units (medium-cruise minutes through E01, equivalent NM for v.07).
  function flightBudget(plan, quantity, byDistance = false) {
    let eta = 0, fuelCost = 0, miles = 0;
    for (const { speed, rate, duration, level } of plan) {
      const time = Math.min(duration, byDistance ? quantity * 60 / speed : quantity);
      const segment = time * speed / 60;
      eta += time;
      fuelCost += time * rate;
      miles += segment;
      if (time < duration || !Number.isFinite(duration)) return { eta, fuelCost, miles, rate, level, stageRemaining: duration - time };
      quantity = Math.max(0, quantity - (byDistance ? segment : time));
    }
  }

  const legFuel = leg => leg.fuelCost ?? leg.eta;
  const withReserve = leg => legFuel(leg) + (leg.rate ?? 1) * RESERVE;

  function departureRange(g, fuel = TYPES[g.type].fuel) {
    let miles = 0;
    for (const stage of flightPlan(g, null, 0)) {
      const minutes = Math.min(stage.duration, fuel / stage.rate);
      miles += minutes * stage.speed / 60;
      fuel -= minutes * stage.rate;
      if (fuel <= 0 || !Number.isFinite(stage.duration)) return miles;
    }
  }

  const INTERNAL_REPLAY = true;
  const STEP = 0.25;
  const LIMIT = configuration.objectives?.fullMinutes ?? 420;
  const DEMO_LIMIT = configuration.objectives?.demoMinutes ?? 360;
  const timeLimit = s => s.demo ? DEMO_LIMIT : LIMIT;
  const SCALE = 3;
  const RADAR = 45;
  const MEMORY = 30;
  const contactMinutes = kind => configuration.contactMemoryMinutes?.[kind] ?? MEMORY;
  const currentContact = (c, time) => c.seen <= time && time - c.seen < contactMinutes(c.kind);
  // Keep the underlying intelligence for reports and mission prerequisites.
  // Confirmed losses are records, never actionable sightings.
  const visibleContacts = (contacts, time) =>
    contacts.filter(c => c.sunk || c.eliminated || currentContact(c, time));
  const NAVAL_IDENTIFICATION = 2;
  const RESERVE = 5;
  const aircraftCapacity = configuration.rulesVersion === 5 && surface.carrierCapacityUnit === "aircraft";
  const carrierCapacity = b => CARRIER_CAPACITY[b?.id] ?? Infinity;

  function aboard(s, b) {
    let count = 0;
    for (const g of Object.values(s.flights)) {
      if (g.state === "air") {
        // Until the last element returns, only landed survivors occupy a deck.
        for (const e of g.elements) {
          if (e.status !== "landed" || e.landing !== b.id) continue;
          count += aircraftCapacity ? e.count : 1;
          if (!aircraftCapacity) break;
        }
      } else if (g.state !== "lost" && g.count > 0 && g.base === b.id) {
        count += aircraftCapacity ? g.count : 1;
      }
    }
    return count;
  }

  function hasLandingSpace(s, b, e, forecast) {
    if (b.kind !== "carrier") return true;
    if (aircraftCapacity) {
      const load = forecast?.get(b.id) ?? aboard(s, b);
      return load + e.count <= carrierCapacity(b);
    }
    const group = s.flights[e.group];
    return group.elements.some(part => part.status === "landed" && part.landing === b.id) ||
      aboard(s, b) < carrierCapacity(b);
  }
  const LAUNCH = 6;
  const INTERCEPT = 6;
  const INTERCEPT_RANGE = 2.8;
  const STRIKE_RANGE = 1.6;
  const ESCORT_RADIUS = 8;
  const MAP = configuration.map?.dimensions ?? { width: 275, height: 200 };
  // Only generated placements use the reference scale. Stored positions,
  // ship starts, Tone's target and physical distances are already in NM.
  const placementScale = expandedMap ? configuration.map.placementScale : 1;
  const SEARCH_HALF_WIDTH = 20;
  const searchWaypoints = o => o.route ?? [o.pos];
  const MIDWAY = configuration.map?.anchor ?? { x: MAP.width / 2, y: MAP.height / 2 };
  const DEPLOY_MIN = 65;
  const DEPLOY_MAX = 115;
  const ZONES = configuration.map?.zones ?? {
    jp: { axis: Math.PI, half: Math.PI / 4, inner: DEPLOY_MIN, outer: DEPLOY_MAX },
    us: { axis: 0, half: Math.PI / 4, inner: DEPLOY_MIN, outer: DEPLOY_MAX }
  };
  const shipVisualRange = b => b.kind === "cruiser" && b.side === "jp" ? cruiserVisualRange : visualShip;
  const visualAir = 5;
  const isFloatplane = type => flightOperations.isFloatplane(TYPES[type]);
  const openingScoutIds = new Set(deployment?.groups.filter(group => group.openingSearch).map(group => group.id));

  const other = side => side === "us" ? "jp" : "us";
  const point = (x, y) => ({ x, y });
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  const copy = p => ({ x: p.x, y: p.y });
  const outward = (a, b, amount) => {
    const d = distance(a, b);
    if (d <= amount || d < 1e-7) return copy(b);
    return { x: a.x + (b.x - a.x) * amount / d, y: a.y + (b.y - a.y) * amount / d };
  };
  const inMap = p => p && p.x >= 0 && p.x <= MAP.width && p.y >= 0 && p.y <= MAP.height;
  const bearingTo = (from, to) => Math.atan2(to.y - from.y, to.x - from.x);
  const fromBearing = (from, angle, miles) => point(from.x + Math.cos(angle) * miles, from.y + Math.sin(angle) * miles);
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const angleFrom = (angle, axis) => Math.atan2(Math.sin(angle - axis), Math.cos(angle - axis));
  const sectorPoint = (side, fraction, miles) => {
    const z = ZONES[side];
    return fromBearing(MIDWAY, z.axis + (2 * fraction - 1) * z.half, miles);
  };
  const PATROL_RADIUS = expandedMap ? patrol.radius : flightPerformance({ type: patrol.type }).speed * patrol.elapsed / 60;
  const inZone = (side, p) => {
    const z = ZONES[side];
    if (!z || !inMap(p)) return false;
    const radius = distance(MIDWAY, p);
    return radius >= z.inner - 1e-7 && radius <= z.outer + 1e-7 &&
      Math.abs(angleFrom(bearingTo(MIDWAY, p), z.axis)) <= z.half + 1e-7;
  };
  const withinMap = p => point(Math.max(0, Math.min(MAP.width, p.x)), Math.max(0, Math.min(MAP.height, p.y)));

  // BEGIN SERVER SIMULATION
  const sharedAA = configuration.rulesVersion === 5;
  const splitRaids = configuration.rulesVersion === 5;
  const recentNavalReport = (s, c) => c?.kind === "naval" && s.time - c.seen <= 16;
  const placementPoint = (side, fraction, radius) => sectorPoint(side, fraction, radius * placementScale);

  function surfaceStart({ side, fixed, start, demo }, isDemo) {
    return fixed ? copy(fixed) : sectorPoint(side, start.fraction, isDemo ? demo.range : start.range);
  }

  function openingPatrolStart({ side, fraction }) {
    const zone = ZONES[side];
    const bearing = zone.axis + (2 * fraction - 1) * zone.half;
    return { bearing, heading: bearing };
  }

  function base(entry, demo) {
    const { id, side, typeId } = entry;
    const { label: name, kind, speed } = units[typeId];
    const island = kind === "island";
    const pos = surfaceStart(entry, demo);
    return { id, name, side, pos, kind, island, speed: speed ?? legacySpeed,
      route: [], hp: surface.initialHull, deck: surface.initialDeck, disabledUntil: 0, closedTime: 0, ...(island ? {
        installations: initialInstallations, runways: runways.slice(), runwayRepairAt: 0, launchBatchSize: 0, nextLaunchBatch: 0
      } : {}) };
  }

  function group(id, type, title, home, count) {
    return { id, type, name: title, side: home.side, base: home.id, home: home.id, origin: home.id, count, initial: count,
      state: "ready", until: 0, elements: [], order: null, spent: false, armed: false, sorties: 0, searchSorties: 0, package: null };
  }

  function nextAircraftNumber(numbers, side, title) {
    const key = side + ":" + title;
    const number = (numbers.get(key) ?? 0) + 1;
    numbers.set(key, number);
    return number;
  }

  // The current seed lives in the state so a loaded game continues the same random sequence.
  function attachRandom(s) {
    s.rng = () => {
      s.randomState = (s.randomState + 0x6d2b79f5) >>> 0;
      let value = Math.imul(s.randomState ^ (s.randomState >>> 15), s.randomState | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    return s;
  }

  function create({ rng, human = "us", computerSide = null, demo = false } = {}) {
    const fleet = deployment.surface.filter(entry => !demo || entry.demo);
    const bases = Object.fromEntries(fleet.map(entry => [entry.id, base(entry, demo)]));
    const aircraftNumbers = new Map();
    const flights = {};
    for (const entry of deployment.groups) {
      const { id, base: baseId, typeId, count, demoCount, firstLaunchAt, openingSearch, openingPatrol, draftName } = entry;
      if (demo && demoCount === undefined) continue;
      const { key: type, shortLabel: title, groupRole: role } = units[typeId];
      const home = bases[baseId];
      const number = nextAircraftNumber(aircraftNumbers, home.side, title);
      const name = { title, role, number };
      if (expandedMap) {
        const { designation, section = null, qualifier = null } = draftName;
        Object.assign(name, { designation, section, qualifier });
      }
      const flight = group(id, type, name, home, demo ? demoCount : count);
      if (firstLaunchAt !== undefined) flight.firstLaunchAt = firstLaunchAt;
      if (openingSearch && computerSide !== flight.side) {
        const { side, fraction, range } = openingSearch;
        flight.order = { kind: "search", pos: sectorPoint(side, fraction, range) };
      }
      if (openingPatrol) flight.opening = openingPatrolStart(openingPatrol);
      flights[id] = flight;
    }
    const state = {
      time: 0, phase: "setup", rng, randomState: Math.floor(Math.random() * 4294967296), human, computerSide, demo, bases, flights,
      intel: { us: {}, jp: {} }, midwayIntel: { installations: 100, assessedAt: null, runway: null, runwayObservedAt: null }, events: { us: [], jp: [] }, engagements: [], replayLosses: [], audit: [], reports: [], aircraftNumbers, nextAI: 0, serial: 1, nextWave: { us: 1, jp: 1 },
      airContactNumbers: { us: new Map(), jp: new Map() }, results: null
    };
    return rng ? state : attachRandom(state);
  }

  function deploy(s, b, pos) {
    if (s.phase !== "setup" || b?.side !== s.human || b.island || !inZone(b.side, pos)) return false;
    b.pos = copy(pos);
    return true;
  }
  // END SERVER SIMULATION

  function patrolStart(g) {
    const { bearing, heading } = g.opening;
    const type = TYPES[g.type];
    const leg = flightBudget(flightPlan({ type: g.type }, null, 0), patrol.elapsed);
    const pos = fromBearing(MIDWAY, bearing, expandedMap ? PATROL_RADIUS : leg.miles);
    const edge = (value, limit, direction) => Math.abs(direction) < 1e-9 ? Infinity :
      ((direction > 0 ? limit : 0) - value) / direction;
    const reachX = edge(pos.x, MAP.width, Math.cos(heading));
    const reachY = edge(pos.y, MAP.height, Math.sin(heading));
    const aim = withinMap(fromBearing(pos, heading, Math.min(95 * placementScale, reachX, reachY)));
    return { pos, heading, aim, fuel: type.fuel - leg.fuelCost };
  }

  function setOpeningPatrol(s, g, field, p) {
    if (s.phase !== "setup" || g?.side !== s.human || !g.opening || !inMap(p) ||
        !["bearing", "heading"].includes(field)) return false;
    const origin = field === "bearing" ? MIDWAY : patrolStart(g).pos;
    if (distance(origin, p) < .1) return false;
    g.opening[field] = bearingTo(origin, p);
    return true;
  }

  // BEGIN SERVER SIMULATION
  function log(s, side, key, ...args) {
    const list = s.events[side];
    const report = { time: s.time, key, args };
    if (INTERNAL_REPLAY) s.reports.push({ ...report, side });
    list.unshift(report);
    if (list.length > 50) list.pop();
    return report;
  }

  function restoreDeployment(s) {
    if (s.phase !== "setup") return false;
    const placements = [];
    for (const entry of deployment.surface) {
      const ship = s.bases[entry.id];
      if (!ship || ship.side !== s.human || ship.island || entry.fixed) continue;
      const pos = surfaceStart(entry, s.demo);
      if (!inZone(ship.side, pos)) return false;
      placements.push({ ship, pos });
    }
    for (const { ship, pos } of placements) ship.pos = pos;
    for (const { id, openingPatrol } of deployment.groups) {
      const flight = s.flights[id];
      if (openingPatrol && flight?.side === s.human) flight.opening = openingPatrolStart(openingPatrol);
    }
    return true;
  }

  function positionComputerFleet(s) {
    if (!s.computerSide) return;
    if (expandedMap && !s.demo) {
      const plans = deployment.aiFormations[s.computerSide];
      const plan = plans[Math.floor(s.rng() * plans.length)];
      const reverse = s.rng() < .5;
      const near = .10 + s.rng() * .13;
      s.aiFormation = plan.id;
      const fleet = Object.values(s.bases).filter(b => b.side === s.computerSide && !b.island);
      for (const [i, ship] of fleet.entries()) {
        const lane = clamp(plan.lanes[i] + (near - .10) * .12, .04, .96);
        ship.stationLane = reverse ? 1 - lane : lane;
        const radius = ship.kind === "cruiser" ? 98 : 105 + s.rng() * 9;
        ship.pos = placementPoint(ship.side, ship.stationLane, radius);
      }
      return;
    }
    for (const { id, start } of deployment.surface) {
      const ship = s.bases[id];
      if (start && ship && ship.side === s.computerSide && !ship.island) ship.stationLane = start.fraction;
    }
  }

  function start(s) {
    if (s.phase !== "setup") return false;
    positionComputerFleet(s);
    for (const g of Object.values(s.flights).filter(g => g.opening)) {
      const { pos, heading, aim, fuel } = patrolStart(g);
      g.state = "air";
      g.order = { kind: "search", pos: aim };
      g.elements = [{ ...element(g, s.bases[g.base]), pos, heading, fuel }];
      scouting(s, g, g.order, g.elements, { alreadyDispersed: true });
      if (draftFlight) {
        for (const e of g.elements) requestLevel(e, g.flightLevel ?? 0, s.time);
      }
    }
    s.phase = "play";
    for (const side of ["us", "jp"]) log(s, side, "evStart");
    return true;
  }
  // END SERVER SIMULATION

  function facility(s, b) {
    return b.island ? runwayCount(b) > 0 : b.hp > 0 && b.deck > 0 && b.disabledUntil <= s.time;
  }

  const installationsPercent = b => 100 * b.installations / initialInstallations;

  function serviceFactor(base) {
    if (!draftMissions && !base.island) return 1;
    const percent = base.island ? installationsPercent(base) : base.deck;
    if (percent >= 50) return 2 - percent / 100;
    if (percent >= 20) return 1.5 + (50 - percent) / 60;
    return 2;
  }

  function serviceBlocked(s, base) {
    return base.island ? base.installations <= 0 : draftMissions && !facility(s, base);
  }

  function serviceTime(s, g) {
    const base = s.bases[g.base];
    return draftMissions && base.kind === "carrier"
      ? Math.max(s.time, base.disabledUntil) + g.serviceRemaining * serviceFactor(base)
      : Math.max(s.time, g.until);
  }

  function runwayCount(b) {
    return b.hp > 0 && b.installations > 0 ? b.runways.filter(condition => condition >= runwayThreshold).length : 0;
  }

  // BEGIN SERVER SIMULATION
  function repairRunways(s, base) {
    const elapsed = clamp(s.time - base.runwayRepairAt, 0, STEP);
    if (elapsed > 0) {
      base.runways = base.runways.map(condition => Math.min(100, condition + elapsed * runwayRepairRate));
    }
    updateRunways(s, base);
  }

  function updateRunways(s, b) {
    if (b.installations <= 0) b.runways.fill(0);
    b.deck = b.runways.reduce((sum, condition) => sum + condition, 0) / b.runways.length;
    const repairNeeded = runwayThreshold - Math.max(...b.runways);
    b.disabledUntil = repairNeeded > 0 ? Math.max(s.time, b.runwayRepairAt) + repairNeeded / runwayRepairRate : s.time;
  }
  // END SERVER SIMULATION

  function advanceBase(b, minutes) {
    let remaining = minutes * (b.routeSpeed ?? b.speed ?? 25) / 60;
    while (remaining > .0001 && b.route.length) {
      const next = b.route[0];
      const d = distance(b.pos, next);
      if (d > .001) b.heading = Math.atan2(next.y - b.pos.y, next.x - b.pos.x);
      b.pos = outward(b.pos, next, remaining);
      remaining -= d;
      if (remaining >= 0) b.route.shift();
    }
  }

  function predict(b, time) {
    if (b.routeTimes) {
      let from = b.pos;
      let start = 0;
      for (const [index, to] of b.route.entries()) {
        const end = b.routeTimes[index];
        if (time < end) return outward(from, to, distance(from, to) * (time - start) / (end - start));
        from = to;
        start = end;
      }
      return from;
    }
    const view = { pos: b.pos, route: b.route.slice(), speed: b.speed, routeSpeed: b.routeSpeed };
    advanceBase(view, time);
    return view.pos;
  }

  function rendezvous(b, pos, speed) {
    if (!b.route.length || b.island) return { b, eta: distance(b.pos, pos) * 60 / speed, target: b.pos };
    let lo = 0, hi = distance(b.pos, pos) * 60 / (speed - b.speed) + 0.01;
    for (let i = 0; i < 11; i++) {
      const mid = (lo + hi) / 2;
      if (distance(pos, predict(b, mid)) > mid * speed / 60) lo = mid;
      else hi = mid;
    }
    const target = predict(b, hi);
    return { b, eta: distance(pos, target) * 60 / speed, target };
  }

  function projectFlightBase(b, minutes) {
    if (!b.routeTimes?.length) {
      const projected = { ...b, route: b.route.slice() };
      advanceBase(projected, minutes);
      return projected;
    }
    let from = b.pos, elapsed = 0;
    for (const [index, to] of b.route.entries()) {
      const end = b.routeTimes[index];
      if (minutes < end) {
        return { ...b, pos: outward(from, to, distance(from, to) * (minutes - elapsed) / (end - elapsed)),
          route: b.route.slice(index), routeTimes: b.routeTimes.slice(index).map(time => time - minutes) };
      }
      from = to;
      elapsed = end;
    }
    return { ...b, pos: from, route: [], routeTimes: [] };
  }

  const predictFlightBase = (b, minutes) => projectFlightBase(b, minutes).pos;

  function flightRendezvous(s, g, e, b, speedLimit = Infinity) {
    if (!draftFlight) return rendezvous(b, e.pos, TYPES[g.type].speed);
    const plan = flightPlan(g, e, s.time, g.flightLevel ?? 0).map(stage => limitPerformance(stage, speedLimit));
    if (!b.route.length || b.island) {
      return { b, ...flightBudget(plan, distance(e.pos, b.pos), true), target: b.pos };
    }
    // A scheduled task force can wait before departure and change speed at its meeting point.
    let lo = 0, hi = Math.max(1, flightBudget(plan, distance(e.pos, b.pos), true).eta);
    while (distance(e.pos, predictFlightBase(b, hi)) > flightBudget(plan, hi).miles) hi *= 2;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) / 2;
      if (distance(e.pos, predictFlightBase(b, mid)) > flightBudget(plan, mid).miles) lo = mid;
      else hi = mid;
    }
    return { b, ...flightBudget(plan, hi), target: predictFlightBase(b, hi) };
  }

  function landingPlan(s, b, pos, speed, g, e) {
    if (!b || b.hp <= 0 || b.deck <= 0 && !b.island) return null;
    const flight = g ? flightRendezvous(s, g, e, b) : rendezvous(b, pos, speed);
    const wait = Math.max(0, b.disabledUntil - s.time);
    if (!wait) return flight;
    // The reopening estimate is reliable for fixed infrastructure.
    if (!b.island) return null;
    if (!draftFlight || !g || wait <= flight.eta) return { ...flight, eta: Math.max(flight.eta, wait) };
    return { ...flight, ...flightBudget(flightPlan(g, e, s.time, g.flightLevel ?? 0), wait) };
  }

  const carrierAircraft = (s, g) => TYPES[g.type].carrierOperations !== false &&
    (s.bases[g.origin].kind === "carrier" || (g.side === "us" && TYPES[g.type].shoreCarrierTransfer));

  function compatibleLandingBase(s, g, b) {
    return Boolean(b && b.side === g.side && (b.island ||
      flightOperations.floatplaneBase(TYPES[g.type], g.side, b) || (b.kind === "carrier" && carrierAircraft(s, g))));
  }

  const assignedHome = (g, e) => e?.kind === "transfer" && !e.returning
    ? e.target || g.transferDestination || g.home
    : e?.recoveryBase || g.home;

  function landingOptions(s, g, e, previewBase = null, forecast) {
    const speed = TYPES[g.type].speed;
    const getBase = b => previewBase?.id === b.id ? previewBase : b;
    const home = getBase(s.bases[assignedHome(g, e)]);
    const origin = compatibleLandingBase(s, g, home) && hasLandingSpace(s, home, e, forecast)
      ? landingPlan(s, home, e.pos, speed, g, e) : null;
    const alternatives = [];
    for (const b of Object.values(s.bases)) {
      if (b.id === home.id || !compatibleLandingBase(s, g, b) || !hasLandingSpace(s, b, e, forecast)) continue;
      const leg = landingPlan(s, getBase(b), e.pos, speed, g, e);
      if (leg) alternatives.push(leg);
    }
    alternatives.sort((a, b) => a.eta - b.eta);
    return { origin, alternatives };
  }

  function reachable(s, g, e, previewBase = null, forecast) {
    const { origin, alternatives } = landingOptions(s, g, e, previewBase, forecast);
    if (origin && facility(s, origin.b) && legFuel(origin) <= e.fuel + .03) return origin;
    return [origin, ...alternatives].filter(leg => leg && legFuel(leg) <= e.fuel + .03)
      .sort((a, b) => a.eta - b.eta)[0] || null;
  }

  function coursePlan(s, side, ids, route) {
    if (s.phase !== "play" || !ids.length) return null;
    const ships = [...new Set(ids)].map(id => s.bases[id]);
    if (ships.some(b => !b || b.island || b.hp <= 0 || b.side !== side)) return null;
    if (route.some(p => !inMap(p))) return null;
    const speed = Math.min(...ships.map(b => b.speed));
    if (ships.length === 1 || !route.length) {
      return ships.map(b => ({ ...b, routeTimes: undefined, routeSpeed: speed, route: route.map(copy) }));
    }

    const center = point(
      ships.reduce((sum, b) => sum + b.pos.x, 0) / ships.length,
      ships.reduce((sum, b) => sum + b.pos.y, 0) / ships.length
    );
    const firstLeg = route.find(p => distance(center, p) > .01);
    const heading = firstLeg ? Math.atan2(firstLeg.y - center.y, firstLeg.x - center.x) : 0;
    const across = point(-Math.sin(heading), Math.cos(heading));
    // Keep each ship on its side of the formation as it closes on the first waypoint.
    const lateral = b => (b.pos.x - center.x) * across.x + (b.pos.y - center.y) * across.y;
    const ranked = ships.slice().sort((a, b) => lateral(a) - lateral(b) || a.id.localeCompare(b.id));
    const gap = 5; // Nautical miles between assigned positions.
    const halfWidth = gap * (ships.length - 1) / 2;
    const marginX = Math.abs(across.x) * halfWidth;
    const marginY = Math.abs(across.y) * halfWidth;
    const centers = route.map(p => point(
      clamp(p.x, marginX, MAP.width - marginX),
      clamp(p.y, marginY, MAP.height - marginY)
    ));
    return ships.map(b => {
      const offset = ranked.indexOf(b) * gap - halfWidth;
      const waypoints = centers.map(p => point(
        clamp(p.x + across.x * offset, 0, MAP.width),
        clamp(p.y + across.y * offset, 0, MAP.height)
      ));
      return { ...b, routeTimes: undefined, routeSpeed: speed, route: waypoints };
    });
  }

  const validCourses = plans => Boolean(plans?.every(b => b.route.every(inMap)));

  function routeRisk(s, plans) {
    const preview = { ...s, bases: { ...s.bases } };
    for (const b of plans) preview.bases[b.id] = b;
    const affected = new Map();
    for (const g of Object.values(s.flights)) {
      if (g.side !== plans[0].side || g.state !== "air") continue;
      for (const e of g.elements) {
        if (e.status !== "air") continue;
        const now = reachable(s, g, e);
        const then = reachable(preview, g, e);
        if (now && (!then || now.b.id !== then.b.id)) {
          const key = JSON.stringify(g.name);
          if (!affected.has(key) || !then) affected.set(key, { name: g.name, destination: then?.b.name });
        }
      }
    }
    return [...affected.values()];
  }

  // BEGIN SERVER SIMULATION
  const taskForces = createTaskForces?.({ inMap, returnPoints: configuration.navalReturnPoints });

  function setCourse(s, b, route) {
    if (s.phase !== "play" || b.island || b.hp <= 0 || route.some(p => !inMap(p))) return false;
    taskForces?.detach(s, b.side, [b.id]);
    b.followTarget = null;
    b.route = route.map(copy);
    b.routeSpeed = null;
    if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "course", side: b.side, id: b.id, route });
    return true;
  }

  function setCourses(s, side, ids, route) {
    const plans = coursePlan(s, side, ids, route);
    if (!validCourses(plans)) return false;
    taskForces?.detach(s, side, plans.map(({ id }) => id));
    for (const b of plans) {
      s.bases[b.id].followTarget = null;
      s.bases[b.id].route = b.route;
      s.bases[b.id].routeSpeed = b.routeSpeed;
    }
    if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "course", side, routes: plans.map(b => ({ id: b.id, route: b.route.slice() })) });
    return true;
  }
  // END SERVER SIMULATION

  function contactFor(s, side, id) {
    const contact = s.intel[side][id];
    return contact && !contact.sunk && !contact.eliminated && currentContact(contact, s.time) ? contact : undefined;
  }

  function canShadow(s, cruiser, id) {
    const contact = cruiser && contactFor(s, cruiser.side, id);
    return Boolean(s.phase === "play" && cruiser?.hp > 0 && cruiser.side === "jp" &&
      cruiser.kind === "cruiser" && contact?.kind === "naval" && contact.live &&
      distance(cruiser.pos, contact.pos) <= shipVisualRange(cruiser));
  }

  // BEGIN SERVER SIMULATION
  function shadow(s, side, id, target) {
    const cruiser = s.bases[id];
    if (cruiser?.side !== side || !canShadow(s, cruiser, target)) return false;
    taskForces?.detach(s, side, [id]);
    cruiser.followTarget = target;
    cruiser.routeSpeed = null;
    cruiser.route = [];
    log(s, side, "evFollowOrdered", cruiser.name, navalReference(contactFor(s, side, target)));
    return true;
  }

  function updateShadow(s, cruiser) {
    if (!cruiser.followTarget) return;
    const target = s.bases[cruiser.followTarget];
    const range = shipVisualRange(cruiser);
    if (!target || target.hp <= 0 || distance(cruiser.pos, target.pos) > range) {
      cruiser.followTarget = null;
      log(s, cruiser.side, "shadowLost", cruiser.name);
      const heading = cruiser.heading;
      if (heading == null) return;
      const x = Math.cos(heading), y = Math.sin(heading);
      const toX = Math.abs(x) < 1e-9 ? Infinity : ((x > 0 ? MAP.width : 0) - cruiser.pos.x) / x;
      const toY = Math.abs(y) < 1e-9 ? Infinity : ((y > 0 ? MAP.height : 0) - cruiser.pos.y) / y;
      cruiser.route = [withinMap(fromBearing(cruiser.pos, heading, Math.min(toX, toY)))];
      return;
    }
    // Leave room for the target to move between visual reports.
    const bearing = bearingTo(target.pos, cruiser.pos);
    cruiser.route = [withinMap(fromBearing(target.pos, bearing, range - .5))];
  }
  // END SERVER SIMULATION

  function known(s, side) {
    return Object.values(s.intel[side]).filter(c => !c.sunk && !c.eliminated && currentContact(c, s.time));
  }

  function navalStrikeUnlocked(s, side) {
    if (expandedMap && s.human === side && s.contactHistory) return s.contactHistory.navalStrike;
    // Retained intel includes lost, expired and sunk contacts.
    return Object.values(s.intel[side]).some(contact =>
      contact.kind === "naval" && (side === "us" || contact.unitType === "carrier"));
  }

  function strikeNeedsContact(s, g) {
    const type = TYPES[g.type];
    if (!type.strike || type.scout || type.fighter || s.bases[g.base].kind !== "carrier") return false;
    if (expandedMap && s.human === g.side && s.contactHistory) return !s.contactHistory.any;
    return !Object.values(s.intel[g.side]).some(contact => contact.kind === "air" || contact.kind === "naval");
  }

  function strikePayload(g, target) {
    if (g.type === "kate") return target === "midway" ? "bombs" : "torpedo";
    return TYPES[g.type].role === "Torpedero" ? "torpedo" : "bombs";
  }

  const payloadFits = (g, target) => !draftMissions || g.type !== "kate" ||
    g.state !== "air" || g.payload === strikePayload(g, target);

  function canAttackMidway(s, g) {
    return g.side === "jp" && s.bases.midway.hp > 0 && Boolean(TYPES[g.type].land) && payloadFits(g, "midway");
  }

  function validOrder(s, g, o) {
    const type = TYPES[g.type];
    if (o.requiresStrike !== undefined && (!draftMissions || o.kind !== "route" || o.requiresStrike !== true)) return false;
    if (o.payload !== undefined && (!draftMissions || o.kind !== "route" || g.type !== "kate" ||
        g.state === "air" || !["bombs", "torpedo"].includes(o.payload))) return false;
    if (o.kind === "search") {
      const points = searchWaypoints(o);
      return type.scout && points.length > 0 && points.every(inMap);
    }
    if (o.kind === "route") return !strikeNeedsContact(s, g) && o.route.length > 0 && o.route.every(inMap);
    if (o.kind === "patrol") return Boolean(type.fighter && (!o.pos || inMap(o.pos)));
    if (o.kind === "attack") {
      if (o.route !== undefined && (!draftMissions || !Array.isArray(o.route) || !o.route.length ||
          o.route.length > 32 || ![...o.route].every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && inMap(p)))) return false;
      const c = contactFor(s, g.side, o.target);
      if (!type.strike || (g.state === "air" && (g.spent || !g.armed))) return false;
      if (o.target === "midway") return canAttackMidway(s, g);
      return c?.kind === "naval" && navalStrikeUnlocked(s, g.side) && payloadFits(g, o.target);
    }
    if (o.kind === "intercept") {
      const c = contactFor(s, g.side, o.target);
      return Boolean(type.fighter && c?.kind === "air");
    }
    if (o.kind === "follow") {
      const c = contactFor(s, g.side, o.target);
      return Boolean(type.scout && c?.kind === "naval" && c.live && g.state === "air");
    }
    if (o.kind === "escort") {
      const target = s.flights[o.target];
      if (!type.fighter) return false;
      if (coordination && o.coordination) return s.coordinated?.some(p =>
        p.id === o.coordination && p.wave === o.escortPackage && p.side === g.side && p.ids.includes(g.id));
      if (o.escortPackage != null) return escortWaveGroups(s, g.side, o.escortPackage).groups.length > 0;
      return Boolean(target?.side === g.side && target.id !== g.id &&
        !TYPES[target.type].fighter && ["air", "launching", "ready", "service"].includes(target.state));
    }
    if (o.kind === "transfer") {
      const base = s.bases[o.target];
      const suitable = isFloatplane(g.type) ? g.state === "air" && flightOperations.floatplaneBase(type, g.side, base) :
        base?.kind === "carrier" ? carrierAircraft(s, g) :
        base?.island && g.side === "us" && s.bases[g.base].kind === "carrier";
      return Boolean(suitable && base.side === g.side && base.id !== g.base && facility(s, base) &&
        (g.state === "air"
          ? g.elements.some(e => e.status === "air" && !e.engagement && legFuel(flightRendezvous(s, g, e, base)) <= e.fuel)
          : withReserve(flightRendezvous(s, g, { pos: s.bases[g.base].pos }, base)) <= type.fuel));
    }
    return o.kind === "return" && g.state === "air";
  }

  function offsetSearchPath(center, offset) {
    if (!offset) return center.map(copy);
    const shifted = [];
    for (let index = 1; index < center.length; index++) {
      const a = center[index - 1], b = center[index];
      const length = distance(a, b);
      const x = (a.y - b.y) * offset / length;
      const y = (b.x - a.x) * offset / length;
      // A bevel at each turn prevents a sharp bend widening the corridor.
      shifted.push(withinMap(point(a.x + x, a.y + y)), withinMap(point(b.x + x, b.y + y)));
    }
    return shifted;
  }

  function searchPlan(s, g, o, air, { alreadyDispersed = false } = {}) {
    if (g.state === "air" && !air.length) return null;
    const origin = air.length ? point(
      air.reduce((sum, e) => sum + e.pos.x, 0) / air.length,
      air.reduce((sum, e) => sum + e.pos.y, 0) / air.length
    ) : expandedMap ? predictFlightBase(s.bases[g.base], launchDelay(s, g)) : s.bases[g.base].pos;
    const center = [copy(origin)];
    for (const p of searchWaypoints(o)) {
      if (distance(center.at(-1), p) > .1) center.push(copy(p));
    }
    if (center.length < 2) return null;
    const count = air.length > 1 ? air.length : Math.ceil((air[0]?.count ?? g.count) / 2);
    const radius = Math.min(TYPES[g.type].sea, count > 1 ? 10 : SEARCH_HALF_WIDTH);
    const preferredSpacing = 2 * radius - 2;
    const halfSpread = Math.min(SEARCH_HALF_WIDTH - radius, (count - 1) * preferredSpacing / 2);
    const halfWidth = halfSpread + radius;
    const starts = [], headings = [];
    const tracks = Array.from({ length: count }, (_, index) => {
      const lane = count === 1 ? 0 : 2 * index / (count - 1) - 1;
      const offset = lane * halfSpread;
      const path = offsetSearchPath(center, offset);
      const route = offset ? path : path.slice(1);
      if (!expandedMap) return route;

      const unit = air.length === 1 ? air[0] : air[index];
      let start = unit?.pos ?? origin;
      if (air.length === 1 && count > 1) {
        // Only the offset tracks start with a synthetic point. The centre
        // already starts with a real order waypoint, even on a reversal.
        if (alreadyDispersed) {
          if (offset) start = route.shift();
        } else if (Number.isFinite(unit.heading) && Math.cos(bearingTo(start, route[0]) - unit.heading) < .15) {
          const fan = withinMap(fromBearing(start, unit.heading + lane * .32, 3));
          route.splice(0, offset ? 1 : 0, fan);
        }
      }
      starts.push(copy(start));
      headings.push(bearingTo(start, route[0]));
      return route;
    });
    return {
      center, halfWidth, radius, tracks,
      ...(expandedMap && { starts, headings }),
      left: offsetSearchPath(center, -halfWidth), right: offsetSearchPath(center, halfWidth)
    };
  }

  const searchPairSize = (count, index) => Math.min(2, count - 2 * index);

  function searchFlights(s, g, order) {
    if (!validOrder(s, g, order)) return [];
    // A committed search may have passed the fan or reached orbit. Never
    // rebuild its route from the moving centroid or replay a consumed leg.
    if (g.state === "air" && order === g.order) {
      return g.elements.filter(e => e.status === "air" && !e.engagement && !e.returning && e.kind === "search");
    }
    const air = g.elements.filter(e => canIssue(s, g, e, order));
    const plan = searchPlan(s, g, order, air);
    if (!plan) return [];
    return plan.tracks.map((route, i) => {
      const unit = air.length > 1 ? air[i] : air[0] ?? { count: g.count, fuel: TYPES[g.type].fuel };
      const count = air.length > 1 ? unit.count : searchPairSize(unit.count, i);
      return { ...unit, count, kind: "search", pos: plan.starts[i], heading: plan.headings[i], route };
    });
  }

  function torpedoDescent(g, e, time, track, cap) {
    const plan = (element, start, level) => flightPlan(g, element, start, level)
      .map(stage => limitPerformance(stage, cap));
    const descent = plan(e, time, 0);
    const descentTime = descent.slice(0, -1).reduce((sum, stage) => sum + stage.duration, 0);
    const gap = (plan, minutes) => {
      const target = point(track.pos.x + track.velocity.x * minutes, track.pos.y + track.velocity.y * minutes);
      return distance(e.pos, target) - STRIKE_RANGE - flightBudget(plan, minutes).miles;
    };
    const locked = e.torpedoTarget === track.id || gap(descent, descentTime) <= 0;
    return { descent, descentTime, gap, locked, plan };
  }

  function torpedoApproach(s, g, e, time, track) {
    const { descent, descentTime, gap, locked, plan } = torpedoDescent(g, e, time, track, strikeSpeedLimit(s, g));
    const cruise = plan(e, time, g.flightLevel ?? 0);
    const arrival = (plan, minimum) => {
      if (gap(plan, minimum) <= 0) return minimum;
      // Surface targets are slower than a torpedo aircraft in cruise.
      let low = minimum, high = LIMIT;
      if (gap(plan, high) > 0) return Infinity;
      for (let i = 0; i < 32; i++) {
        const mid = (low + high) / 2;
        if (gap(plan, mid) <= 0) high = mid;
        else low = mid;
      }
      return high;
    };
    if (locked) {
      const eta = arrival(descent, descentTime);
      return Number.isFinite(eta) ? flightBudget(descent, eta) : { eta };
    }
    const eta = arrival(cruise, 0);
    if (!Number.isFinite(eta)) return { eta };
    const budget = flightBudget(cruise, eta);
    // Descending under the same power setting keeps the same cruise speed.
    // Replace the final cruise segment to account for the low-level fuel rate.
    const start = Math.max(0, eta - budget.level);
    const before = flightBudget(cruise, start);
    const final = plan({ level: before.level }, time + start, 0);
    const minutes = Math.max(eta - start, before.level);
    const after = flightBudget(final, minutes);
    return { ...after, eta: start + minutes, fuelCost: before.fuelCost + after.fuelCost };
  }

  function strikeSpeedLimit(s, g) {
    if (distanceFuel) return Math.min(...formationPeers(s, g).map(({ group, unit }) =>
      currentPerformance(s, group, unit).speed));
    if (g.package == null) return Infinity;
    return Math.min(...waveGroups(s, g.side, g.package).filter(member => member !== g)
      .flatMap(member => member.elements.filter(onStrike).map(unit => currentPerformance(s, member, unit).speed)));
  }

  // An ordinary attack package only paces its strikers. A released
  // coordinated order also includes its escort until it leaves the wave.
  function formationPeers(s, g) {
    const peers = [];
    if (g.order?.coordinatedWave) {
      for (const group of Object.values(s.flights)) {
        if (group === g || group.side !== g.side || group.order?.coordinatedWave !== g.order.coordinatedWave) continue;
        const unit = group.elements.find(e => e.status === "air" && !e.returning);
        if (unit) peers.push({ group, unit });
      }
    }
    if (g.package != null && g.order?.kind === "attack") {
      for (const group of waveGroups(s, g.side, g.package)) {
        if (group !== g && !peers.some(p => p.group === group)) {
          peers.push({ group, unit: group.elements.find(onStrike) });
        }
      }
    }
    return peers;
  }

  function projectedTrack(track, minutes) {
    if (!minutes) return track;
    const { pos, velocity = point(0, 0) } = track;
    return { ...track, pos: withinMap(point(pos.x + minutes * velocity.x, pos.y + minutes * velocity.y)) };
  }

  const unavailableTrip = { eta: Infinity, fuelCost: Infinity };
  const changeDuration = plan => plan.slice(0, -1).reduce((sum, stage) => sum + stage.duration, 0);

  function contactTrip(plan, pos, track, radius) {
    let elapsed = 0, miles = 0;
    for (const { speed, duration } of plan) {
      const time = timeToContact(pos, projectedTrack(track, elapsed), speed, miles + radius);
      if (Number.isFinite(time) && time <= duration) return flightBudget(plan, elapsed + time);
      if (!Number.isFinite(duration)) break;
      elapsed += duration;
      miles += duration * speed / 60;
    }
    return unavailableTrip;
  }

  // Forecast from the seat's track only. Unreported altitude cannot be
  // recovered from the opponent's element by the public forecast.
  function interceptTrip(g, e, departure, track) {
    const transit = flightPlan(g, e, departure, g.flightLevel ?? 0);
    const reported = e.interceptLevel && e.interceptLevel.id === track.id ? e.interceptLevel.level : track.observedLevel;
    if (!validLevel(reported)) return contactTrip(transit, e.pos, track, INTERCEPT_RANGE);
    const visual = contactTrip(transit, e.pos, track, TYPES[g.type].air);
    if (!Number.isFinite(visual.eta)) return visual;
    const atSight = visual.eta > 0 ? { level: visual.level } : e;
    const match = flightPlan(g, atSight, departure + visual.eta, reported, true);
    const plan = planUntil(transit, visual.eta).concat(match);
    const trip = contactTrip(plan, e.pos, track, INTERCEPT_RANGE);
    if (!Number.isFinite(trip.eta)) return trip;
    return flightBudget(plan, Math.max(trip.eta, visual.eta + changeDuration(match)));
  }

  function interceptionFuel(s, g, e, track) {
    const trip = interceptTrip(g, e, s.time, track);
    const combatMinutes = Math.min(e.ammo ?? fighterAmmo, INTERCEPT);
    return trip.fuelCost + combatMinutes * flightPerformance(g, trip.level ?? flightLevel(e), false, true).rate;
  }

  function strikeTrip(g, e, departure, transit, peers, track, torpedo) {
    const locked = torpedo && e.torpedoTarget === track.id;
    const plan = formationPlan(locked ? flightPlan(g, e, departure, 0) : transit, peers);
    const approach = contactTrip(plan, e.pos, track, STRIKE_RANGE);
    if (!torpedo || !Number.isFinite(approach.eta)) return approach;
    // The descent can interrupt an unfinished climb. Find the first stage
    // that leaves enough time to drop one level per minute.
    let start = 0, level = flightLevel(e);
    if (!locked) {
      for (const stage of plan) {
        const candidate = Math.max(start, approach.eta - stage.level);
        level = stage.level;
        if (candidate < start + stage.duration) {
          start = candidate;
          break;
        }
        start += stage.duration;
      }
    }
    const descent = flightPlan(g, start ? { level } : e, departure + start, 0);
    const final = formationPlan(descent, peers.map(peer => planAfter(peer, start)));
    const run = planUntil(plan, start).concat(final);
    const crossing = contactTrip(run, e.pos, track, STRIKE_RANGE);
    if (!Number.isFinite(crossing.eta)) return crossing;
    return flightBudget(run, Math.max(crossing.eta, start + changeDuration(descent)));
  }

  function canPlanStrike(s, g, track) {
    if (track?.live) return true;
  // BEGIN SERVER SIMULATION
    // Both computer seats can plan from the last report. Release still
    // requires a live fix, and a holding wave can only redirect to one.
    if (splitRaids && g.side === s.computerSide && recentNavalReport(s, track)) return true;
  // END SERVER SIMULATION
    return false;
  }

  function trackedTrip(s, g, e, order, plan, delay, routeEnd, routeMiles, torpedo, formation) {
    let track = order.target === "midway" ? { id: "midway", pos: s.bases.midway.pos, live: true }
      : contactFor(s, g.side, order.target);
    let trip;
    if (order.kind === "intercept") {
      if (!track?.live) return unavailableTrip;
      trip = interceptTrip(g, e, s.time + delay, projectedTrack(track, delay));
    } else if (order.kind === "escort") {
      const formation = escortFormation(s, g, { ...order, pos: e.pos });
      if (!formation.pos) return null;
      track = { pos: formation.pos, velocity: formation.anchor.unit.motion };
      trip = contactTrip(plan, e.pos, projectedTrack(track, delay), ESCORT_RADIUS);
    } else {
      if (!canPlanStrike(s, g, track)) return null;
      const peers = formation ?? formationPeers(s, g).map(({ group, unit }) => {
        const launchIn = unit ? 0 : launchDelay(s, group, group.order);
        return planAfter(flightPlan(group, unit, s.time + launchIn), Math.max(0, delay - launchIn));
      });
      const route = flightBudget(formationPlan(plan, peers), routeMiles, true);
      const entry = route.eta ? { pos: routeEnd, level: route.level } : e;
      const start = delay + route.eta;
      const final = strikeTrip(g, entry, s.time + start, planAfter(plan, route.eta),
        peers.map(peer => planAfter(peer, route.eta)), projectedTrack(track, start), torpedo);
      if (!Number.isFinite(final.eta)) return unavailableTrip;
      const eta = route.eta + final.eta;
      // Peer speed changes split the budget but do not reset this aircraft's climb.
      trip = { ...final, eta, fuelCost: route.fuelCost + final.fuelCost,
        stageRemaining: torpedo ? Infinity : flightBudget(plan, eta).stageRemaining };
    }
    if (!Number.isFinite(trip.eta)) return unavailableTrip;
    return { ...trip, destination: projectedTrack(track, delay + trip.eta).pos };
  }

  // One private inventory per estimate. Credit the actual departure once,
  // then count each returning element against its predicted landing deck.
  // No forecast reserves a place. Touchdown always checks live occupancy.
  function deckForecast(s, g) {
    if (!aircraftCapacity) return null;
    const loads = new Map();
    const base = s.bases[g.base];
    if (g.state !== "air" && base.kind === "carrier") loads.set(base.id, aboard(s, base) - g.count);
    return loads;
  }

  function forecastLanding(s, loads, e, leg) {
    const b = leg?.b;
    if (loads && b?.kind === "carrier") loads.set(b.id, (loads.get(b.id) ?? aboard(s, b)) + e.count);
    return leg;
  }

  function forecastRecovery(s, g, home, arrival, eta, remaining, loads) {
    const plan = b => landingPlan({ time: s.time + eta }, projectFlightBase(b, eta), arrival.pos,
      TYPES[g.type].speed, g, arrival);
    if (!loads) return plan(home);
    const available = b => compatibleLandingBase(s, g, b) && hasLandingSpace(s, b, arrival, loads);
    const origin = available(home) && plan(home);
    if (origin && withReserve(origin) <= remaining) return forecastLanding(s, loads, arrival, origin);
    const others = Object.values(s.bases).filter(b => b !== home && available(b))
      .map(plan).filter(Boolean).sort((a, b) => a.eta - b.eta);
    const best = others.find(leg => withReserve(leg) <= remaining) || origin || others[0];
    return forecastLanding(s, loads, arrival, best);
  }

  function landingEstimate(s, g, order) {
    const transfer = order.kind === "transfer";
    if (!transfer && g.state !== "air") return null;
    const delay = g.state === "air" ? 0 : launchDelay(s, g);
    if (!Number.isFinite(delay)) return null;
    const elements = g.state === "air" ? g.elements.filter(e => e.status === "air" && !e.engagement)
      : [{ pos: predictFlightBase(s.bases[g.base], delay), fuel: TYPES[g.type].fuel, count: g.count }];
    if (!elements.length) return null;
    const loads = deckForecast(s, g);
    const legs = elements.map(e => {
      if (!transfer) return forecastLanding(s, loads, e, reachable(s, g, { ...e, returning: true }, null, loads));
      const base = s.bases[order.target];
      if (!compatibleLandingBase(s, g, base)) return null;
      // A transfer can still be ordered to a crowded deck. Do not promise
      // a direct landing there when it would require a diversion.
      if (!hasLandingSpace(s, base, e, loads)) return null;
      return forecastLanding(s, loads, e,
        landingPlan({ time: s.time + delay }, projectFlightBase(base, delay), e.pos, TYPES[g.type].speed, g, e));
    });
    const eta = delay + Math.max(...legs.map(leg => leg?.eta ?? Infinity));
    return { eta, returnEta: 0, fuelCost: Math.max(...legs.map(leg => leg?.fuelCost ?? Infinity)),
      returnMargin: Math.min(...legs.map((leg, i) => leg ? elements[i].fuel - withReserve(leg) : -Infinity)) };
  }

  function flightEstimate(s, g, order) {
    if (!draftFlight || !g?.count || !order || order.coordination || order.kind === "follow") return null;
    if (order.kind === "return" || order.kind === "transfer") {
      return distanceFuel ? landingEstimate(s, g, order) : null;
    }
    const target = order.target === "midway" ? s.bases.midway.pos : contactFor(s, g.side, order.target)?.pos;
    const escorted = order.kind === "escort" && (s.flights[order.target] ??
      waveGroups(s, g.side, order.escortPackage)[0]);
    const escortPosition = escorted ? getPosition(escorted) ?? s.bases[escorted.base].pos : null;
    const patrol = order.kind === "patrol" ? s.bases[g.home].pos : null;
    const approach = order.kind === "attack" && order.route;
    if (approach && !target) return null;
    const waypoints = order.route ?? [order.pos ?? target ?? escortPosition ?? patrol].filter(Boolean);
    if (!waypoints.length) return null;
    const search = distanceFuel && order.kind === "search";
    const units = search ? searchFlights(s, g, order) :
      g.elements.filter(e => e.status === "air" && !e.engagement && !e.returning);
    if (!units.length && (search || g.state === "air")) return null;
    const departed = search ? g.state === "air" : units.length > 0;
    const delay = departed ? 0 : launchDelay(s, g, order);
    if (!Number.isFinite(delay)) return null;
    const flights = units.length ? units : [{ pos: predictFlightBase(s.bases[g.base], delay), fuel: TYPES[g.type].fuel }];
    const wave = order === g.order && order.kind === "route" && s.airWaves?.get(waveKey(g.side, g.package));
    const waveTiming = wave && estimateWave(s, wave, g);
    const loads = deckForecast(s, g);
    const estimates = flights.map(e => {
      const home = s.bases[assignedHome(g, e)];
      let pos = e.pos, miles = 0;
      // An empty approach in flight means the final leg has already started.
      const following = order === g.order && e.kind === order.kind && Array.isArray(e.route);
      const remaining = search || (following && (approach || e.route.length)) ? e.route : waypoints;
      const level = g.flightLevel ?? 0;
      let plan = flightPlan(g, e, s.time + delay, level);
      if (search && remaining.length && level > flightLevel(e) && Number.isFinite(e.heading)) {
        // A climbing pair holds its heading, even past the fan. In flight
        // the next tick completes due level changes before moving.
        if (departed && e.levelChangeAt != null) plan = planAfter(plan, STEP);
        for (const stage of plan.slice(0, -1)) miles += stage.duration * stage.speed / 60;
        pos = withinMap(fromBearing(pos, e.heading, miles));
      }
      for (const point of remaining) {
        miles += distance(pos, point);
        pos = point;
      }
      const departure = s.time + delay;
      const torpedo = draftMissions && order.kind === "attack" &&
        (g.type === "kate" && g.state === "air" ? g.payload : strikePayload(g, order.target)) === "torpedo";
      const track = torpedo && contactFor(s, g.side, order.target);
      let outbound;
      if (distanceFuel && ["intercept", "escort", "attack"].includes(order.kind)) {
        outbound = trackedTrip(s, g, e, order, plan, delay, pos, approach ? miles : 0, torpedo);
        if (!outbound) return null;
        pos = outbound.destination;
      } else if (distanceFuel && waveTiming) {
        outbound = waveTiming.budget;
      } else if (track?.live) {
        // Fly the plotted legs at the ordered level before starting the moving-target descent.
        const cap = strikeSpeedLimit(s, g);
        const transit = approach && miles
          ? flightBudget(plan.map(stage => limitPerformance(stage, cap)), miles, true)
          : { eta: 0, fuelCost: 0 };
        const start = departure + transit.eta;
        const entry = transit.eta ? { pos, level: transit.level, levelTarget: level,
          levelChangeAt: Number.isFinite(transit.stageRemaining) ? start + transit.stageRemaining : null } : e;
        const elapsed = delay + transit.eta;
        outbound = torpedoApproach(s, g, entry, start, {
          ...track, pos: withinMap(point(track.pos.x + elapsed * track.velocity.x, track.pos.y + elapsed * track.velocity.y))
        });
        outbound.eta += transit.eta;
        outbound.fuelCost += transit.fuelCost;
      } else {
        if (approach) {
          miles += distance(pos, target);
          pos = target;
        }
        const cap = approach ? strikeSpeedLimit(s, g) : Infinity;
        const stages = Number.isFinite(cap) ? plan.map(stage => limitPerformance(stage, cap)) : plan;
        if (distanceFuel && order.kind === "patrol") miles = Math.max(0, miles - 2.5);
        outbound = waveTiming ? flightBudget(plan, Math.max(0, waveTiming.eta - delay)) : flightBudget(stages, miles, true);
      }
      if (!Number.isFinite(outbound.eta)) return { eta: Infinity, fuelCost: Infinity, returnEta: Infinity, returnMargin: -Infinity };
      if (!distanceFuel && track?.live) pos = withinMap(point(track.pos.x + (delay + outbound.eta) * track.velocity.x,
        track.pos.y + (delay + outbound.eta) * track.velocity.y));
      const eta = delay + outbound.eta;
      if (waveTiming?.destination) pos = waveTiming.destination;
      const arrival = s.time + eta;
      const recovery = forecastRecovery(s, g, home, {
        pos, count: e.count ?? g.count, level: outbound.level, levelTarget: track?.live ? 0 : level,
        levelChangeAt: Number.isFinite(outbound.stageRemaining) ? arrival + outbound.stageRemaining : null
      }, eta, e.fuel - outbound.fuelCost, loads);
      return { eta, rendezvousEta: waveTiming?.rendezvousEta, fuelCost: outbound.fuelCost,
        returnEta: recovery?.eta ?? Infinity,
        returnMargin: recovery ? e.fuel - outbound.fuelCost - withReserve(recovery) : -Infinity };
    });
    if (estimates.some(estimate => !estimate)) return null;
    const estimate = estimates.reduce((worst, estimate) => ({
      eta: Math.max(worst.eta, estimate.eta), rendezvousEta: waveTiming?.rendezvousEta,
      fuelCost: Math.max(worst.fuelCost, estimate.fuelCost),
      returnEta: Math.max(worst.returnEta, estimate.returnEta),
      returnMargin: Math.min(worst.returnMargin, estimate.returnMargin)
    }));
    return wave?.appointment ? { ...estimate, confirmedRendezvousAt: wave.appointment.at } : estimate;
  }

  function searchPreview(s, g, o) {
    if (!g.count || !validOrder(s, g, o)) return null;
    if (expandedMap && g.state === "air" && o === g.order && g.searchPattern) return g.searchPattern;
    return searchPlan(s, g, o, g.elements.filter(e => canIssue(s, g, e, o)));
  }

  // Advisory only. The input is the seat projection, with public contact
  // handles and no simulation. Never rehearse an order on a live flight.
  function previewBoard(s, draft) {
    if (!draft || s.phase === "end") return null;
    const side = s.human;
    const pointInMap = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && inMap(p);
    const route = points => Array.isArray(points) && points.length <= 32 && points.every(pointInMap);
    if (draft.kind === "coordinate") return coordinatedForecast(s, side, draft);
    if (draft.kind === "course") {
      if (!Array.isArray(draft.ids) || !route(draft.route)) return null;
      const plans = coursePlan(s, side, draft.ids, draft.route);
      if (!validCourses(plans)) return null;
      return { courses: plans.map(({ id, route }) => ({ id, route })), risk: routeRisk(s, plans) };
    }
    const g = s.flights[draft.id];
    if (!g || g.side !== side) return null;
    if (draft.kind === "patrolSetup") {
      if (!g.opening || !pointInMap(draft.pos)) return null;
      const scout = { ...g, opening: { ...g.opening } };
      return setOpeningPatrol(s, scout, draft.field, draft.pos) ? patrolStart(scout) : null;
    }
    if (draft.kind !== "order") return null;
    const o = draft.order ?? g.order;
    if (!o || (o.route !== undefined && !route(o.route)) ||
        (o.kind === "route" && !o.route?.length) || !validOrder(s, g, o)) return null;
    if (o.kind === "search") return searchPreview(s, g, o);
    // The server alone knows the committed formation's timing.
    if (o === g.order && g.routeEstimate) return g.routeEstimate;
    return flightEstimate(s, g, o);
  }

  // BEGIN SERVER SIMULATION
  function scouting(s, g, o, air, options) {
    const plan = searchPlan(s, g, o, air, options);
    if (!plan) return false;
    g.searchPattern = plan;
    if (air.length === 1 && plan.tracks.length > 1) {
      const current = air[0];
      g.elements = g.elements.filter(e => e !== current);
      plan.tracks.forEach((route, index) => {
        const count = searchPairSize(current.count, index);
        const remainingRoute = route.slice();
        // Historical patterns still include the dispersed starting point.
        const start = expandedMap ? plan.starts[index] :
          options?.alreadyDispersed && remainingRoute.length > 1 ? remainingRoute.shift() : current.pos;
        g.elements.push({ ...current, id: current.id + "-" + index, pos: copy(start),
          ...(expandedMap && { heading: plan.headings[index] }),
          count, route: remainingRoute, kind: "search", target: null, returning: false, landing: null,
          orbitSince: null });
      });
    } else {
      air.forEach((e, index) => {
        e.route = plan.tracks[index].slice();
        if (expandedMap) e.heading = plan.headings[index];
        e.orbitSince = null;
        e.kind = "search";
        e.target = null;
        e.returning = false;
        e.landing = null;
      });
    }
    return true;
  }
  // END SERVER SIMULATION

  function navalDetectionRadius(g, e, pattern = activeSearchPattern(g, e)) {
    return (pattern?.radius ?? TYPES[g.type].sea) + (draftFlight && TYPES[g.type].scout ? 2 * flightLevel(e) : 0);
  }

  function activeSearchPattern(g, e) {
    return e.kind === "search" && !e.returning && e.orbitSince == null ? g.searchPattern : null;
  }

  function searchCanSee({ e, g }, pos, identification = false) {
    const pattern = activeSearchPattern(g, e);
    const radius = identification ? pattern?.radius ?? TYPES[g.type].sea : navalDetectionRadius(g, e, pattern);
    if (distance(e.pos, pos) > radius) return false;
    if (!pattern) return true;
    const { center } = pattern;
    const halfWidth = Math.min(SEARCH_HALF_WIDTH, pattern.halfWidth + radius - pattern.radius);
    return center.slice(1).some((end, index) => {
      const start = center[index];
      const dx = end.x - start.x, dy = end.y - start.y;
      const along = clamp(((pos.x - start.x) * dx + (pos.y - start.y) * dy) / (dx * dx + dy * dy), 0, 1);
      return distance(pos, point(start.x + dx * along, start.y + dy * along)) <= halfWidth;
    });
  }

  const inCombat = g => g?.elements.some(e => e.status === "air" && e.engagement) ?? false;

  function canIssue(s, g, e, o) {
    if (e.status !== "air" || e.engagement || e.fuel <= 0) return false;
    if ((o.kind === "intercept" || o.kind === "escort") && !hasAmmo(e)) return false;
    if (o.kind === "transfer") {
      return legFuel(flightRendezvous(s, g, e, s.bases[o.target])) <= e.fuel;
    }
    if (!e.returning || o.kind === "return") return true;
    const recovery = reachable(s, g, e);
    return recovery ? e.fuel > withReserve(recovery) : orphanedScout(s, g, e);
  }

  function followCandidates(s, g, o) {
    if (inCombat(g) || !validOrder(s, g, o)) return [];
    const c = contactFor(s, g.side, o.target);
    return g.elements.filter(e => canIssue(s, g, e, o) && distance(e.pos, c.pos) <= navalDetectionRadius(g, e, null) + .25);
  }

  const canFollow = (s, g, id) => followCandidates(s, g, { kind: "follow", target: id }).length > 0;

  // BEGIN SERVER SIMULATION
  function apply(s, g, o) {
    if (g.side !== s.computerSide && inCombat(g)) return false;
    const units = g.elements.filter(e => canIssue(s, g, e, o) && !(sharedAA && o.kind === "attack" && e.spent));
    if (!units.length) return false;
    if (o.kind === "follow") {
      const c = contactFor(s, g.side, o.target);
      const inSight = followCandidates(s, g, o);
      if (!inSight.length) return false;
      inSight.sort((a, b) => distance(a.pos, c.pos) - distance(b.pos, c.pos));
      const e = inSight[0];
      e.kind = "follow"; e.target = o.target; e.last = copy(c.pos); e.route = []; e.returning = false; e.landing = null;
      e.orbitSince = null;
      return true;
    }
    if (o.kind === "search") return scouting(s, g, o, units);
    for (const e of units) {
      if (o.kind !== "transfer") assignRecoveryBase(s, g, e);
      if (g.side !== s.computerSide && e.kind === "intercept" && e.automaticIntercept && e.target) {
        (e.cancelledPatrolContacts ??= new Set()).add(e.target);
      }
      const wasAutomatic = e.automaticIntercept;
      e.automaticIntercept = false;
      const contact = o.kind === "intercept" && contactFor(s, g.side, o.target);
      if (TYPES[contact?.unitType]?.scout) {
        const { kind, route, posOrder, target, escortPackage, last, searchSince, returning, patrolReturn, orbitSince, orbitBearing, routeEnd } = e;
        e.beforeScout ??= { order: g.order, package: g.package, automaticIntercept: wasAutomatic,
          mission: { kind, route, posOrder, target, escortPackage, last, searchSince, returning, patrolReturn, orbitSince, orbitBearing, routeEnd } };
      } else delete e.beforeScout;
      e.orbitSince = e.scoutPursuitSince = null;
      const resumePatrol = o.kind === "intercept" && (e.kind === "patrol" || e.patrolReturn);
      e.kind = o.kind;
      e.route = o.route?.map(copy) || [];
      e.routeEnd = o.kind === "route" ? copy(e.route.at(-1)) : null;
      if (!resumePatrol) e.posOrder = o.pos && copy(o.pos);
      e.target = o.target || null;
      e.escortPackage = o.escortPackage ?? null;
      e.last = o.target && contactFor(s, g.side, o.target) ? copy(contactFor(s, g.side, o.target).pos) : null;
      e.searchSince = null;
      e.returning = o.kind === "return";
      e.landing = null;
      e.patrolReturn = resumePatrol;
      if (o.kind === "intercept") e.fought?.delete(o.target);
      if (distanceFuel) {
        if (o.kind !== "intercept" || e.interceptLevel?.id !== e.target) e.interceptLevel = null;
        const level = e.interceptLevel?.level ?? g.flightLevel ?? 0;
        requestLevel(e, torpedoRunLow(s, g, e, s.time) ? 0 : level, s.time);
      }
    }
    return true;
  }

  function order(s, side, ids, o) {
    if (s.phase === "setup" && side === s.human && o.kind === "search") {
      const scouts = [...new Set(ids)].map(id => s.flights[id]).filter(g =>
        g?.side === side && openingScoutIds.has(g.id) && validOrder(s, g, o));
      for (const scout of scouts) scout.order = o;
      return scouts.map(scout => scout.id);
    }
    if (s.phase !== "play") return [];
    if (ids.some(id => reserved(s, id)) || reserved(s, o.target)) return [];
    const target = o.kind === "escort" ? s.flights[o.target] : null;
    if (target?.side === side && target.package != null && target.order?.kind === "attack") {
      o = { kind: "escort", escortPackage: target.package };
    }
    const { payload, ...plainOrder } = o;
    const choosesLoad = g => g.type === "kate" && g.state !== "air";
    const orderFor = g => payload !== undefined && !choosesLoad(g) ? plainOrder : o;
    const selected = [...new Set(ids)].map(id => s.flights[id]).filter(g =>
      g?.side === side && g.count > 0 && validOrder(s, g, orderFor(g)) &&
      (o.kind === "follow" ? canFollow(s, g, o.target) :
        g.state !== "air" || g.elements.some(e => canIssue(s, g, e, o))));
    const assigned = [];
    if (payload !== undefined && !selected.some(choosesLoad)) return [];
    if (o.requiresStrike) {
      const members = selected.filter(g => waitingToLaunch(g) ||
        (g.elements.length === 1 && g.elements[0].status === "air"));
      if (members.length < 2 || !members.some(navigationAttacker)) return [];
    }
    const interceptContact = o.kind === "intercept" && contactFor(s, side, o.target);
    for (const g of selected) {
      if (g.state === "air" && !apply(s, g, orderFor(g))) continue;
      if (draftMissions) delete g.launchPriority;
      const visualScramble = side !== s.computerSide && g.state !== "air" &&
        s.bases[g.base].kind === "carrier" && interceptContact?.live && interceptContact.source === "visual";
      if (aircraftCapacity && choosesLoad(g) && payload && payload !== (g.order?.payload ?? g.payload ??
          strikePayload(g, g.order?.target))) {
        // A load change consumes deck service. Reissuing the same queued
        // selection must not add another twenty minutes.
        const remaining = g.state === "service" ? g.serviceRemaining : 0;
        g.state = "service";
        g.serviceRemaining = Math.min(45, remaining + 20);
        g.until = serviceTime(s, g);
      }
      g.transferDestination = o.kind === "transfer" ? o.target : null;
      if (o.kind === "transfer") {
        for (const e of g.elements) {
          e.deniedLanding = null;
          e.noBaseReported = false;
        }
      }
      g.order = visualScramble ? { ...o, visualScramble: true } : orderFor(g);
      g.package = null;
      if (o.kind === "follow") {
        log(s, side, "evFollowOrdered", g.name, navalReference(contactFor(s, side, o.target)));
      }
      assigned.push(g.id);
    }
    if (o.kind === "route" && assigned.length > 1) {
      const members = assigned.map(id => s.flights[id]).filter(g =>
        waitingToLaunch(g) || (g.elements.length === 1 && g.elements[0].status === "air"));
      if (members.length > 1) {
        const wave = s.nextWave[side]++;
        for (const g of members) g.package = wave;
        const formation = {
          wave, ids: members.map(g => g.id), route: o.route.map(copy), withdrawing: false,
          ...(draftMissions ? { firstMeeting: copy(o.route[0]) } : {})
        };
        if (draftMissions) {
          const plan = distanceFuel ? waveSchedule(s, members, formation.firstMeeting)
            : compileAirWave(members.map(g => waveApproach(s, g)), formation.route);
          formation.appointment = {
            orderedAt: s.time,
            at: s.time + plan.rendezvousAt,
            departures: Object.fromEntries(plan.approaches.map(({ id, departAt }) => [id, s.time + departAt])),
            requiresStrike: o.requiresStrike === true
          };
        }
        (s.airWaves ??= new Map()).set(waveKey(side, wave), formation);
      }
    }
    if (o.kind === "attack" && assigned.length) {
      const fighters = [...new Set(ids)].map(id => s.flights[id]).filter(g =>
        g?.side === side && g.count > 0 && TYPES[g.type].fighter &&
        (g.state !== "air" || g.elements.some(e => canIssue(s, g, e, { kind: "escort" }))));
      if (assigned.length > 1 || fighters.length) {
        const wave = s.nextWave[side]++;
        for (const id of assigned) s.flights[id].package = wave;
        const escort = { kind: "escort", escortPackage: wave };
        for (const g of fighters) {
          if (g.state === "air" && !apply(s, g, escort)) continue;
          g.order = escort;
          g.package = null;
          assigned.push(g.id);
        }
      }
    }
    if (draftFlight) {
      for (const id of assigned) {
        const g = s.flights[id];
        const estimate = flightEstimate(s, g, g.order);
        if (estimate?.returnMargin < 0) log(s, side, "evReturnFuelWarning", g.name);
      }
    }
    if (INTERNAL_REPLAY && assigned.length) {
      s.audit.push({ time: s.time, kind: "order", side, units: assigned.map(id => ({ id, order: s.flights[id].order })) });
    }
    return assigned;
  }

  function retargetWave(s, side, id, target) {
    const member = s.flights[id];
    if (s.phase !== "play" || member?.side !== side || !isWaveMember(member)) return [];
    // The audit, command receipt and AI reports share the simulation's flight order.
    const groups = combatOrder(waveGroups(s, side, member.package));
    const order = { kind: "attack", target };
    if (groups.some(g => ((draftMissions ? side !== s.computerSide : side === s.human) && inCombat(g)) || !validOrder(s, g, order))) return [];
    const sighting = contactFor(s, side, target);
    for (const g of groups) {
      g.order = order;
      for (const e of g.elements.filter(pendingStrike)) {
        if (sharedAA && e.spent) continue;
        e.kind = "attack";
        e.route = [];
        e.orbitSince = null;
        e.posOrder = null;
        e.target = target;
        e.last = sighting ? copy(sighting.pos) : null;
        e.searchSince = null;
      }
    }
    if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "retarget", side, target, units: groups.map(g => g.id) });
    return groups.map(g => g.id);
  }
  // END SERVER SIMULATION

  function waveReturnGroups(s, side, wave, withRoute = false) {
    if (wave == null || (coordination && s.coordinated?.some(p => p.side === side && p.wave === wave))) return [];
    // A v.07 recall leaves a strike already on its way home eligible for
    // wave escort. A plotted withdrawal can still give it a new route.
    const includeReturning = draftMissions && (configuration.rulesVersion !== 5 || withRoute);
    return Object.values(s.flights).filter(g => g.side === side &&
      (g.package === wave || g.order?.escortPackage === wave) &&
      (g.state === "air" ? g.elements.some(e => e.status === "air" &&
        (!e.returning || (includeReturning && returningFromStrike(e)))) :
        waitingToLaunch(g)));
  }

  // BEGIN SERVER SIMULATION
  function returnWave(s, side, wave, route = []) {
    if (s.phase !== "play") return [];
    if (!Array.isArray(route) || route.length > 32 || ![...route].every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && inMap(p))) return [];
    const groups = waveReturnGroups(s, side, wave, route.length > 0);
    if (groups.some(inCombat)) return [];
    const key = waveKey(side, wave);
    let formation = s.airWaves?.get(key);
    if (draftMissions && !formation && route.length && groups.length &&
        groups.every(g => g.state !== "air" || g.elements.length === 1)) {
      formation = { wave, ids: [], route: [] };
      (s.airWaves ??= new Map()).set(key, formation);
    }
    if (formation?.withdrawing || (!formation && route.length)) return [];
    if (formation && groups.length) {
      const { plan } = formation;
      if (plan && s.time - formation.startedAt >= plan.rendezvousAt) {
        formation.meeting ??= plan.shared.origin;
      }
      delete formation.plan;
      delete formation.startedAt;
      delete formation.appointment;
      formation.withdrawing = true;
      formation.route = route.length || !formation.firstMeeting ? route.map(copy) : [copy(formation.firstMeeting)];
      const accepted = groups.filter(g => {
        if (g.state !== "air") return cancelOrder(g);
        if (!apply(s, g, { kind: "return" })) return false;
        g.order = { kind: "return", formation: true };
        g.package = wave;
        g.elements[0].route = formation.route.map(copy);
        return true;
      });
      const airborne = accepted.filter(g => g.state === "air");
      formation.ids = airborne.map(g => g.id);
      if (!airborne.length) s.airWaves.delete(waveKey(side, wave));
      else if (!draftMissions && route.length && airborne.length > 1) {
        const first = airborne[0].elements[0].pos;
        if (airborne.every(g => distance(first, g.elements[0].pos) === 0)) formation.route.unshift(copy(first));
      }
      return accepted.map(g => g.id);
    }
    return groups.filter(g => {
      if (g.state !== "air") return cancelOrder(g);
      if (!apply(s, g, { kind: "return" })) return false;
      // Keep the original wave number visible until the group lands.
      g.order = { kind: "return" };
      g.package = wave;
      return true;
    }).map(g => g.id);
  }

  // END SERVER SIMULATION

  const waveKey = (side, wave) => side + ":" + wave;

  // BEGIN SERVER SIMULATION
  function airWaveRoutes(s, side) {
    const routes = [];
    for (const [key, wave] of s.airWaves ?? []) {
      if (key !== waveKey(side, wave.wave)) continue;
      const groups = wave.ids.map(id => s.flights[id]).filter(g =>
        g?.side === side && g.package === wave.wave && (waitingToLaunch(g) && !wave.withdrawing ||
          g.elements.some(e => e.status === "air" && !e.engagement &&
            e.kind === (wave.withdrawing ? "return" : "route") && e.returning === wave.withdrawing)));
      if (!groups.length) continue;
      const { cruiseIds } = wave.appointment ?? {};
      if (cruiseIds) {
        const cruising = groups.filter(g => cruiseIds.includes(g.id)).map(g => g.id);
        const approaching = groups.filter(g => !cruiseIds.includes(g.id)).map(g => g.id);
        if (cruising.length) routes.push({ number: wave.wave, memberIds: cruising, withdrawing: false, route: wave.route });
        if (approaching.length) {
          routes.push({ number: wave.wave, memberIds: approaching, withdrawing: false, route: [wave.firstMeeting] });
        }
        continue;
      }
      let route = wave.plan
        ? flightOperations.remainingWaveRoute(wave.plan, s.time - wave.startedAt)
        : wave.route;
      // Older withdrawal orders prepend the wave's current position as a
      // formation anchor just before the first tick.
      if (!draftMissions && wave.withdrawing && !wave.plan && route.length && groups.length > 1 &&
          groups.every(g => distance(g.elements[0].pos, route[0]) === 0)) {
        route = route.slice(1);
      }
      routes.push({ number: wave.wave, memberIds: groups.map(g => g.id), withdrawing: wave.withdrawing, route });
    }
    return routes;
  }
  // END SERVER SIMULATION

  function preparationMinutes(s, g, order) {
  // BEGIN SERVER SIMULATION
    if (splitRaids && s.computerSide === "jp" && g.side === "jp" &&
        order?.kind === "attack" && order.target !== "midway" && g.navalReadyAt != null) {
      return Math.max(1, g.navalReadyAt - s.time);
    }
  // END SERVER SIMULATION
    return LAUNCH;
  }

  function launchDelay(s, g, order) {
    const base = s.bases[g.base];
    const openAt = draftMissions ? Math.max(s.time, base.disabledUntil) : s.time;
    if (g.state === "launching") return Math.max(openAt, g.until) - s.time;
    const ready = g.state === "service" ? Math.max(openAt, serviceTime(s, g)) : openAt;
    return flightOperations.launchReadyAt(g, ready, preparationMinutes(s, g, order)) - s.time;
  }

  function repairDeck(b) {
    b.deck = Math.min(100, b.deck + STEP * .06);
  }

  function remainingService(s, base, remaining, elapsed) {
    if (serviceBlocked(s, base)) return remaining;
    const operational = base.island ? elapsed : Math.min(elapsed, s.time - base.disabledUntil);
    const updated = remaining - operational / serviceFactor(base);
    return aircraftCapacity && updated < 1e-9 ? 0 : Math.max(0, updated);
  }

  // A coordinated strike has one private schedule. Ordinary navigation
  // appointments and attack packages retain their own lifecycle.
  const coordination = aircraftCapacity;
  const COORDINATED_WAIT = 5;
  const reserved = (s, id) => coordination && s.coordinated?.some(p => p.ids.includes(id));
  const onClock = (s, t) => Number.isFinite(t) && t >= s.time && t < timeLimit(s) && Number.isInteger(t / STEP);
  const atStep = t => Math.ceil((t - 1e-8) / STEP) * STEP;

  const byId = (a, b) => a.id === b.id ? 0 : a.id < b.id ? -1 : 1;
  const byGroupId = (a, b) => byId(a.g, b.g);

  function coordinatedDeparture(s, g) {
    const b = s.bases[g.base];
    if (b.hp <= 0 || (b.island ? b.installations <= 0 : b.deck <= 0)) return Infinity;
    let ready = Math.max(s.time + STEP, atStep(b.disabledUntil));
    if (g.state === "service") {
      if (b.island) {
        ready = Math.max(ready, atStep(s.time + g.serviceRemaining * serviceFactor(b)));
      } else {
        // Repairs change the service rate during a long preparation.
        const deck = { ...b };
        let remaining = g.serviceRemaining;
        for (; remaining > 0 && ready < timeLimit(s); ready += STEP) {
          repairDeck(deck);
          remaining = remainingService({ time: ready }, deck, remaining, STEP);
          if (!remaining) break;
        }
      }
    }
    return atStep(flightOperations.launchReadyAt(g, ready, LAUNCH));
  }

  function coordinatedTrip(s, g, point, launchAt) {
    const start = predictFlightBase(s.bases[g.base], launchAt - s.time);
    const stages = flightPlan(g, null, launchAt);
    const trip = flightBudget(stages, distance(start, point), true);
    return { arrival: launchAt + trip.eta, stages };
  }

  // Keep the entire wave on a single projected deck inventory. Each actual
  // departure frees its aircraft once. A return cannot claim a place used
  // by a different member. The live deck is always checked again at landing.
  function coordinatedMargins(s, plan, flights, departure) {
    const loads = new Map(), margins = new Map();
    const delay = departure - s.time;
    const projected = flights.map(({ g, e, stages, since }) => {
      const base = s.bases[g.base];
      if (g.state !== "air" && base.kind === "carrier") {
        loads.set(base.id, (loads.get(base.id) ?? aboard(s, base)) - g.count);
      }
      const elapsed = Math.max(0, departure - since);
      const used = flightBudget(stages, elapsed);
      const fuel = e.fuel - used.fuelCost;
      return { g, e: { ...e, fuel, level: used.level }, stages: planAfter(stages, elapsed) };
    }).sort(byGroupId);
    for (const flight of projected) {
      const { g, e, stages } = flight;
      const peers = projected.filter(other => other !== flight).map(other => other.stages);
      let end = e.pos, miles = 0;
      for (const waypoint of plan.route) {
        miles += distance(end, waypoint);
        end = waypoint;
      }
      const torpedo = strikePayload(g, plan.target) === "torpedo";
      const attack = trackedTrip(s, g, e, { kind: "attack", target: plan.target }, stages, delay,
        end, miles, torpedo, peers);
      const eta = delay + (attack?.eta ?? Infinity);
      if (s.time + eta >= timeLimit(s)) continue;
      const remaining = e.fuel - attack.fuelCost;
      const recovery = forecastRecovery(s, g, s.bases[assignedHome(g, e)], {
        pos: attack.destination, count: g.count, level: attack.level, levelTarget: torpedo ? 0 : g.flightLevel ?? 0,
        levelChangeAt: Number.isFinite(attack.stageRemaining) ? s.time + eta + attack.stageRemaining : null
      }, eta, remaining, loads);
      if (recovery) margins.set(g.id, remaining - withReserve(recovery));
    }
    return margins;
  }

  function coordinatedForecast(s, side, plan) {
    const point = p => Number.isFinite(p?.x) && Number.isFinite(p?.y) && inMap(p);
    if (!coordination || s.phase !== "play" || side === s.computerSide ||
        !Array.isArray(plan?.ids) || plan.ids.length < 2 || plan.ids.length > 100 ||
        new Set(plan.ids).size !== plan.ids.length || !point(plan.point) ||
        !Array.isArray(plan.route) || plan.route.length > 31 || ![...plan.route].every(point) ||
        typeof plan.target !== "string" ||
        (plan.target !== "midway" && !contactFor(s, side, plan.target)?.live) ||
        (plan.meetAt !== undefined && !onClock(s, plan.meetAt)) ||
        (plan.deadline !== undefined && !onClock(s, plan.deadline))) return null;
    const launches = plan.launches ?? {};
    if (typeof launches !== "object" || Array.isArray(launches) ||
        Object.keys(launches).some(id => !plan.ids.includes(id) || !onClock(s, launches[id]))) return null;
    const groups = plan.ids.map(id => typeof id === "string" && Object.hasOwn(s.flights, id) && s.flights[id]);
    const strike = { kind: "attack", target: plan.target };
    if (groups.some(g => !g || g.side !== side || g.count <= 0 || g.order || reserved(s, g.id) ||
        !["ready", "service"].includes(g.state) || !(TYPES[g.type].fighter || validOrder(s, g, strike))) ||
        !groups.some(g => TYPES[g.type].strike) || new Set(groups.map(g => g.base)).size < 2) return null;

    return coordinatedSlots(s, side, plan, groups, launches);
  }

  function latestDeparture(s, g, point, earliest, meetAt) {
    // A carrier can move during preparation, including task force legs.
    let lo = earliest, hi = meetAt;
    while (lo < hi) {
      const mid = atStep((lo + hi) / 2);
      if (coordinatedTrip(s, g, point, mid).arrival <= meetAt) lo = mid;
      else hi = mid - STEP;
    }
    return lo;
  }

  function coordinatedSlots(s, side, plan, groups, launches) {
    // On damaged runways keep the reference's interval between individual
    // appointments, including earlier commitments and pending ordinary slots.
    const island = s.bases.midway;
    const limited = side === "us" && runwayCount(island) < island.runways.length;
    const booked = limited ? Object.values(s.flights)
      .filter(g => g.base === "midway" && g.order && waitingToLaunch(g))
      .map(g => g.state === "launching" ? g.until : Math.max(g.order.launchAt ?? 0, coordinatedDeparture(s, g))) : [];
    const occupied = (slots, t) => slots.some(slot => Math.abs(slot - t) < runwayLaunchInterval);
    const rows = groups.map(g => {
      const runway = limited && g.base === "midway";
      const ready = Math.max(coordinatedDeparture(s, g), runway ? island.nextLaunchBatch : 0);
      return { g, runway, ready, travel: Number.isFinite(ready)
        ? coordinatedTrip(s, g, plan.point, ready).arrival - ready : Infinity };
    });
    // The slowest approach needs the earliest runway. Break ties by ID,
    // independent of selection order. Preserve the request order in the reply.
    const ordered = rows.slice().sort((a, b) => b.travel - a.travel || byGroupId(a, b));
    const firstSlots = booked.slice();
    let first = 0;
    for (const row of ordered) {
      let at = row.ready;
      if (row.runway) {
        while (at < timeLimit(s) && occupied(firstSlots, at)) at += STEP;
        firstSlots.push(at);
      }
      row.earliest = at;
      first = Math.max(first, at < timeLimit(s) ? Math.ceil(coordinatedTrip(s, row.g, plan.point, at).arrival) : Infinity);
    }
    const meetAt = plan.meetAt ?? first;
    const deadline = plan.deadline ?? meetAt + COORDINATED_WAIT;
    const validTime = onClock(s, meetAt) && onClock(s, deadline) && first <= meetAt && meetAt <= deadline;
    const slots = booked.slice();
    for (const row of ordered) {
      const { g, runway, ready } = row;
      if (!Object.hasOwn(launches, g.id)) continue;
      const at = row.launchAt = launches[g.id];
      if (at < ready || at > meetAt) row.reason = "coordPreparation";
      else if (runway && occupied(slots, at)) row.reason = "coordQueue";
      else if (runway) slots.push(at);
    }
    const flights = [];
    for (const row of ordered.slice().reverse()) {
      const { g, runway, earliest } = row;
      if (!Number.isFinite(first)) {
        if (earliest >= timeLimit(s)) row.reason = "coordPreparation";
        continue;
      }
      if (row.launchAt == null) {
        let at = latestDeparture(s, g, plan.point, earliest, meetAt);
        if (runway) {
          while (at >= row.ready && occupied(slots, at)) at -= STEP;
          if (at < row.ready) row.reason = "coordQueue";
          else slots.push(at);
        }
        row.launchAt = Math.max(at, row.ready);
      }
      const trip = coordinatedTrip(s, g, plan.point, row.launchAt);
      row.arrival = trip.arrival;
      if (!row.reason && row.arrival > meetAt + STEP) row.reason = "coordLate";
      flights.push({ g, stages: trip.stages, since: row.launchAt, e: { pos: plan.point, fuel: TYPES[g.type].fuel } });
    }
    const margins = validTime ? coordinatedMargins(s, plan, flights, deadline) : new Map();
    const result = rows.map(({ g, launchAt, arrival, reason }) => {
      const margin = margins.get(g.id) ?? -Infinity;
      return { id: g.id, launchAt, arrival, margin, reason: reason ?? (validTime && !(margin > 0) ? "coordFuel" : null) };
    });
    return { first, meetAt, deadline, rows: result, valid: validTime && result.every(row => !row.reason) };
  }

  function atMeeting(g, plan) {
    return g.elements.find(e => e.kind === "rendezvous" && e.status === "air" &&
      !e.returning && !e.engagement && distance(e.pos, plan.point) <= 1.5);
  }

  function coordinatedMembers(s, plan) {
    const groups = plan.ids.map(id => s.flights[id]).filter(g =>
      g?.side === plan.side && g.order?.coordination === plan.id && g.count > 0);
    return { groups, present: groups.filter(g => atMeeting(g, plan)) };
  }

  function compileAirWave(members, waypoints, allowSingleMember = false) {
    return formationRoute?.planFormationRoute({ members, waypoints, resolveLeg: () => [], allowSingleMember });
  }

  function navigationAttacker(g) {
    const type = TYPES[g.type];
    return type.strike && !type.fighter &&
      (g.state === "air" ? g.armed && !g.spent : !type.scout);
  }

  function waveApproach(s, g, departAt = s.time) {
    const e = g.elements[0];
    const launchIn = e ? 0 : launchDelay(s, g);
    return { id: g.id, readyIn: Math.max(launchIn, departAt - s.time),
      pos: e ? e.pos : predictFlightBase(s.bases[g.base], launchIn), speed: currentPerformance(s, g, e).speed };
  }

  function waveFlight(s, g, meeting, departure = s.time) {
    const e = g.elements[0];
    const delay = e ? 0 : launchDelay(s, g);
    const pos = e ? e.pos : predictFlightBase(s.bases[g.base], delay);
    const plan = flightPlan(g, e, s.time + delay, g.flightLevel ?? 0);
    const hold = Math.max(0, departure - s.time - delay);
    const miles = distance(pos, meeting);
    const eta = delay + hold + flightBudget(planAfter(plan, hold), miles, true).eta;
    return { g, pos, plan, delay, miles, eta };
  }

  // An airborne group can complete part of a climb while waiting to leave.
  // Work backwards from the meeting using its cumulative distance budget.
  function waveSchedule(s, members, meeting) {
    const flights = members.map(g => waveFlight(s, g, meeting));
    const rendezvousAt = Math.max(...flights.map(f => f.eta));
    const approaches = flights.map(({ g, plan, delay, miles }) => {
      const slack = Math.max(0, flightBudget(plan, rendezvousAt - delay).miles - miles);
      return { id: g.id, departAt: delay + flightBudget(plan, slack, true).eta };
    });
    return { rendezvousAt, approaches };
  }

  function distanceWaveEstimate(s, wave, g, members) {
    const { appointment, firstMeeting, route } = wave;
    const flights = members.map(member => waveFlight(s, member, firstMeeting, appointment.departures[member.id]));
    const subject = flights.find(f => f.g === g);
    if (!subject) return null;
    const { cruiseIds, requiresStrike, at } = appointment;
    const ready = flights.filter(f => !requiresStrike || navigationAttacker(f.g));
    const meeting = cruiseIds ? 0 : Math.max(at - s.time, Math.min(...ready.map(f => f.eta)));
    const cruise = flights.filter(f => cruiseIds ? cruiseIds.includes(f.g.id) : f.eta <= meeting + 1e-9);
    if (!cruise.includes(subject) || !Number.isFinite(meeting)) {
      return { rendezvousEta: subject.eta, destination: firstMeeting,
        budget: flightBudget(subject.plan, subject.eta - subject.delay) };
    }
    const shared = f => planAfter(f.plan, Math.max(0, meeting - f.delay));
    const plan = formationPlan(shared(subject), cruise.filter(f => f !== subject).map(shared));
    let destination = cruiseIds ? subject.pos : firstMeeting, miles = 0;
    for (const point of cruiseIds ? route : route.slice(1)) {
      miles += distance(destination, point);
      destination = point;
    }
    const approach = flightBudget(subject.plan, Math.max(0, meeting - subject.delay));
    const leg = flightBudget(plan, miles, true);
    const budget = flightBudget(subject.plan, approach.eta + leg.eta);
    budget.fuelCost = approach.fuelCost + leg.fuelCost;
    return { rendezvousEta: meeting, destination, budget };
  }

  function estimateAppointment(s, wave, g) {
    const { appointment, firstMeeting, route } = wave;
    const members = wave.ids.map(id => s.flights[id]).filter(member => member?.package === wave.wave && member.count);
    if (distanceFuel) return distanceWaveEstimate(s, wave, g, members);
    const flight = waveApproach(s, g, appointment.departures[g.id]);
    if (appointment.cruiseIds) {
      const cruise = members.filter(member => appointment.cruiseIds.includes(member.id));
      if (!cruise.includes(g)) {
        const eta = flight.readyIn + distance(flight.pos, firstMeeting) * 60 / flight.speed;
        return { rendezvousEta: eta, eta, destination: firstMeeting };
      }
      const plan = compileAirWave(cruise.map(member => waveApproach(s, member)), [flight.pos, ...route], true);
      return { rendezvousEta: 0, eta: plan.shared.duration, destination: route.at(-1) ?? flight.pos };
    }
    const plan = compileAirWave(members.map(member => waveApproach(s, member, appointment.departures[member.id])), route, true);
    const rendezvousEta = Math.max(plan.rendezvousAt, appointment.at - s.time);
    return { rendezvousEta, eta: rendezvousEta + plan.shared.duration, destination: route.at(-1) };
  }

  function estimateWave(s, wave, g) {
    if (wave.appointment) return estimateAppointment(s, wave, g);
    if (!wave.route.length) return null;
    const plan = wave.plan ?? compileAirWave(wave.ids.map(id => waveApproach(s, s.flights[id])), wave.route);
    if (!plan) return null;
    const elapsed = wave.plan ? s.time - wave.startedAt : 0;
    return { rendezvousEta: Math.max(0, plan.rendezvousAt - elapsed),
      eta: Math.max(0, plan.rendezvousAt + plan.shared.duration - elapsed) };
  }

  function currentPerformance(s, g, e) {
    const level = flightLevel(e);
    const climbing = e?.levelChangeAt != null && e.levelTarget > level;
    const c = draftFlight && e?.kind === "intercept" && !e.returning && contactFor(s, g.side, e.target);
    const observed = distanceFuel && e?.interceptLevel && e.interceptLevel.id === c?.id
      ? e.interceptLevel.level : c?.observedLevel;
    return flightPerformance(g, level, climbing && !e.engagement,
      Boolean(e?.engagement || (!climbing && c?.live && observed === level)));
  }

  function airPerformance(s, g, e) {
    const own = currentPerformance(s, g, e);
    if (e.engagement || e.returning) return own;
    let cap = onStrike(e) || g.order?.coordinatedWave ? strikeSpeedLimit(s, g) : Infinity;
    if (e.kind === "escort") {
      const { pos, anchor } = escortFormation(s, g, e);
      if (pos && distance(e.pos, pos) < 3) cap = Math.min(cap, airPerformance(s, anchor.group, anchor.unit).speed);
    }
    return limitPerformance(own, cap);
  }

  // BEGIN SERVER SIMULATION

  function releaseAirWave(g, carrier, hold) {
    const [e] = g.elements;
    g.package = null;
    if (hold) {
      beginOrbit(e);
      e.returning = false;
      g.order = { kind: "orbit", pos: copy(e.pos) };
    } else {
      if (carrier) e.recoveryBase = carrier.id;
      Object.assign(e, { kind: "return", route: [], returning: true });
      g.order = { kind: "return" };
    }
  }

  function waveCarrier(s, flights, speed) {
    const assigned = new Set(flights.map(g => s.bases[assignedHome(g, g.elements[0])]));
    const returning = aircraftCapacity ? flights.reduce((sum, g) => sum + g.elements[0].count, 0) : 0;
    return [...assigned].find(b => b?.kind === "carrier" && facility(s, b) &&
      (!aircraftCapacity || aboard(s, b) + returning <= carrierCapacity(b)) &&
      flights.every(g => {
        const [e] = g.elements;
        return compatibleLandingBase(s, g, b) && hasLandingSpace(s, b, e) &&
          legFuel(draftFlight ? flightRendezvous(s, g, e, b, speed) : rendezvous(b, e.pos, speed)) <= e.fuel;
      }));
  }

  function airWaveMember(s, wave, g) {
    if (g?.package !== wave.wave || !g.count) return false;
    if (!wave.withdrawing && waitingToLaunch(g) && g.order?.kind === "route") return true;
    const [e] = g.elements;
    const kind = wave.withdrawing ? "return" : "route";
    if (g.state !== "air" || g.elements.length !== 1 || e.status !== "air" ||
        e.engagement || g.order?.kind !== kind || e.kind !== kind || e.returning !== wave.withdrawing) {
      g.package = null;
      return false;
    }
    const recovery = (!wave.withdrawing || draftMissions) && reachable(s, g, e);
    if (recovery && e.fuel <= withReserve(recovery)) {
      releaseAirWave(g);
      return false;
    }
    return true;
  }

  function advanceNavigationWave(s, wave, active, positions, shared) {
    const { appointment, firstMeeting, route } = wave;
    const tickStart = s.time - STEP;
    let cruise = active.filter(g => appointment.cruiseIds?.includes(g.id));
    const arrivals = [];
    for (const g of active) {
      if (g.state !== "air" || cruise.includes(g)) continue;
      const [e] = g.elements;
      const { speed, rate } = currentPerformance(s, g, e);
      const miles = distance(e.pos, firstMeeting);
      const start = Math.max(tickStart, appointment.departures[g.id]);
      const at = miles === 0 ? tickStart : start + miles * 60 / speed;
      if (at <= s.time + 1e-9) arrivals.push({ g, at: Math.min(at, s.time), rate });
      positions.set(g.id, outward(e.pos, firstMeeting, speed * Math.max(0, s.time - start) / 60));
      e.route = appointment.cruiseIds ? [firstMeeting] : route.slice();
    }

    let cruiseFrom = cruise[0]?.elements[0].pos;
    let cruiseStart = tickStart;
    if (!appointment.cruiseIds) {
      const capable = arrivals.filter(({ g }) => !appointment.requiresStrike || navigationAttacker(g));
      const departure = Math.max(appointment.at, Math.min(...capable.map(({ at }) => at)));
      if (departure <= s.time) {
        cruise = arrivals.filter(({ at }) => at <= departure + 1e-9).map(({ g }) => g);
        appointment.cruiseIds = cruise.map(({ id }) => id);
        wave.meeting = cruiseFrom = firstMeeting;
        route.shift();
        cruiseStart = departure;
      }
    }

    for (const { g, rate } of arrivals) {
      if (cruise.includes(g)) continue;
      const [e] = g.elements;
      const atMeeting = { ...e, pos: firstMeeting };
      const recovery = reachable(s, g, atMeeting);
      // Check the next holding step at the rendezvous, including its return reserve.
      // A late flight learns that the wave has left only on reaching the point.
      if (appointment.cruiseIds || !recovery || e.fuel <= withReserve(recovery) + rate * STEP) {
        releaseAirWave(g);
        if (distance(e.pos, firstMeeting) === 0) positions.delete(g.id);
      }
    }

    if (cruise.length) {
      const speed = Math.min(...cruise.map(g => currentPerformance(s, g, g.elements[0]).speed));
      let miles = speed * (s.time - cruiseStart) / 60;
      while (route.length && distance(cruiseFrom, route[0]) <= miles) {
        miles -= distance(cruiseFrom, route[0]);
        cruiseFrom = route.shift();
      }
      const pos = route.length ? outward(cruiseFrom, route[0], miles) : cruiseFrom;
      for (const g of cruise) {
        g.elements[0].route = route.slice();
        positions.set(g.id, pos);
        shared?.set(g.id, { speed, minutes: s.time - cruiseStart });
      }
    }
    wave.ids = active.filter(g => g.package === wave.wave).map(({ id }) => id);
    if (appointment.cruiseIds) appointment.cruiseIds = cruise.map(({ id }) => id);
    for (const id of Object.keys(appointment.departures)) {
      if (!wave.ids.includes(id)) delete appointment.departures[id];
    }
  }

  function advanceAirWaves(s) {
    const shared = distanceFuel ? new Map() : null;
    const positions = new Map();
    const completed = [];
    for (const [key, wave] of s.airWaves ?? []) {
      const active = wave.ids.map(id => s.flights[id]).filter(g => airWaveMember(s, wave, g));
      if (!active.length) {
        s.airWaves.delete(key);
        continue;
      }
      if (wave.appointment) {
        advanceNavigationWave(s, wave, active, positions, shared);
        if (!wave.ids.length) s.airWaves.delete(key);
        continue;
      }

      const elapsed = wave.plan ? s.time - STEP - wave.startedAt : 0;
      if (!wave.withdrawing && wave.plan && elapsed >= wave.plan.rendezvousAt) wave.meeting ??= wave.plan.shared.origin;
      const speedOf = g => currentPerformance(s, g, g.elements[0]).speed;
      const changed = draftFlight && wave.plan?.approaches.some(({ id, speed }) =>
        active.some(g => g.id === id && speedOf(g) !== speed));
      if (wave.plan && (changed || active.length !== wave.ids.length)) {
        wave.route = flightOperations.remainingWaveRoute(wave.plan, elapsed);
        if (wave.route.length && active.length > 1 && elapsed >= wave.plan.rendezvousAt) {
          wave.route.unshift(copy(active[0].elements[0].pos));
        }
        delete wave.plan;
        delete wave.startedAt;
      }
      wave.ids = active.map(g => g.id);
      // Launch windows and moving decks supply the actual start positions.
      if (active.some(g => g.state !== "air")) {
        for (const g of active) {
          if (g.state === "air") positions.set(g.id, g.elements[0].pos);
        }
        continue;
      }

      if (!wave.plan && wave.route.length && active.length > 1) {
        wave.plan = compileAirWave(active.map(g => ({ id: g.id, pos: g.elements[0].pos, speed: speedOf(g) })), wave.route);
        wave.startedAt = s.time - STEP;
      }
      if (wave.plan) {
        const time = s.time - wave.startedAt;
        const end = wave.plan.rendezvousAt + wave.plan.shared.duration;
        if (time - STEP < end) {
          const remaining = flightOperations.remainingWaveRoute(wave.plan, time);
          for (const { id, pos } of formationRoute.formationPositions(wave.plan, time)) {
            s.flights[id].elements[0].route = remaining;
            positions.set(id, pos);
            if (time > wave.plan.rendezvousAt) {
              shared?.set(id, { speed: wave.plan.cruiseSpeed, minutes: time - wave.plan.rendezvousAt });
            }
          }
          if (wave.withdrawing && time >= end) completed.push({ key, active });
          continue;
        }
        if (!wave.withdrawing) wave.meeting ??= wave.plan.shared.origin;
        wave.route = [];
        delete wave.plan;
        delete wave.startedAt;
      }

      const first = active[0];
      const origin = first.elements[0].pos;
      // A lone survivor keeps following the order at its own speed.
      if (wave.route.length) {
        const next = wave.route[0];
        const pos = outward(origin, next, speedOf(first) * STEP / 60);
        positions.set(first.id, pos);
        if (distance(pos, next) === 0) {
          if (!wave.withdrawing) wave.meeting ??= copy(next);
          wave.route.shift();
          if (wave.withdrawing && !wave.route.length) completed.push({ key, active });
        }
        first.elements[0].route = wave.route.slice();
        continue;
      }
      if (!wave.withdrawing) {
        for (const g of active) positions.set(g.id, g.elements[0].pos);
        continue;
      }

      const speed = Math.min(...active.map(speedOf));
      const carrier = waveCarrier(s, active, speed);
      if (aircraftCapacity && !carrier) {
        // No common recovery deck. Each survivor can now seek an alternate.
        for (const g of active) releaseAirWave(g);
        s.airWaves.delete(key);
        continue;
      }
      const target = carrier?.pos ?? wave.meeting ?? origin;
      const amount = speed * STEP / 60;
      const arrived = active.every(g => distance(g.elements[0].pos, target) <= amount);
      for (const g of active) {
        g.elements[0].route = [copy(target)];
        positions.set(g.id, outward(g.elements[0].pos, target, amount));
        shared?.set(g.id, { speed, minutes: STEP });
      }
      if (arrived) completed.push({ key, active, carrier, hold: !carrier });
    }
    return { positions, completed, shared };
  }

  function element(g, b) {
    return { id: g.id + "-" + (++g.sorties), group: g.id, pos: copy(b.pos), count: g.count, fuel: TYPES[g.type].fuel,
      kind: "route", route: [], target: null, status: "air", engagement: null, returning: false, last: null,
      ...(draftFlight ? { level: 0, levelTarget: 0, levelChangeAt: null } : {}),
      ...(draftMissions && TYPES[g.type].fighter ? { ammo: fighterAmmo } : {}) };
  }

  function scheduleCoordinated(s, side, request) {
    const forecast = coordinatedForecast(s, side, request);
    const fallback = request?.fallback ?? (s.computerSide ? "cancel" : undefined);
    if (!forecast?.valid || !["cancel", "proceed"].includes(fallback)) return false;
    const wave = s.nextWave[side]++;
    const plan = { id: side + "-" + wave, wave, side, ids: request.ids.slice(), target: request.target,
      point: copy(request.point), route: request.route.map(copy), meetAt: forecast.meetAt, deadline: forecast.deadline,
      fallback, awaiting: false };
    (s.coordinated ??= []).push(plan);
    for (const { id, launchAt } of forecast.rows) {
      const g = s.flights[id];
      const escort = TYPES[g.type].fighter;
      g.package = escort ? null : wave;
      const mission = escort ? { kind: "escort", escortPackage: wave } : { kind: "attack", target: plan.target };
      g.order = { ...mission, coordination: plan.id, launchAt };
      g.transferDestination = null;
    }
    s.audit.push({ time: s.time, kind: "coordinate", side, plan: structuredClone(plan),
      launches: forecast.rows.map(r => r.launchAt) });
    return plan.ids.slice();
  }

  function coordinationOptions(s, plan, present) {
    const solo = Boolean(s.computerSide);
    const deciding = solo ? plan.awaiting : s.time >= plan.meetAt && s.time < plan.deadline;
    const extension = (solo ? s.time : plan.deadline) + COORDINATED_WAIT;
    const strike = { kind: "attack", target: plan.target, ...(plan.route.length && { route: plan.route }) };
    const contact = plan.target === "midway" ? null : contactFor(s, plan.side, plan.target);
    const live = plan.target === "midway" ? s.bases.midway.hp > 0 : contact?.live;
    const flights = present.map(g => {
      const e = atMeeting(g, plan);
      return { g, e, stages: flightPlan(g, e, s.time), since: s.time };
    });
    const later = deciding && live && extension < timeLimit(s) && coordinatedMargins(s, plan, flights, extension);
    const canWait = Boolean(later && present.every(g => later.get(g.id) > 0));
    // A remembered fix supports the existing attack/search order, but
    // cannot justify another hold. Never consult the hidden ship position.
    const fix = contact && !live ? { ...s, intel: { [plan.side]: {
      [plan.target]: { ...contact, live: true, velocity: point(0, 0) }
    } } } : s;
    const margins = coordinatedMargins(fix, plan, flights, s.time);
    const ready = flights.filter(({ g, e }) => margins.get(g.id) > 0 &&
      (TYPES[g.type].fighter ? hasAmmo(e) : validOrder(s, g, strike))).sort(byGroupId).map(({ g }) => g);
    const attackers = ready.filter(g => TYPES[g.type].strike);
    return { deciding, canWait, extension, strike, attackers, ready };
  }

  function coordinationStatus(s, plan) {
    const { present } = coordinatedMembers(s, plan);
    const ids = present.map(g => g.id);
    if (s.time < plan.meetAt || (s.computerSide && !plan.awaiting)) {
      return { present: ids, canWait: false, canProceed: false };
    }
    const { deciding, canWait, attackers } = coordinationOptions(s, plan, present);
    return { present: ids, canWait, canProceed: deciding && attackers.length > 0 };
  }

  function resolveCoordination(s, plan, decision, automatic = false) {
    if (s.phase !== "play" || !plan || !s.coordinated?.includes(plan) ||
        !["proceed", "wait", "cancel"].includes(decision)) return false;
    const { groups, present } = coordinatedMembers(s, plan);
    const options = decision !== "cancel" && coordinationOptions(s, plan, present);
    if (decision === "wait") {
      if (!options.canWait) return false;
      plan.deadline = options.extension;
      plan.awaiting = false;
      s.audit.push({ time: s.time, kind: "coordination", side: plan.side, id: plan.id, decision, deadline: plan.deadline });
      return true;
    }
    const launched = [];
    if (decision === "proceed") {
      if (!automatic && !options.deciding) return false;
      // Bind the bombers before validating the escorts. Neither the order
      // of selection nor a missing member can leave an escort flying alone.
      for (const g of options.attackers) {
        if (!apply(s, g, options.strike)) continue;
        g.order = { ...options.strike, coordinatedWave: plan.id };
        launched.push(g.id);
      }
      if (!launched.length) return false;
      const escort = { kind: "escort", escortPackage: plan.wave };
      for (const g of options.ready) {
        if (!TYPES[g.type].fighter || !validOrder(s, g, escort) || !apply(s, g, escort)) continue;
        g.order = { ...escort, coordinatedWave: plan.id };
        launched.push(g.id);
      }
    }
    for (const g of groups) {
      if (launched.includes(g.id)) continue;
      if (g.state !== "air") {
        cancelOrder(g);
        continue;
      }
      for (const e of g.elements) {
        if (e.status === "air") Object.assign(e, { kind: "return", returning: true, posOrder: null, escortPackage: null });
      }
      g.order = { kind: "return" };
      g.package = null;
    }
    for (const id of plan.ids) {
      const g = s.flights[id];
      if (g?.order?.coordination === plan.id) g.order = null;
      if (g?.package === plan.wave && !launched.includes(id)) g.package = null;
    }
    s.coordinated = s.coordinated.filter(item => item !== plan);
    s.audit.push({ time: s.time, kind: "coordination", side: plan.side, id: plan.id, decision, launched });
    log(s, plan.side, decision === "proceed" ? "evCoordProceed" : "evCoordCancel", plan.wave).position = copy(plan.point);
    return true;
  }

  function updateCoordinated(s, ending) {
    for (const plan of s.coordinated ?? []) {
      const { groups, present } = coordinatedMembers(s, plan);
      const lost = plan.target === "midway" ? s.bases.midway.hp <= 0 : !contactFor(s, plan.side, plan.target);
      if (ending || lost || !groups.some(g => TYPES[g.type].strike)) {
        resolveCoordination(s, plan, "cancel");
        continue;
      }
      // v.07 releases a complete assembly as soon as the last member
      // enters the radius. The appointment opens the incomplete PvP window.
      if (present.length === plan.ids.length && resolveCoordination(s, plan, "proceed", true)) continue;
      if (s.time < plan.deadline || plan.awaiting) continue;
      log(s, plan.side, "evCoordDeadline", plan.wave, plan.ids.length - present.length).position = copy(plan.point);
      if (s.computerSide) plan.awaiting = true;
      else if (!resolveCoordination(s, plan, plan.fallback, true)) resolveCoordination(s, plan, "cancel");
    }
  }

  function scheduleMidwayLaunches(s, groups) {
    const base = s.bases.midway;
    const open = runwayCount(base);
    const pending = groups.filter(g => g.base === base.id && g.state === "launching");
    for (const g of pending) g.until = g.launchReadyAt;
    if (!open || open === base.runways.length) {
      base.launchBatchSize = 0;
      base.nextLaunchBatch = 0;
      return;
    }
    const due = pending.filter(g => g.launchReadyAt <= s.time)
      .sort((a, b) => a.launchReadyAt - b.launchReadyAt);
    const preparing = pending.filter(g => g.launchReadyAt > s.time);
    const cohorts = new Map();
    for (const g of preparing) {
      const cohort = cohorts.get(g.launchReadyAt) ?? [];
      cohort.push(g);
      cohorts.set(g.launchReadyAt, cohort);
    }
    for (const [readyAt, cohort] of cohorts) {
      const capacity = Math.ceil(cohort.length * open / base.runways.length);
      cohort.forEach((g, index) => {
        g.until = readyAt + Math.floor(index / capacity) * runwayLaunchInterval;
      });
    }
    if (!due.length) {
      if (s.time >= base.nextLaunchBatch) base.launchBatchSize = 0;
      return;
    }
    base.launchBatchSize ||= due.length;
    const perBatch = Math.ceil(base.launchBatchSize * open / base.runways.length);
    const next = Math.max(s.time, base.nextLaunchBatch);
    due.forEach((g, index) => {
      g.until = next + Math.floor(index / perBatch) * runwayLaunchInterval;
    });
    if (next === s.time) base.nextLaunchBatch = next + runwayLaunchInterval;
    const nextFree = next + Math.ceil(due.length / perBatch) * runwayLaunchInterval;
    for (const g of preparing) g.until = Math.max(g.until, nextFree);
  }

  // Forecast the pending queue after new preparations enter it. Reuse the
  // live batch rule on detached records so overlapping cohorts and runway
  // repairs see the same slots without advancing the real departure clock.
  function forecastMidwayQueue(s, groups) {
    const base = s.bases.midway;
    if (!base.hp || !base.installations || runwayCount(base) === base.runways.length) return;
    let queue = groups.filter(g => g.base === base.id && g.state === "launching")
      .map(g => ({ flight: g, state: g.state, base: g.base, launchReadyAt: g.launchReadyAt }));
    if (!queue.length) return;
    const midway = { ...base };
    const preview = { time: s.time, bases: { midway } };
    const end = timeLimit(s);
    while (queue.length && preview.time < end) {
      preview.time += STEP;
      repairRunways(preview, midway);
      if (!runwayCount(midway)) continue;
      scheduleMidwayLaunches(preview, queue);
      queue = queue.filter(g => {
        if (g.until > preview.time) return true;
        g.flight.until = preview.time;
        return false;
      });
    }
    for (const { flight } of queue) flight.until = Math.max(end + STEP, flight.launchReadyAt);
  }

  function setLaunchPriority(s, side, id) {
    const g = Object.hasOwn(s.flights, id) && s.flights[id];
    if (!canPrioritizeLaunch(s, side, g)) return false;
    for (const unit of Object.values(s.flights)) {
      if (unit.base === g.base) delete unit.launchPriority;
    }
    g.launchPriority = true;
    return true;
  }

  function landingDecks(s, groups) {
    const decks = new Set();
    for (const g of groups) {
      if (g.state !== "air") continue;
      for (const e of g.elements) {
        if (e.status !== "air" || e.engagement || (!e.returning && e.kind !== "transfer")) continue;
        const id = e.landing ?? assignedHome(g, e);
        const deck = s.bases[id];
        if (deck?.kind === "carrier" && distance(e.pos, deck.pos) <= .65 && facility(s, deck) &&
            compatibleLandingBase(s, g, deck) && hasLandingSpace(s, deck, e)) decks.add(id);
      }
    }
    return decks;
  }

  function reportCancellation(s, g, key, ...args) {
    const report = log(s, g.side, key, g.name, ...args);
    if (draftMissions) Object.assign(report, { unit: g.id, position: copy(s.bases[g.base].pos) });
  }

  function launch(s, g, readyLandings) {
    const b = s.bases[g.base];
    if (g.navalReadyAt != null && !facility(s, b)) delete g.navalReadyAt;
    if (g.state === "service" && b.island) {
      if (b.installations <= 0) return;
      g.serviceRemaining = Math.max(0, g.serviceRemaining - STEP / serviceFactor(b));
      g.until = s.time + g.serviceRemaining * serviceFactor(b);
    }
    if (draftMissions && g.state === "service" && b.kind === "carrier") {
      g.serviceRemaining = remainingService(s, b, g.serviceRemaining, STEP);
      g.until = serviceTime(s, g);
      if (serviceBlocked(s, b) || g.serviceRemaining > 0) return;
    }
    if (g.state === "service" && g.until <= s.time) {
      g.state = "ready";
      g.spent = false;
      if (draftMissions) {
        delete g.payload;
        delete g.serviceAmmo;
      }
    }
    if (g.state === "ready" && g.order && facility(s, b)) {
      const o = g.order;
      if (!validOrder(s, g, o)) {
        cancelOrder(g);
        if (o.kind === "transfer") reportCancellation(s, g, "evCancelTransfer", s.bases[o.target].name);
        else reportCancellation(s, g, "evCancelContact");
        return;
      }
      // A manual carrier scramble can pursue a contact sighted visually when ordered.
      if (o.kind === "intercept" && !o.visualScramble && !launchCanReach(s, g, o.target, LAUNCH)) {
        g.order = null;
        reportCancellation(s, g, "evCancelIntercept");
        return;
      }
      g.state = "launching";
      const ready = flightOperations.launchReadyAt(g, s.time, preparationMinutes(s, g, o));
      if (g.navalReadyAt != null) delete g.navalReadyAt;
      g.launchReadyAt = g.until = coordination && o.coordination ? Math.max(ready, o.launchAt) : ready;
    }
    if (g.state !== "launching" || g.until > s.time) return;
    if (draftMissions && (b.priorityDepartureAt === s.time ||
        (!g.launchPriority && readyLandings.has(b.id)))) return;
    if (!facility(s, b)) {
      if (b.island) return;
      g.state = "ready";
      return;
    }
    if (!g.order || !validOrder(s, g, g.order)) {
      if (g.order?.kind === "intercept") reportCancellation(s, g, "evCancelContact");
      if (g.order?.kind === "transfer") reportCancellation(s, g, "evCancelTransfer", s.bases[g.order.target].name);
      cancelOrder(g);
      g.state = "ready";
      return;
    }
    if (g.order.kind === "intercept" && b.island && s.time > g.launchReadyAt &&
        !launchCanReach(s, g, g.order.target, 0)) {
      g.state = "ready";
      g.order = null;
      reportCancellation(s, g, "evCancelIntercept");
      return;
    }
    g.state = "air";
    g.armed = Boolean(TYPES[g.type].strike && (!TYPES[g.type].scout || g.order.kind === "attack"));
    if (draftMissions && g.type === "kate" && g.armed) {
      const { payload, ...mission } = g.order;
      g.payload = payload ?? strikePayload(g, mission.target);
      g.order = mission;
    }
    g.elements = [element(g, b)];
    const meeting = coordination && g.order.coordination && s.coordinated.find(p => p.id === g.order.coordination);
    if (!apply(s, g, meeting ? { kind: "rendezvous", pos: meeting.point } : g.order)) {
      g.state = "ready";
      g.elements = [];
      g.order = null;
      return;
    }
    if (draftMissions && g.launchPriority) {
      b.priorityDepartureAt = s.time;
      delete g.launchPriority;
    }
    log(s, g.side, "evLaunch", g.name, b.name);
    observeMidwayOperations(s, b);
  }

  function combatEnd(s) {
    const combatMinutes = new Map();
    for (const fight of s.engagements) {
      if (fight.finished) continue;
      if (draftMissions) {
        const elapsed = Math.max(0, Math.min(s.time, fight.until) - Math.max(s.time - STEP, fight.startedAt));
        let aborted = false;
        for (const e of [fight.a, fight.d, fight.escort].filter(Boolean)) {
          const g = s.flights[e.group];
          if (e.status !== "air") continue;
          if (TYPES[g.type].fighter) e.ammo = Math.max(0, e.ammo - elapsed);
          e.fuel = Math.max(0, e.fuel - elapsed * flightPerformance(g, flightLevel(e), false, true).rate);
          combatMinutes.set(e, elapsed);
          if (configuration.rulesVersion !== 5) {
            e.pos = withinMap(point(e.pos.x + fight.velocity.x * elapsed, e.pos.y + fight.velocity.y * elapsed));
          }
          const recovery = !distanceFuel && e.kind === "escort" && reachable(s, g, e);
          const atReserve = distanceFuel ? recoveryNeeded(s, g, e) === "evEscortFuel"
            : recovery && e.fuel <= withReserve(recovery);
          if (e.fuel <= 0 || atReserve) {
            if (e.kind === "escort" && !e.returning) log(s, g.side, "evEscortFuel", g.name);
            e.returning = true;
            aborted = true;
          }
        }
        if (aborted) fight.until = Math.min(fight.until, s.time);
      }
      if (fight.until > s.time) continue;
      fight.finished = true;
      const attacker = fight.a, defender = fight.d;
      const ag = s.flights[attacker.group], dg = s.flights[defender.group];
      const a = TYPES[ag.type], d = TYPES[dg.type];
      const aCount = attacker.count;
      const dCount = defender.count;
      const escort = fight.escort;
      const eg = escort && s.flights[escort.group];
      const ef = escort ? TYPES[eg.type].fighter : 0;
      const dStrength = d.fighter || d.defense;
      const cover = escort ? Math.min(.82, .20 + escort.count * ef / Math.max(1, aCount * a.fighter) * .5) : 0;
      const combatFactor = draftMissions ? (fight.until - fight.startedAt) / INTERCEPT : 1;
      const expectedLoss = aCount * a.fighter * (d.fighter ? .26 : .48) *
        (d.fighter ? 1 / dStrength : 1 - d.defense) * (1 - cover) * combatFactor;
      const scoutFactor = airCombat.scoutMatchups[ag.type]?.[dg.type] ?? airCombat.scoutInterceptionFactor;
      const scoutCap = draftMissions ? airCombat.scoutLossCaps?.[ag.type]?.[dg.type] ?? .5 : .5;
      const scoutLoss = Math.min(expectedLoss * scoutFactor, dCount * scoutCap);
      if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "airCombat", attacker: ag.id, defender: dg.id, escort: eg?.id });
      const killedD = Math.min(dCount, roll(s, d.scout ? scoutLoss : expectedLoss));
      const returnFire = fight.defenderArmed === false ? 0 : dCount * dStrength * (d.fighter ? .25 : .28);
      const killedA = Math.min(aCount, roll(s, (returnFire + (escort ? escort.count * ef * .23 : 0)) * combatFactor));
      const killedEscort = escort ? Math.min(escort.count, roll(s, Math.max(0, aCount * a.fighter * cover * .26 * combatFactor))) : 0;
      observeAirLoss(s, ag.side, defender, killedD);
      observeAirLoss(s, dg.side, attacker, killedA);
      if (escort) observeAirLoss(s, ag.side, escort, killedEscort);
      applyLoss(ag, attacker, killedA);
      applyLoss(dg, defender, killedD);
      if (escort) applyLoss(eg, escort, killedEscort);
      attacker.engagement = null;
      defender.engagement = null;
      if (escort) escort.engagement = null;
      if (draftMissions) {
        finishInterception(ag, attacker, defender);
        finishInterception(dg, defender, attacker);
      } else if (attacker.kind === "intercept" && !attacker.returning && !resumeScoutOrder(s, ag, attacker)) {
        attacker.kind = attacker.patrolReturn ? "patrol" : "route";
        attacker.target = null;
        attacker.last = null;
        attacker.patrolReturn = false;
        attacker.route = [];
      }
      const opposingAttacker = airReference(s.intel[dg.side][attacker.id]);
      const opposingDefender = airReference(s.intel[ag.side][defender.id]);
      log(s, ag.side, "evIntercept", ag.name, killedA, killedD + killedEscort, opposingDefender);
      if (escort) log(s, dg.side, "evInterceptedEscort", dg.name, killedD, killedEscort, killedA, opposingAttacker);
      else log(s, dg.side, "evIntercepted", dg.name, killedD, killedA, opposingAttacker);
      for (const [group, element, audience] of [[ag, attacker, dg.side], [dg, defender, ag.side], [eg, escort, ag.side]]) {
        if (group && !group.count) reportFlightLoss(s, group, audience, element);
      }
    }
    s.engagements = s.engagements.filter(f => !f.finished);
    return combatMinutes;
  }

  function finishInterception(g, e, opponent) {
    if (e.status !== "air" || e.kind !== "intercept" || e.returning) return;
    if (hasAmmo(e) && e.target !== opponent.id) return;
    if (hasAmmo(e) && opponent.status === "air") {
      if (configuration.rulesVersion === 5) {
        // The six-minute diversion ends at combat, even if the scout survives.
        delete e.beforeScout;
        e.scoutPursuitSince = null;
        e.automaticIntercept = false;
      }
      e.fought?.delete(opponent.id);
      return;
    }
    delete e.beforeScout;
    e.automaticIntercept = false;
    e.target = e.last = null;
    e.route = [];
    if (!hasAmmo(e)) {
      e.kind = "return";
      e.returning = true;
      g.order = { kind: "return" };
    } else if (configuration.rulesVersion !== 5 && e.patrolReturn) {
      e.kind = "patrol";
    } else {
      beginOrbit(e);
      g.order = { kind: "orbit" };
    }
    e.patrolReturn = false;
  }

  function roll(s, expected, wave) {
    const spread = s.rng(), rounding = s.rng();
    const value = Math.max(0, expected * (.80 + spread * .4));
    const result = Math.floor(value) + (rounding < value % 1 ? 1 : 0);
    if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "roll", expected, spread, rounding, result,
      ...(wave && { waveAA: wave }) });
    return result;
  }

  function applyLoss(g, e, count) {
    const loss = Math.min(e.count, count);
    e.count -= loss;
    g.count -= loss;
    if (!e.count) e.status = "lost";
  }

  function dogfight(s, e, target) {
    if (e.engagement || target.engagement || e.status !== "air" || target.status !== "air") return false;
    e.fought ??= new Set();
    if (e.fought.has(target.id) || !hasAmmo(e) ||
        (draftMissions && flightLevel(e) !== flightLevel(target))) return false;
    e.fought.add(target.id);
    const ag = s.flights[e.group], dg = s.flights[target.group];
    let escort = null;
    for (const g of Object.values(s.flights)) {
      if (g.side !== dg.side || !TYPES[g.type].fighter || g.id === dg.id) continue;
      escort = g.elements.find(unit => unit.kind === "escort" && unit.status === "air" &&
        escortsFlight(s, g.side, unit, dg, target) &&
        !unit.engagement && !unit.returning && hasAmmo(unit) &&
        (!draftMissions || flightLevel(unit) === flightLevel(target)) && distance(unit.pos, target.pos) <= ESCORT_RADIUS);
      if (escort) break;
    }
    const defenderArmed = !TYPES[dg.type].fighter || hasAmmo(target);
    const duration = draftMissions
      ? Math.min(INTERCEPT, e.ammo, defenderArmed ? target.ammo ?? Infinity : Infinity, escort?.ammo ?? Infinity)
      : INTERCEPT;
    const fight = { a: e, d: target, escort, until: s.time + duration, velocity: target.motion || { x: 0, y: 0 },
      ...(draftMissions ? { startedAt: s.time, defenderArmed } : {}) };
    if (draftMissions) {
      for (const participant of [e, target, escort].filter(Boolean)) {
        participant.levelTarget = participant.level;
        participant.levelChangeAt = null;
      }
    }
    e.engagement = fight;
    target.engagement = fight;
    if (TYPES[dg.type].scout && target.kind === "follow" && !target.returning) {
      beginOrbit(target);
      if (dg.order?.kind === "follow" && !dg.elements.some(unit =>
        unit.status === "air" && unit.kind === "follow" && !unit.returning)) dg.order = null;
    }
    if (escort) escort.engagement = fight;
    s.engagements.push(fight);
    const defenderReport = identifyCombatContact(s, ag.side, dg, target);
    const attackerReport = identifyCombatContact(s, dg.side, ag, e);
    if (escort) identifyCombatContact(s, ag.side, s.flights[escort.group], escort);
    log(s, ag.side, "evEngage", ag.name, airReference(defenderReport));
    Object.assign(log(s, dg.side, "evUnderIntercept", dg.name, airReference(attackerReport)), { unit: dg.id, element: target.id });
    return true;
  }

  // Use the scenario's order for contacts, cruiser passes, allocations and
  // reports. Detached groups and split elements break ties by stable ID.
  // Leave the stored roster in ledger order for organization recovery.
  const deploymentRank = sharedAA && new Map([...deployment.surface, ...deployment.groups].map(({ id }, i) => [id, i]));
  const rank = unit => deploymentRank.get(unit.id) ?? deploymentRank.size;

  function combatOrder(roster) {
    const units = Object.values(roster);
    if (sharedAA) units.sort((a, b) => rank(a) - rank(b) || byId(a, b));
    return units;
  }

  function loseParkedAircraft(s, b) {
    for (const parked of combatOrder(s.flights)) {
      if (parked.base === b.id && parked.state !== "air" && parked.state !== "lost") {
        if (coordination && parked.order?.coordination) parked.package = null;
        parked.count = 0; parked.state = "lost"; parked.order = null;
        if (parked.navalReadyAt != null) delete parked.navalReadyAt;
        reportFlightLoss(s, parked);
      } else if (parked.state === "air" && parked.count) {
        for (const unit of parked.elements) {
          if (unit.status === "landed" && unit.landing === b.id) applyLoss(parked, unit, unit.count);
        }
        if (!parked.count) reportFlightLoss(s, parked, undefined, parked.elements.find(unit => unit.landing === b.id));
      }
    }
  }

  function normalizeLoadedMidway(s) {
    const b = s.bases.midway;
    if (b.installations > 0) return;
    updateRunways(s, b);
    if (b.hp <= 0) return;
    b.hp = 0;
    b.lostAt = s.time;
    loseParkedAircraft(s, b);
    const report = log(s, b.side, "evBaseDestroyed", b.name);
    report.unit = b.id;
    s.replayLosses.push({ ...report, side: b.side });
    if (s.midwayIntel.installations === 0 && s.midwayIntel.assessedAt != null) {
      Object.assign(s.midwayIntel, { destroyed: true, runway: false, runwayObservedAt: s.time });
    }
  }

  function strikeLoad(g, e, b) {
    const type = TYPES[g.type];
    const impact = b.island ? type.land : type.strike;
    const payload = draftMissions && g.type === "kate" ? g.payload : strikePayload(g, b.id);
    if (!impact || g.spent || (sharedAA && e.spent) || b.hp <= 0 || !payloadFits(g, b.id) ||
        (draftMissions && (!g.armed || (payload === "torpedo" && flightLevel(e) !== 0)))) return;
    return { impact, payload };
  }

  function supportingCruisers(s, b) {
    return Object.values(s.bases).filter(ship => ship.kind === "cruiser" && ship.side === b.side &&
      ship.id !== b.id && ship.hp > 0 && distance(ship.pos, b.pos) <= cruiserAA.escortRange).length;
  }

  // The first request allocates every loss. Subsequent requests read
  // the same allocation, including zeroes, without consuming randomness.
  function waveAA(s, wave, index) {
    if (wave.allocation) return wave.allocation[index].lost;
    const { b, members } = wave;
    const allocation = members.map(({ g, e }) => ({ unit: g.id, element: e.id, count: e.count, lost: 0 }));
    const total = allocation.reduce((sum, item) => sum + item.count, 0);
    const cruisers = b.island ? 0 : supportingCruisers(s, b);
    const expected = total * (b.island ? .09 : .12) + .2 + cruisers * cruiserAA.escortFire;
    const leader = members[0].g;
    const count = Math.min(total, roll(s, expected, {
      side: leader.side, package: leader.package, target: b.id, cruisers, members: allocation
    }));
    for (let i = 0; i < count; i++) {
      let ticket = s.rng() * (total - i);
      for (const item of allocation) {
        ticket -= item.count - item.lost;
        if (ticket < 0) {
          item.lost++;
          break;
        }
      }
    }
    for (const [i, { g, e }] of members.entries()) applyLoss(g, e, allocation[i].lost);
    wave.allocation = allocation;
    return allocation[index].lost;
  }

  function rollStrike(s, g, e, b, load = strikeLoad(g, e, b), aa) {
    if (!load) return;
    const { impact, payload } = load;
    if (INTERNAL_REPLAY) s.audit.push({ time: s.time, kind: "strike", side: g.side, unit: g.id, target: b.id,
      ...(draftMissions ? { payload, level: flightLevel(e) } : {}), ...(sharedAA && { element: e.id, aa }) });
    if (!sharedAA) {
      const escortAA = supportingCruisers(s, b);
      aa = Math.min(e.count, roll(s, e.count * (b.island ? .09 : .12) + .2 + escortAA * cruiserAA.escortFire));
      applyLoss(g, e, aa);
    }
    const hits = roll(s, e.count * impact);
    const damage = hits * (b.island ? damagePerHit : payload === "torpedo" ? 21 : 15);
    return { hits, damage, aa };
  }

  function airstrike(s, g, e, b, strike, sinkings) {
    if (!sharedAA) strike = rollStrike(s, g, e, b);
    if (!strike) return;
    const { hits, damage, aa } = strike;
    const sighting = s.intel[g.side][b.id];
    const target = b.island ? b.name : navalReference(sighting);
    if (hits > 0) {
      if (b.island) {
        b.installations = Math.max(0, b.installations - damage);
        b.runwayRepairAt = s.time + runwayRepairDelay;
        for (let hit = 0; hit < hits; hit++) {
          const open = b.runways.filter(condition => condition >= runwayThreshold);
          const condition = open.length ? Math.min(...open) : Math.max(...b.runways);
          const runway = b.runways.indexOf(condition);
          b.runways[runway] = Math.max(0, condition - runwayDamage[runway]);
        }
        updateRunways(s, b);
        if (b.installations === 0) b.hp = 0;
      } else {
        b.hp = Math.max(0, b.hp - damage);
        b.deck = Math.max(0, b.deck - hits * 18);
        b.disabledUntil = Math.max(b.disabledUntil, s.time + 16 + 8 * hits);
        if (b.deck <= 0) {
          b.deck = 1;
          b.disabledUntil += 24;
        }
      }
      if (sighting?.unitType && b.hp > 0) updateDamage(s, sighting, b);
      if (b.hp <= 0) {
        b.lostAt = s.time;
        if (!b.island) s.intel[g.side][b.id] = { ...sighting, id: b.id, kind: "naval", label: b.name, unitType: b.kind,
          pos: copy(b.pos), live: false, seen: s.time, assessedAt: s.time, sunkAt: s.time, sunk: true };
        b.route = [];
        loseParkedAircraft(s, b);
      }
    }
    log(s, g.side, b.hp <= 0 ? (b.island ? "evStrikeDestroyedBase" : "evStrikeSunk") : "evStrike", g.name, target, hits, aa);
    const impactReport = hits === 0 ? "evHit" : !facility(s, b) ? "evHitClosed" : b.island ? "evHitRunway" : "evHitDeck";
    const report = b.hp <= 0 ? log(s, b.side, b.island ? "evBaseDestroyed" : "evShipSunk", b.name) : log(s, b.side, impactReport, b.name, hits);
    report.unit = b.id;
    if (b.hp <= 0) s.replayLosses.push({ ...report, side: b.side });
    if (b.island && g.side === "jp") {
      const intel = s.midwayIntel;
      intel.destroyed = b.hp === 0;
      intel.installations = b.installations ? Math.max(1, Math.round(installationsPercent(b))) : 0;
      intel.assessedAt = s.time;
      intel.runway = facility(s, b);
      intel.runwayObservedAt = s.time;
    }
    if (!g.count) reportFlightLoss(s, g, b.side, e);
    e.returning = true;
    // A later order can redirect a split group before the last element
    // drops. The first element cannot release a second load on this sortie.
    if (sharedAA && g.elements.length > 1) e.spent = true;
    g.spent = !sharedAA || !g.elements.some(onStrike);
    if (b.hp <= 0) {
      // Damage is final. In 6/5, flights moving before the lethal release
      // still navigate by their live fix until the attacker's movement turn.
      const loss = sharedAA && !b.island && { attacker: g, sighting, flights: [] };
      for (const pending of combatOrder(s.flights)) {
        if (pending.side !== g.side || pending.order?.kind !== "attack" ||
            pending.order.target !== b.id) continue;
        if (waitingToLaunch(pending)) {
          cancelOrder(pending);
          continue;
        }
        if (loss) loss.flights.push(pending);
        else holdStrike(s, pending, b.id);
      }
      if (loss) sinkings.set(b.id, loss);
    }
  }

  function detect(s, groups, bases) {
    const flying = groups.flatMap(g => g.elements.filter(e => e.status === "air").map(e => ({ e, g })));
    for (const side of ["us", "jp"]) {
      const ownBases = bases.filter(b => b.side === side && b.hp > 0);
      const hostileBases = bases.filter(b => b.side !== side && !b.island && b.hp > 0);
      const ownAir = flying.filter(f => f.g.side === side);
      const hostiles = flying.filter(f => f.g.side !== side);
      for (const c of Object.values(s.intel[side])) c.live = false;
      for (const b of hostileBases) {
        const visual = ownAir.some(f => searchCanSee(f, b.pos)) ||
          ownBases.some(observer => distance(observer.pos, b.pos) <= shipVisualRange(observer));
        if (visual) observeShip(s, side, b, !draftFlight ||
          ownAir.some(f => searchCanSee(f, b.pos, true)) ||
          ownBases.some(observer => distance(observer.pos, b.pos) <= shipVisualRange(observer)));
        else if (side === "us" && s.bases.midway.hp > 0 && distance(s.bases.midway.pos, b.pos) <= RADAR) {
          const previous = s.intel[side][b.id];
          const sighting = record(s, side, b.id, "naval", b.pos, null, "radar");
          if (expandedMap && previous && s.time - previous.seen > STEP) {
            delete sighting.confusionAt;
            delete sighting.observedClass;
          }
          sighting.visualSince = null;
        }
      }
      for (const { e, g } of hostiles) {
        const visual = ownAir.some(f => distance(f.e.pos, e.pos) <= TYPES[f.g.type].air) ||
          ownBases.some(b => distance(b.pos, e.pos) <= visualAir);
        const radar = side === "us" && ownBases.some(b => distance(b.pos, e.pos) <= RADAR);
        if (visual || radar) {
          const sighting = record(s, side, e.id, "air", e.pos, visual ? TYPES[g.type].label : null,
            visual ? "visual" : "radar", visual ? g.type : null, g.id);
          if (draftFlight) sighting.observedLevel = visual ? flightLevel(e) : undefined;
          if (visual) {
            sighting.observedLosses = Math.max(sighting.observedLosses ?? 0, (sighting.initialCount ?? e.count) - e.count);
            sighting.initialCount ??= e.count;
            sighting.assessedAt = s.time;
          }
        }
      }
      if (side === "jp") assessMidway(s, ownAir);
    }
  }

  function observeShip(s, side, ship, identification = true) {
    const previous = s.intel[side][ship.id];
    const continuous = previous && s.time - previous.seen <= STEP;
    const visualSince = identification ? (continuous && previous.source === "visual" ? previous.visualSince ?? s.time : s.time) : null;
    if (configuration.rulesVersion === 5) {
      observeNavalContact(s, side, ship, previous, continuous, visualSince);
      return;
    }
    const identified = Boolean(previous?.unitType) || (visualSince != null && s.time - visualSince >= NAVAL_IDENTIFICATION);
    const sighting = record(s, side, ship.id, "naval", ship.pos,
      identified ? ship.name : null, "visual", identified ? ship.kind : null);
    sighting.visualSince = visualSince;
    // Classification is display intelligence only. Keep targeting, damage
    // assessment and the identification report on the full observation clock.
    if (draftFlight && !identified) {
      if (visualSince != null && s.time - visualSince >= NAVAL_IDENTIFICATION / 2) {
        sighting.observedClass = ship.kind;
      } else {
        sighting.observedClass ??= "vessel";
      }
    }
    if (!identified) return;
    sighting.maxSpeed = ship.speed;
    updateDamage(s, sighting, ship);
    if (!previous?.unitType) log(s, side, "evShipIdentified", navalReference(sighting));
  }

  // Only a confirmed class can unlock the carrier reserve. The reported
  // silhouette is display intelligence, never a target qualification.
  function observeNavalContact(s, side, ship, previous, continuous, visualSince) {
    const minutes = visualSince == null ? 0 : s.time - visualSince;
    let confusionAt = continuous ? previous.confusionAt : undefined;
    let confirmed = previous?.unitType;
    if (!confirmed && minutes >= 4) {
      if (confusionAt == null && !s.idConfusionUsed?.[side] && s.rng() < .05) {
        s.idConfusionUsed ??= { us: false, jp: false };
        s.idConfusionUsed[side] = true;
        confusionAt = s.time;
      }
      if (confusionAt == null || s.time - confusionAt >= 2) confirmed = ship.kind;
    }
    const named = minutes >= (confusionAt == null ? 6 : 8);
    const c = record(s, side, ship.id, "naval", ship.pos, named ? ship.name : null, "visual", confirmed);
    c.visualSince = visualSince;
    if (confusionAt == null) delete c.confusionAt;
    else c.confusionAt = confusionAt;
    if (!confirmed) c.observedClass = confusionAt == null ? "vessel" :
      ship.kind === "carrier" ? "cruiser" : "carrier";
    if (named) {
      c.maxSpeed = ship.speed;
      updateDamage(s, c, ship);
      if (!previous?.label) log(s, side, "evShipIdentified", navalReference(c)).position = copy(c.pos);
    }
  }

  function assessMidway(s, observers) {
    const intel = s.midwayIntel;
    const base = s.bases.midway;
    const canAssess = observers.some(({ e, g }) =>
      TYPES[g.type].scout && searchCanSee({ e, g }, base.pos, true));
    if (!canAssess) return;
    intel.destroyed = base.hp === 0;
    intel.installations = base.installations ? Math.max(1, Math.round(installationsPercent(base) / 5) * 5) : 0;
    intel.assessedAt = s.time;
    intel.runway = facility(s, base);
    intel.runwayObservedAt = s.time;
  }

  function observeMidwayOperations(s, base) {
    if (!base.island) return;
    const seen = Object.values(s.flights).some(g => g.side === "jp" && g.elements.some(e =>
      e.status === "air" && distance(e.pos, base.pos) <= TYPES[g.type].air));
    if (seen) {
      s.midwayIntel.runway = true;
      s.midwayIntel.runwayObservedAt = s.time;
    }
  }

  function record(s, side, id, kind, pos, label, source, unitType, airGroup) {
    const last = s.intel[side][id];
    const delta = last ? s.time - last.seen : 0;
    const velocity = delta > 0 && delta <= STEP * 1.01 ?
      { x: (pos.x - last.pos.x) / delta, y: (pos.y - last.pos.y) / delta } : { x: 0, y: 0 };
    const first = !last || !currentContact(last, s.time);
    const heading = Math.hypot(velocity.x, velocity.y) > .01 ? Math.atan2(velocity.y, velocity.x) : last?.heading ?? 0;
    const sighting = s.intel[side][id] = { ...last, id, kind, pos: copy(pos), label: label || last?.label, source, seen: s.time, live: true, velocity,
      unitType: unitType || last?.unitType, heading };
    if (first || unitType) delete sighting.observedClass;
    if (airGroup) {
      const numbers = s.airContactNumbers[side];
      if (!numbers.has(airGroup)) numbers.set(airGroup, numbers.size + 1);
      sighting.airGroup = airGroup;
      sighting.number = numbers.get(airGroup);
    }
    if (first || (kind === "air" && label && !last?.label)) {
      const key = kind === "naval" ? (source === "radar" ? "evShipRadar" : "evShipSighted") : source === "radar" ? "evRadar" : "evAircraftSighted";
      const event = log(s, side, key, kind === "air" ? airReference(sighting) : navalReference(sighting));
      if (configuration.rulesVersion === 5) event.position = copy(pos);
    }
    return sighting;
  }

  function navalReference(sighting) {
    return { kind: "naval", label: sighting?.label };
  }

  function airReference(sighting) {
    return { airContact: true, label: sighting?.label, number: sighting?.number };
  }

  function identifyCombatContact(s, side, group, element) {
    const contact = s.intel[side][element.id];
    if (contact?.live && contact.label) return contact;
    return record(s, side, element.id, "air", element.pos, TYPES[group.type].label, "visual", group.type, group.id);
  }

  function reportFlightLoss(s, g, audience, element) {
    if (g.lossReported) return;
    g.lossReported = true;
    g.lostAt = s.time;
    g.lostPosition = copy(element?.pos ?? g.elements.find(e => e.status === "lost")?.pos ?? s.bases[g.base].pos);
    const report = log(s, g.side, "evFlightDestroyed", g.name);
    s.replayLosses.push({ ...report, side: g.side });
    if (!element || !audience) return;
    const confirmed = identifyCombatContact(s, audience, g, element);
    for (const c of Object.values(s.intel[audience])) {
      if (c.airGroup === g.id) Object.assign(c, { eliminated: true, live: false,
        label: confirmed.label, unitType: confirmed.unitType, assessedAt: s.time,
        lostAt: s.time, lostPosition: copy(g.lostPosition) });
    }
    confirmed.seen = s.time;
    log(s, audience, "evFlightDestroyed", airReference(confirmed));
  }

  function updateDamage(s, sighting, ship) {
    const damage = 100 - Math.min(ship.hp, ship.deck);
    sighting.damage = damage >= 60 ? "damageHeavy" : damage >= 30 ? "damageModerate" : damage > 1 ? "damageLight" : "damageNone";
    sighting.closed = ship.kind === "carrier" && !facility(s, ship);
    sighting.assessedAt = s.time;
  }

  function observeAirLoss(s, side, enemy, losses) {
    const sighting = s.intel[side][enemy.id];
    if (!sighting) return;
    sighting.initialCount ??= enemy.count;
    sighting.observedLosses = Math.max(sighting.observedLosses ?? 0, sighting.initialCount - enemy.count) + losses;
    sighting.assessedAt = s.time;
  }

  function targetElement(s, id) {
    for (const g of Object.values(s.flights)) {
      const e = g.elements.find(e => e.id === id && e.status === "air");
      if (e) return e;
    }
    return null;
  }

  function lead(observer, contact, speed) {
    const { x: vx, y: vy } = contact.velocity;
    const eta = timeToContact(observer, contact, speed);
    // If no crossing is possible, pursue the observed position.
    const horizon = Number.isFinite(eta) ? Math.min(eta, 14) : 0;
    return withinMap(point(contact.pos.x + vx * horizon, contact.pos.y + vy * horizon));
  }

  function launchCanReach(s, g, id, delay) {
    const c = contactFor(s, g.side, id);
    if (!c?.live) return false;
    const b = s.bases[g.base];
    const speed = flightPerformance(g).speed / 60;
    const projected = distanceFuel ? projectedTrack(c, delay).pos
      : { x: c.pos.x + c.velocity.x * delay, y: c.pos.y + c.velocity.y * delay };
    const from = draftFlight ? predictFlightBase(b, delay) : predict(b, delay);
    const track = { ...c, pos: projected };
    let approach;
    if (distanceFuel) {
      const trip = interceptTrip(g, { pos: from, level: 0 }, s.time + delay, track);
      if (!Number.isFinite(trip.eta) || trip.fuelCost >= TYPES[g.type].fuel) return false;
      approach = trip.eta;
    } else {
      const intercept = lead(from, track, speed * 60);
      approach = draftFlight
        ? flightBudget(flightPlan(g, null, s.time + delay), distance(from, intercept), true).eta
        : distance(from, intercept) / speed;
    }
    const vx = c.velocity.x, vy = c.velocity.y;
    const end = { x: projected.x + vx * approach, y: projected.y + vy * approach };
    const toward = (from.x - projected.x) * vx + (from.y - projected.y) * vy;
    const after = (from.x - end.x) * vx + (from.y - end.y) * vy;
    return approach <= 36 && !(toward > 0 && after < 0 && distance(end, from) > 3);
  }
  // END SERVER SIMULATION

  function getPosition(g) {
    const air = g.elements.filter(e => e.status === "air");
    const sum = air.reduce((p, e) => ({ x: p.x + e.pos.x, y: p.y + e.pos.y }), { x: 0, y: 0 });
    return air.length ? { x: sum.x / air.length, y: sum.y / air.length } : null;
  }

  const onStrike = e => e.status === "air" && e.kind === "attack" && !e.returning;
  const waitingToLaunch = g => ["ready", "launching", "service"].includes(g.state);

  function canPrioritizeLaunch(s, side, g) {
    return Boolean(draftMissions && s.phase === "play" && g?.side === side && g.order && !g.order.coordination &&
      waitingToLaunch(g) && s.bases[g.base].kind === "carrier");
  }

  const holdingStrike = e => e.status === "air" && e.kind === "orbit" && !e.returning;
  const pendingStrike = e => onStrike(e) || holdingStrike(e);

  // BEGIN SERVER SIMULATION
  function beginOrbit(e) {
    Object.assign(e, { kind: "orbit", route: [], routeEnd: null, target: null, last: null,
      searchSince: null, posOrder: copy(e.pos), orbitSince: null });
  }

  function holdStrike(s, g, target) {
    const pending = g.elements.filter(e => onStrike(e) && e.target === target);
    if (!pending.length || g.spent) return;
    for (const e of pending) beginOrbit(e);
    g.order = { kind: "orbit" };
    const contact = target === "midway" ? s.bases.midway.name : navalReference(s.intel[g.side][target]);
    Object.assign(log(s, g.side, "evStrikeHolding", g.name, contact), { unit: g.id });
  }
  // END SERVER SIMULATION

  function isWaveMember(g) {
    return !g.order?.coordination && g.package != null && g.count > 0 &&
      ((g.order?.kind === "attack" && (waitingToLaunch(g) || (!g.spent && g.elements.some(onStrike)))) ||
       (g.order?.kind === "orbit" && !g.spent && g.elements.some(holdingStrike)));
  }

  function waveGroups(s, side, packageId) {
    return Object.values(s.flights).filter(g => g.side === side && g.package === packageId && isWaveMember(g));
  }

  const returningFromStrike = e => e.status === "air" && e.kind === "attack" && e.returning;

  function escortWaveGroups(s, side, packageId) {
    const groups = waveGroups(s, side, packageId);
    if (groups.length) return { groups, eligible: pendingStrike };
    return { groups: Object.values(s.flights).filter(g => g.side === side && g.package === packageId &&
      g.elements.some(returningFromStrike)), eligible: returningFromStrike };
  }

  // BEGIN SERVER SIMULATION
  function escortsFlight(s, side, escort, group, element) {
    if (escort.escortPackage == null) return escort.target === group.id;
    if (escort.escortPackage !== group.package) return false;
    const { groups, eligible } = escortWaveGroups(s, side, escort.escortPackage);
    return groups.includes(group) && eligible(element);
  }

  // END SERVER SIMULATION

  function escortFormation(s, g, e) {
    const { groups, eligible } = e.escortPackage != null ? escortWaveGroups(s, g.side, e.escortPackage) :
      { groups: [s.flights[e.target]].filter(Boolean), eligible: unit => unit.status === "air" };
    // Equidistant bombers can have different speeds. The anchor determines
    // escort fuel on the release tick, including the first leg home.
    if (distanceFuel && groups.length > 1) groups.sort(byId);
    const local = distanceFuel && groups.find(group => group.id === g.escortTargetGroup);
    const flights = (local ? [local] : groups).flatMap(group => group.elements.filter(eligible).map(unit => ({ group, unit })));
    if (!flights.length) return { waiting: groups.some(group => group.order && waitingToLaunch(group)) };
    const nearest = flights.reduce((a, b) => distance(e.pos, a.unit.pos) <= distance(e.pos, b.unit.pos) ? a : b);
    // Follow the local formation when the wave has separated.
    const formation = flights.filter(f => distance(f.unit.pos, nearest.unit.pos) <= ESCORT_RADIUS);
    const sum = formation.reduce((p, f) => point(p.x + f.unit.pos.x, p.y + f.unit.pos.y), point(0, 0));
    return { pos: point(sum.x / formation.length, sum.y / formation.length), anchor: nearest };
  }

  // BEGIN SERVER SIMULATION
  function torpedoRunLow(s, g, e, time) {
    const track = draftMissions && onStrike(e) && !g.spent && !e.route.length &&
      (g.type === "kate" ? g.payload : strikePayload(g, e.target)) === "torpedo" &&
      contactFor(s, g.side, e.target);
    const descend = track?.live && torpedoDescent(g, e, time, track, strikeSpeedLimit(s, g)).locked;
    if (draftMissions) e.torpedoTarget = descend ? e.target : null;
    return descend;
  }

  function updateFlightLevels(s, groups, time) {
    for (const g of groups) {
      for (const e of g.elements) {
        if (e.status !== "air" || e.engagement) continue;
        const c = e.kind === "intercept" && !e.returning && contactFor(s, g.side, e.target);
        const close = c?.live && !e.fought?.has(c.id) && distance(e.pos, c.pos) <= TYPES[g.type].air;
        const escort = !distanceFuel && e.kind === "escort" && !e.returning ? escortFormation(s, g, e) : null;
        if (distanceFuel) {
          if (!c?.live || c.id !== e.interceptLevel?.id || e.fought?.has(c.id)) e.interceptLevel = null;
          if (close && TYPES[g.type].fighter && hasAmmo(e) && !(e.automaticIntercept && TYPES[c.unitType]?.scout)) {
            const target = targetElement(s, c.id);
            if (target && !target.engagement && distance(e.pos, target.pos) <= TYPES[g.type].air) {
              e.interceptLevel = { id: c.id, level: flightLevel(target) };
            }
          }
        }
        const descend = torpedoRunLow(s, g, e, time);
        const match = distanceFuel ? e.interceptLevel?.level : close ? c.observedLevel : undefined;
        requestLevel(e, descend ? 0 : match ??
          escort?.anchor?.unit.level ?? g.flightLevel ?? 0, time);
        if (distanceFuel && e.levelChangeAt != null && e.interceptLevel) e.scoutPursuitSince = null;
      }
    }
  }

  function completeFlightLevels(groups, time) {
    for (const g of groups) {
      for (const e of g.elements) {
        if (e.status !== "air" || e.engagement) continue;
        if (e.levelChangeAt != null && e.levelChangeAt <= time) {
          e.level += Math.sign(e.levelTarget - e.level);
          e.levelChangeAt = e.level === e.levelTarget ? null : time + levelStep(e.level, e.levelTarget);
        }
      }
    }
  }

  function setFlightProfile(s, side, ids, profile) {
    if (!draftFlight || s.phase === "end" || ids.some(id => reserved(s, id)) ||
        (Object.hasOwn(profile, "level") ? !validLevel(profile.level) : typeof profile.maxSpeed !== "boolean")) return [];
    const groups = [...new Set(ids)].map(id => Object.hasOwn(s.flights, id) && s.flights[id])
      .filter(g => g?.side === side && g.count > 0);
    for (const g of groups) {
      if (Object.hasOwn(profile, "level")) {
        g.flightLevel = profile.level;
        updateFlightLevels(s, [g], s.time);
      } else {
        g.maxSpeed = profile.maxSpeed;
      }
    }
    return groups.map(g => g.id);
  }

  function airSpeed(s, g, e) {
    if (distanceFuel) return airPerformance(s, g, e).speed;
    const baseSpeed = currentPerformance(s, g, e).speed;
    if (e.kind === "escort" && !e.returning) {
      const { pos, anchor } = escortFormation(s, g, e);
      if (pos && distance(e.pos, pos) < 3) return Math.min(baseSpeed, airSpeed(s, anchor.group, anchor.unit));
    }
    if (g.package === null || !onStrike(e)) return baseSpeed;
    if (draftMissions) return Math.min(baseSpeed, strikeSpeedLimit(s, g));
    const speeds = waveGroups(s, g.side, g.package).map(f => currentPerformance(s, f, f.elements.find(onStrike)).speed);
    return Math.min(baseSpeed, ...speeds);
  }

  function land(s, e, base) {
    if (!compatibleLandingBase(s, s.flights[e.group], base) ||
        !facility(s, base) || !hasLandingSpace(s, base, e) ||
        (draftMissions && base.priorityDepartureAt === s.time)) return false;
    e.status = "landed";
    e.landing = base.id;
    e.landedAt = s.time;
    const g = s.flights[e.group];
    if (draftMissions && e.kind === "transfer" && !e.returning && base.id === g.transferDestination) {
      e.completedTransfer = true;
    }
    e.serviceRemaining = TYPES[s.flights[e.group].type].service;
    observeMidwayOperations(s, base);
    return true;
  }

  function returnLeg(s, g, e) {
    const home = s.bases[assignedHome(g, e)];
    const transfer = e.kind === "transfer" && !e.returning;
    const full = facility(s, home) && !hasLandingSpace(s, home, e);
    if (compatibleLandingBase(s, g, home) && full && e.deniedLanding !== home.id) {
      const approach = flightRendezvous(s, g, e, home);
      if (legFuel(approach) <= e.fuel + .03) {
        if (distance(e.pos, home.pos) > .65) {
          if (transfer) e.landing = home.id;
          return approach.target;
        }
        e.deniedLanding = home.id;
      }
    }
    let leg;
    if (transfer) {
      const { origin, alternatives } = landingOptions(s, g, e);
      leg = [origin, ...alternatives].find(option =>
        option && facility(s, option.b) && legFuel(option) <= e.fuel + .03);
      if (leg && leg.b.id !== home.id) {
        log(s, g.side, full ? "evTransferDivertFull" : "evTransferDivert", g.name, home.name, leg.b.name);
        e.target = leg.b.id;
        e.deniedLanding = null;
      }
    } else {
      leg = reachable(s, g, e);
    }
    const destination = leg?.b.id ?? null;
    if (!destination && !e.noBaseReported) {
      Object.assign(log(s, g.side, "evNoBase", g.name), { unit: g.id, element: e.id });
    }
    if (!transfer && destination && e.landing !== destination && (destination !== g.home || e.landing)) {
      log(s, g.side, "evDivert", g.name, leg.b.name);
    }
    e.noBaseReported = !destination;
    e.landing = destination;
    if (leg) {
      e.holdCenter = null;
      if (!facility(s, leg.b) && distance(e.pos, leg.b.pos) <= 4) {
        const angle = s.time * .28;
        return point(leg.b.pos.x + 3 * Math.cos(angle), leg.b.pos.y + 3 * Math.sin(angle));
      }
      if (distance(e.pos, leg.b.pos) <= .65 && land(s, e, leg.b)) return null;
      return leg.target;
    }
    e.holdCenter ??= copy(e.pos);
    const angle = s.time * .28;
    return withinMap(fromBearing(e.holdCenter, angle, 2.5));
  }
  // END SERVER SIMULATION

  function visualScouts(s, g) {
    if (!TYPES[g.type].fighter || g.state !== "air" || inCombat(g)) return [];
    return known(s, g.side).filter(c => c.live && c.kind === "air" && TYPES[c.unitType]?.scout &&
      g.elements.some(e => e.status === "air" && !e.returning && distance(e.pos, c.pos) <= TYPES[g.type].air));
  }

  // BEGIN SERVER SIMULATION
  function resumeScoutOrder(s, g, e) {
    const saved = e.beforeScout;
    if (!saved) return false;
    delete e.beforeScout;
    g.order = saved.order && validOrder(s, g, saved.order) ? saved.order : null;
    g.package = g.order ? saved.package : null;
    e.automaticIntercept = saved.automaticIntercept;
    Object.assign(e, saved.mission);
    if ((!g.order && saved.order) ||
        (e.kind === "intercept" && !contactFor(s, g.side, e.target))) {
      if (e.patrolReturn && g.order?.kind === "patrol") {
        e.kind = "patrol";
        e.target = null;
        e.last = null;
        e.patrolReturn = false;
      } else e.returning = true;
    }
    return true;
  }

  function engagePatrol(s, g, e) {
    const home = s.bases[assignedHome(g, e)];
    const anchor = e.posOrder || home.pos;
    const contacts = known(s, g.side).filter(c => !TYPES[c.unitType]?.scout && c.kind === "air" && c.live && distance(c.pos, anchor) <= (g.side === "us" ? 43 : 20));
    const inboundDistance = c => {
      const vx = c.velocity.x, vy = c.velocity.y;
      const speedSquared = vx * vx + vy * vy;
      if (speedSquared < .01) return Infinity;
      const closest = ((anchor.x - c.pos.x) * vx + (anchor.y - c.pos.y) * vy) / speedSquared;
      return closest <= 0 ? Infinity : distance(point(c.pos.x + vx * closest, c.pos.y + vy * closest), anchor);
    };
    const claimed = new Set(Object.values(s.flights).filter(group => group.side === g.side && group.state === "air")
      .flatMap(group => group.elements.filter(patrol => patrol !== e && patrol.status === "air" && patrol.kind === "intercept" && !patrol.returning)
        .map(patrol => patrol.target)));
    const priority = c => distance(e.pos, c.pos) + Math.min(32, 2 * inboundDistance(c)) + (TYPES[c.unitType]?.fighter ? 8 : 0);
    if (home.island) contacts.sort((a, b) => priority(a) - priority(b));
    else contacts.sort((a, b) => distance(e.pos, a.pos) - distance(e.pos, b.pos));
    const reserve = reachable(s, g, e);
    const choice = hasAmmo(e) && contacts.find(c => {
      const target = targetElement(s, c.id);
      return target && !target.engagement && !e.fought?.has(target.id) &&
        !e.cancelledPatrolContacts?.has(c.id) && !claimed.has(c.id) && reserve &&
        (!home.island || inboundDistance(c) <= 12 || distance(c.pos, anchor) <= 12) &&
        (distanceFuel ? e.fuel > withReserve(reserve) + interceptionFuel(s, g, e, c) : draftFlight
          ? e.fuel - withReserve(reserve) > flightPerformance(g, flightLevel(e), false, true).rate * Math.min(INTERCEPT, e.ammo ?? Infinity) +
            flightBudget(flightPlan(g, e, s.time), distance(e.pos, c.pos), true).fuelCost
          : e.fuel - reserve.eta > RESERVE + INTERCEPT + distance(e.pos, c.pos) * 60 / TYPES[g.type].speed);
    });
    if (choice) {
      e.kind = "intercept"; e.target = choice.id; e.last = copy(choice.pos); e.patrolReturn = true;
      e.automaticIntercept = true;
      return lead(e.pos, choice, airSpeed(s, g, e));
    }
    const angle = s.time * .21 + (g.id.endsWith("2") ? Math.PI : 0);
    return { x: anchor.x + 2.5 * Math.cos(angle), y: anchor.y + 2.5 * Math.sin(angle) };
  }
  // END SERVER SIMULATION

  function orphanedScout(s, g, e) {
    const home = s.bases[assignedHome(g, e)];
    return isFloatplane(g.type) ? !facility(s, home) : TYPES[g.type].scout && home.hp <= 0;
  }

  // BEGIN SERVER SIMULATION
  function assignRecoveryBase(s, g, e) {
    if (!TYPES[g.type].fighter || s.bases[assignedHome(g, e)].hp > 0) return false;
    const recovery = reachable(s, g, e);
    if (!recovery || !facility(s, recovery.b)) return false;
    if (g.transferDestination) g.transferDestination = null;
    e.recoveryBase = recovery.b.id;
    return true;
  }

  function recoveryNeeded(s, g, e) {
    const home = s.bases[assignedHome(g, e)];
    const spec = TYPES[g.type];
    let origin = !g.transferDestination && compatibleLandingBase(s, g, home) && facility(s, home) &&
      (!distanceFuel || hasLandingSpace(s, home, e))
      ? flightRendezvous(s, g, e, home) : reachable(s, g, e);
    // After losing its target, a diverted wave can still wait on the reserve
    // for its launch field. This does not reassign the eventual return.
    const divertedHold = distanceFuel && g.base !== g.home && g.package != null &&
      g.order?.kind === "orbit" && g.armed && !g.spent && !e.spent && holdingStrike(e);
    if ((onStrike(e) || divertedHold) && (!origin || e.fuel <= withReserve(origin))) {
      const alternate = landingOptions(s, g, e).alternatives.find(leg =>
        (!divertedHold || leg.b.id === g.base) && e.fuel > withReserve(leg));
      if (alternate) origin = alternate;
    }
    const lostHome = home.hp <= 0;
    const canContinueWithoutBase = orphanedScout(s, g, e) || (lostHome && spec.strike && !spec.scout);
    const shouldReturn = !(lostHome && onStrike(e)) &&
      (origin ? e.fuel <= withReserve(origin) : !canContinueWithoutBase);
    return shouldReturn ? (origin ? "evEscortFuel" : "evEscortNoRecovery") : null;
  }

  function checkRecovery(s, g, e) {
    if (e.kind === "transfer") return;
    if (assignRecoveryBase(s, g, e)) {
      if (e.kind === "escort" && !e.returning) log(s, g.side, "evEscortDivert", g.name, s.bases[e.recoveryBase].name);
      e.returning = true;
    }
    const reason = !e.returning && recoveryNeeded(s, g, e);
    if (reason) {
      if (e.kind === "escort") log(s, g.side, reason, g.name);
      e.returning = true;
    }
  }

  function destination(s, g, e, priorFix) {
    if (!distanceFuel) checkRecovery(s, g, e);
    if (e.returning) return returnLeg(s, g, e);
    const spec = TYPES[g.type];
    if (draftMissions && e.kind === "intercept" && !hasAmmo(e)) {
      e.returning = true;
      g.order = { kind: "return" };
      return returnLeg(s, g, e);
    }
    if (e.kind === "transfer") return returnLeg(s, g, e);
    if (coordination && e.kind === "rendezvous") {
      if (distance(e.pos, e.posOrder) > 1.5) return e.posOrder;
      return withinMap(fromBearing(e.posOrder, s.time * .5, 1));
    }
    if (e.kind === "orbit") {
      if (e.orbitSince == null) {
        e.orbitSince = s.time;
        e.orbitBearing = e.heading ?? 0;
      }
      const angle = e.orbitBearing + (s.time - e.orbitSince) * .35;
      return withinMap(fromBearing(e.posOrder, angle, 3));
    }
    if (e.kind === "patrol") return engagePatrol(s, g, e);
    if (e.kind === "escort") {
      const { pos, waiting } = escortFormation(s, g, e);
      if (pos) return pos;
      if (waiting) {
        const hold = s.bases[assignedHome(g, e)].pos;
        return { x: hold.x + 2 * Math.cos(s.time * .3), y: hold.y + 2 * Math.sin(s.time * .3) };
      }
      log(s, g.side, "evEscortComplete", g.name);
      e.returning = true;
      return returnLeg(s, g, e);
    }
    if (e.kind === "search" || e.kind === "route") {
      if (e.route.length && distance(e.pos, e.route[0]) <= .3) e.route.shift();
      if (e.route.length) return e.route[0];
      const anchor = e.kind === "search" ? g.searchPattern?.center.at(-1) : (e.routeEnd || g.order?.route?.at(-1));
      if ((spec.scout || spec.fighter) && anchor) {
        if (e.orbitSince == null) {
          e.orbitSince = s.time;
          e.orbitBearing = Math.atan2(e.pos.y - anchor.y, e.pos.x - anchor.x);
        }
        const angle = e.orbitBearing + (s.time - e.orbitSince) * .35;
        return withinMap(fromBearing(anchor, angle, 3));
      }
      e.returning = true;
      return returnLeg(s, g, e);
    }
    const c = priorFix ?? contactFor(s, g.side, e.target);
    if (c?.live) {
      e.last = copy(c.pos); e.searchSince = null;
    }
    if (e.kind === "attack" && e.route.length) {
      if (e.target === "midway" ? s.bases.midway.hp <= 0 : !priorFix && s.intel[g.side][e.target]?.sunk) {
        holdStrike(s, g, e.target);
        return null;
      }
      while (e.route.length && distance(e.pos, e.route[0]) <= .3) e.route.shift();
      if (e.route.length) return e.route[0];
      // The next level update must arm the descent before a close-range drop.
      if (c?.live && flightLevel(e) > 0 && (g.payload ?? strikePayload(g, e.target)) === "torpedo") return c.pos;
    }
    if (e.kind === "attack" && e.target === "midway") {
      const b = s.bases.midway;
      if (b.hp <= 0) {
        holdStrike(s, g, b.id);
        return null;
      }
      if (!sharedAA && distance(e.pos, b.pos) <= STRIKE_RANGE) airstrike(s, g, e, b);
      return b.pos;
    }
    if (e.kind === "attack" && c?.live) {
      const b = s.bases[e.target];
      if (b.hp > 0 || priorFix) {
        if (distance(e.pos, c.pos) <= STRIKE_RANGE) {
          if (draftMissions && e.torpedoTarget === e.target && flightLevel(e) > 0) {
            return withinMap(fromBearing(e.pos, e.heading ?? bearingTo(e.pos, c.pos), 2));
          }
          if (!sharedAA) airstrike(s, g, e, b);
        }
        return c.pos;
      }
    }
    if (e.kind === "attack" && s.intel[g.side][e.target]?.sunk) {
      holdStrike(s, g, e.target);
      return null;
    }
    if (e.kind === "intercept" && e.beforeScout && (!c?.live || e.fought?.has(c.id))) {
      resumeScoutOrder(s, g, e);
      return destination(s, g, e);
    }
    if (e.kind === "intercept" && c?.live) {
      const target = distance(e.pos, c.pos) <= INTERCEPT_RANGE ? targetElement(s, c.id) : null;
      if (TYPES[c.unitType]?.scout && e.automaticIntercept) {
        // Radar can assign an interception before the contact is identified as a scout.
        e.kind = "patrol";
        e.target = e.last = null;
        e.patrolReturn = e.automaticIntercept = false;
        return engagePatrol(s, g, e);
      }
      if (target && dogfight(s, e, target)) return null;
      if (g.side === s.computerSide && TYPES[c.unitType]?.scout &&
          (configuration.rulesVersion !== 5 || e.beforeScout)) {
        e.scoutPursuitSince ??= s.time;
        if (s.time - e.scoutPursuitSince >= 6) {
          e.fought ??= new Set();
          e.fought.add(c.id);
          if (resumeScoutOrder(s, g, e)) return destination(s, g, e);
        }
      }
      if (e.fought?.has(c.id)) {
        e.kind = e.patrolReturn ? "patrol" : "return";
        e.target = null; e.last = null; e.patrolReturn = false;
        if (e.kind === "patrol") return engagePatrol(s, g, e);
        e.returning = true;
        return returnLeg(s, g, e);
      }
      // Close directly once the scout is within visual range.
      if (g.side === s.computerSide && TYPES[c.unitType]?.scout && distance(e.pos, c.pos) <= spec.air) return c.pos;
      return lead(e.pos, c, airSpeed(s, g, e));
    }
    if (e.kind === "follow" && c?.live) {
      const offset = bearingTo(c.pos, e.pos);
      const next = point(c.pos.x + c.velocity.x * STEP, c.pos.y + c.velocity.y * STEP);
      return withinMap(fromBearing(next, offset, spec.sea * .9));
    }
    if (e.last) {
      if (distance(e.pos, e.last) > 2 && e.searchSince === null) return e.last;
      e.searchSince ??= s.time;
      if (s.time - e.searchSince < 14) {
        const dt = s.time - e.searchSince;
        return { x: e.last.x + (2 + dt * .30) * Math.cos(dt * .58), y: e.last.y + (2 + dt * .30) * Math.sin(dt * .58) };
      }
    }
    if (e.kind === "intercept" && e.patrolReturn) {
      e.kind = "patrol"; e.target = null; e.patrolReturn = false;
      return engagePatrol(s, g, e);
    }
    e.returning = true;
    return returnLeg(s, g, e);
  }

  function cruiserDefense(s, g, e, bases) {
    if (g.side !== "us" || !g.armed || g.spent || e.returning || (sharedAA && e.spent)) return;
    for (const ship of bases ?? Object.values(s.bases)) {
      if (ship.side !== "jp" || ship.kind !== "cruiser") continue;
      const { id } = ship;
      if (ship.hp <= 0 || distance(e.pos, ship.pos) > cruiserAA.range || e.cruiserFire?.has(id)) continue;
      (e.cruiserFire ??= new Set()).add(id);
      const losses = Math.min(e.count, roll(s, (e.count * cruiserAA.firePerAircraft + cruiserAA.fixedFire) * ship.hp / 100));
      if (!losses) continue;
      // Flak reduces strength without cancelling the current attack order.
      applyLoss(g, e, losses);
      log(s, "us", "evCruiserAA", navalReference(s.intel.us[id]), g.name, losses);
      const contact = s.intel.jp[e.id];
      if (contact?.live) log(s, "jp", "evCruiserAA", ship.name, airReference(contact), losses);
      if (!g.count) reportFlightLoss(s, g, "jp", e);
      if (e.status !== "air") break;
    }
  }

  const climbingOnHeading = e => !e.returning && e.kind !== "transfer" && e.levelChangeAt != null &&
    e.levelTarget > flightLevel(e) && Number.isFinite(e.heading);

  // Freeze the release roster after the independent cruiser passes and
  // before air movement. A crossing during movement belongs to the next tick.
  function resolveStrikes(s, groups, bases, positions) {
    const waves = new Map(), releases = [], drops = new Map(), sinkings = new Map();
    for (const g of groups) {
      if (g.state !== "air") continue;
      for (const e of g.elements) {
        if (e.status !== "air") continue;
        cruiserDefense(s, g, e, bases);
        if (!onStrike(e) || !e.count || e.engagement || climbingOnHeading(e) || positions.has(g.id) ||
            g.order?.kind !== "attack" || g.order.coordination || g.order.target !== e.target) continue;
        const b = s.bases[e.target];
        if (!b || b.side === g.side || distance(e.pos, b.pos) > STRIKE_RANGE ||
            (!b.island && !contactFor(s, g.side, b.id)?.live) || e.route.some(p => distance(e.pos, p) > .3)) continue;
        const load = strikeLoad(g, e, b);
        if (!load || recoveryNeeded(s, g, e)) continue;
        const key = JSON.stringify([g.side, g.package ?? g.id, b.id]);
        if (!waves.has(key)) waves.set(key, { b, members: [] });
        const wave = waves.get(key);
        releases.push({ wave, index: wave.members.length });
        wave.members.push({ g, e, load });
      }
    }
    // Draw AA on the first release of each wave. Interleave hit rolls in
    // flight order, even when two members of a wave are not consecutive.
    // A lethal hit suppresses further drops, but every exposed wave still
    // receives target fire with the cruisers present before any damage.
    const remaining = new Map();
    for (const { wave, index } of releases) {
      const { b, members } = wave;
      const member = members[index];
      const aa = waveAA(s, wave, index);
      const left = remaining.get(b) ?? (b.island ? b.installations : b.hp);
      if (left <= 0) continue;
      member.strike = rollStrike(s, member.g, member.e, b, member.load, aa);
      remaining.set(b, left - member.strike.damage);
    }
    for (const { wave, index } of releases) {
      const { b, members } = wave;
      const { g, e, strike } = members[index];
      if (!strike) {
        if (!g.count) reportFlightLoss(s, g, b.side, e);
        continue;
      }
      e.route = [];
      if (!b.island) {
        e.last = copy(b.pos);
        e.searchSince = null;
      }
      airstrike(s, g, e, b, strike, sinkings);
      drops.set(e, b.pos);
    }
    return { drops, sinkings };
  }

  function advanceAir(s, g, wavePosition, combatMinutes, shared, strikes) {
    if (g.state !== "air") return;
    const target = g.order?.target;
    const loss = strikes?.sinkings.get(target);
    if (loss?.attacker === g) {
      for (const pending of loss.flights) holdStrike(s, pending, target);
      strikes.sinkings.delete(target);
    }
    for (const e of g.elements) {
      if (draftMissions && e.status === "landed" && s.bases[e.landing].kind === "carrier") {
        e.serviceRemaining = remainingService(s, s.bases[e.landing], e.serviceRemaining, STEP);
      }
      if (e.status === "landed" && s.bases[e.landing].island && s.bases[e.landing].installations > 0) {
        e.serviceRemaining = Math.max(0, e.serviceRemaining - STEP / serviceFactor(s.bases[e.landing]));
      }
      if (e.status !== "air") continue;
      if (!sharedAA) cruiserDefense(s, g, e);
      if (e.status !== "air") continue;
      const previous = e.pos;
      const flightMinutes = STEP - (combatMinutes.get(e) ?? 0);
      // In v.07 each element drifts only if already engaged on its movement turn.
      // combatEnd accounts for the time spent fighting, including the exit tick.
      const drift = configuration.rulesVersion === 5 && e.engagement;
      if (draftMissions && e.engagement && !drift) continue;
      let performance;
      if (drift) {
        e.pos = withinMap(point(e.pos.x + drift.velocity.x * STEP, e.pos.y + drift.velocity.y * STEP));
      } else if (e.engagement) {
        e.pos = { x: e.pos.x + e.engagement.velocity.x * STEP, y: e.pos.y + e.engagement.velocity.y * STEP };
      } else if (wavePosition) {
        e.pos = copy(wavePosition);
      } else if (distanceFuel) {
        checkRecovery(s, g, e);
        performance = airPerformance(s, g, e);
        if (climbingOnHeading(e)) {
          e.pos = withinMap(fromBearing(e.pos, e.heading, performance.speed * flightMinutes / 60));
        } else {
          // Finish the release leg before turning for home next tick.
          const priorFix = onStrike(e) ? strikes?.sinkings.get(e.target)?.sighting : undefined;
          const next = strikes?.drops.get(e) ?? destination(s, g, e, priorFix);
          if (next && !e.engagement) {
            performance = airPerformance(s, g, e);
            e.pos = outward(e.pos, next, performance.speed * flightMinutes / 60);
          }
        }
      } else {
        const next = destination(s, g, e);
        if (next && !e.engagement) {
          const miles = airSpeed(s, g, e) * flightMinutes / 60;
          const keepHeading = draftFlight && !e.returning && e.kind !== "transfer" &&
            e.levelChangeAt != null && e.levelTarget > flightLevel(e) && Number.isFinite(e.heading);
          e.pos = keepHeading ? withinMap(fromBearing(e.pos, e.heading, miles)) : outward(e.pos, next, miles);
        }
      }
      if (e.status !== "air") continue;
      e.motion = { x: (e.pos.x - previous.x) / STEP, y: (e.pos.y - previous.y) / STEP };
      if (Math.hypot(e.motion.x, e.motion.y) > .01) e.heading = Math.atan2(e.motion.y, e.motion.x);
      if (drift) continue;
      performance ??= currentPerformance(s, g, e);
      // The meeting can occur part-way through a tick. Holding before
      // that instant still costs a full minute rate at individual speed.
      const together = shared ? clamp(shared.minutes, 0, flightMinutes) : 0;
      const burn = (flightMinutes - together) * performance.rate +
        (together ? together * limitPerformance(performance, shared.speed).rate : 0);
      e.fuel = Math.max(0, e.fuel - burn);
      if (e.fuel <= 0) {
        if (e.engagement) continue;
        const loss = e.count;
        applyLoss(g, e, loss);
        log(s, g.side, "evFuelLoss", g.name, loss);
        if (!g.count) reportFlightLoss(s, g, undefined, e);
      }
    }
    const anyAir = g.elements.some(e => e.status === "air");
    if (anyAir) return;
    const survivors = g.elements.filter(e => e.status === "landed");
    g.transferDestination = null;
    if (distanceFuel && survivors.length) g.maxSpeed = false;
    if (!survivors.length) {
      if (coordination && (g.order?.coordination || g.order?.coordinatedWave)) g.package = null;
      g.state = "lost"; g.order = null; return;
    }
    const byBase = new Map();
    for (const e of survivors) {
      const bucket = byBase.get(e.landing) || [];
      bucket.push(e);
      byBase.set(e.landing, bucket);
    }
    const locations = [...byBase].map(([landing, elements]) => ({
      home: !draftMissions || elements.every(e => e.completedTransfer) ? landing : g.home,
      ammo: draftMissions && TYPES[g.type].fighter ? Math.min(...elements.map(e => e.ammo)) : undefined,
      landing, count: elements.reduce((n, e) => n + e.count, 0),
      serviceRemaining: Math.max(...elements.map(e => e.serviceRemaining)),
      until: Math.max(...elements.map(e => draftMissions || s.bases[landing].island
        ? s.time + e.serviceRemaining * serviceFactor(s.bases[landing])
        : e.landedAt + TYPES[g.type].service))
    })).sort((a, b) => b.count - a.count);
    const primary = locations[0];
    for (const location of locations.slice(1)) {
      const id = g.id + "d" + s.serial++;
      s.flights[id] = { ...g, id, name: { ...g.name, number: nextAircraftNumber(s.aircraftNumbers, g.side, g.name.title), diverted: true }, count: location.count, initial: location.count,
        ...(expandedMap && { lineage: { entryId: g.lineage?.entryId ?? g.id, parentId: g.id } }),
        base: location.landing, home: location.home, elements: [], order: null, state: "service", package: null,
        until: location.until, serviceRemaining: location.serviceRemaining,
        ...(location.ammo !== undefined ? { serviceAmmo: location.ammo } : {}) };
      g.count -= location.count;
      g.initial -= location.count;
    }
    g.base = primary.landing;
    g.home = primary.home;
    g.state = "service";
    if (draftMissions && TYPES[g.type].fighter) g.serviceAmmo = primary.ammo;
    g.until = primary.until;
    g.serviceRemaining = primary.serviceRemaining;
    g.order = null; g.package = null; g.elements = [];
    log(s, g.side, "evLand", g.name, s.bases[primary.landing].name);
  }

  function cancelOrder(g) {
    if (g.state === "air" || !g.order) return false;
    if (g.order.kind === "transfer") g.transferDestination = null;
    if (draftMissions) delete g.launchPriority;
    g.order = null;
    g.package = null;
    if (g.state === "launching") {
      g.state = "ready"; g.until = 0;
    }
    return true;
  }

  function score(s) {
    const carrier = b => b.hp === 0 ? 100 : (100 - b.hp) * .65 + Math.max(0, 100 - b.deck) * .18 + (!facility(s, b) ? 10 : 0);
    const fleet = side => {
      const carriers = Object.values(s.bases).filter(b => b.side === side && b.kind === "carrier");
      return carriers.reduce((total, b) => total + carrier(b), 0) / carriers.length;
    };
    const baseDamage = Math.min(28, s.bases.midway.closedTime * .36);
    const jp = Math.round(fleet("us") + baseDamage);
    const us = Math.round(fleet("jp") + Math.max(0, 20 - baseDamage));
    return { jp, us, winner: Math.abs(jp - us) < 5 ? "draw" : jp > us ? "jp" : "us" };
  }

  function tick(s) {
    if (s.phase !== "play" || (coordination && s.computerSide && s.coordinated?.some(p => p.awaiting))) return;
    const limit = timeLimit(s);
    s.time = Math.min(limit, s.time + STEP);
    const formationShips = taskForces?.advance(s);
    for (const b of Object.values(s.bases)) if (b.hp > 0) updateShadow(s, b);
    for (const b of Object.values(s.bases)) {
      if (b.island) {
        if (!facility(s, b)) b.closedTime += STEP;
        if (b.hp > 0 && b.installations > 0) {
          repairRunways(s, b);
        }
      } else if (b.hp > 0) {
        if (!formationShips?.has(b.id)) advanceBase(b, STEP);
        if (facility(s, b)) repairDeck(b);
      }
    }
    const combatMinutes = combatEnd(s);
    const groups = combatOrder(s.flights), bases = combatOrder(s.bases);
    if (sharedAA) {
      for (const g of groups) {
        if (g.order?.kind === "attack" && g.elements.length > 1) g.elements.sort(byId);
      }
    }
    detect(s, groups, bases);
    if (computer && s.computerSide && s.time >= s.nextAI) {
      computer(s, s.computerSide, groups, bases);
      s.nextAI = s.time + 4;
    }
    scheduleMidwayLaunches(s, groups);
    const readyLandings = draftMissions && landingDecks(s, groups);
    const priority = draftMissions ? groups.filter(g => g.launchPriority) : [];
    for (const g of priority) launch(s, g, readyLandings);
    for (const g of groups) {
      if (!priority.includes(g)) launch(s, g, readyLandings);
    }
    if (aircraftCapacity) forecastMidwayQueue(s, groups);
    if (distanceFuel) {
      completeFlightLevels(groups, s.time);
      updateFlightLevels(s, groups, s.time);
    } else if (draftFlight) updateFlightLevels(s, groups, s.time - STEP);
    const waves = advanceAirWaves(s);
    const strikes = sharedAA ? resolveStrikes(s, groups, bases, waves.positions) : null;
    for (const g of groups) advanceAir(s, g, waves.positions.get(g.id), combatMinutes, waves.shared?.get(g.id), strikes);
    if (draftFlight && !distanceFuel) completeFlightLevels(groups, s.time);
    for (const { key, active, carrier, hold } of waves.completed) {
      for (const g of active) {
        if (g.state === "air" && g.elements[0].status === "air") releaseAirWave(g, carrier, hold);
      }
      s.airWaves.delete(key);
    }
    if (s.taskForces) {
      for (const side of ["jp", "us"]) {
        const sunk = Object.values(s.bases).filter(b => b.side === side && b.hp <= 0).map(({ id }) => id);
        if (sunk.length) taskForces.detach(s, side, sunk);
      }
    }
    const carriers = Object.values(s.bases).filter(b => b.kind === "carrier");
    const allSunk = side => carriers.filter(b => b.side === side).every(b => b.hp <= 0);
    const usVictory = allSunk("jp");
    const jpVictory = allSunk("us") && s.bases[configuration.objectives?.airfieldVictoryTarget ?? "midway"].hp <= 0;
    if (coordination && s.coordinated?.length) updateCoordinated(s, s.time >= limit || usVictory || jpVictory);
    if (s.time >= limit || usVictory || jpVictory) {
      s.phase = "end";
      s.results = score(s);
      if (usVictory || jpVictory) {
        s.results.winner = usVictory && jpVictory ? "draw" : usVictory ? "us" : "jp";
        s.results.decidedByObjectives = true;
      }
    }
  }

  const computer = computerFactory?.({
    splitRaids, recentNavalReport, distanceFuel, interceptionFuel,
    timeLimit, RESERVE, TYPES, INTERCEPT, LAUNCH, advanceBase, assignedHome, canFollow, clamp, compatibleLandingBase,
    distance, facility, hasLandingSpace, holdingStrike, inCombat, known, landingPlan, launchCanReach, lead, log,
    navalReference, order, other, pendingStrike, reachable, retargetWave, returnWave, routeRisk, sectorPoint: placementPoint,
    setCourse, targetElement, validOrder, visualScouts, waveGroups, waveReturnGroups, draftFlight, flightEstimate,
    flightPerformance, withReserve, flightBudget, flightPlan
  });
  // END SERVER SIMULATION

  const api = { aboard, carrierCapacity, inZone, inMap, distance, other, TYPES, RADAR, MEMORY, LIMIT, DEMO_LIMIT, SCALE,
    ...(distanceFuel && { airPerformance, departureRange, aircraftCapacity, compatibleLandingBase }),
    ...(coordination && { coordination, coordinatedForecast, coordinatedMembers }),
    contactMinutes, contactFor, visibleContacts,
    MAP, ZONES, PATROL_RADIUS, runwayCount, visualScouts, installationsPercent, shipVisualRange, canShadow,
    waveReturnGroups, patrolStart, setOpeningPatrol, facility, reachable, rendezvous, getPosition, coursePlan,
    validCourses, routeRisk, strikeNeedsContact, navalStrikeUnlocked, canAttackMidway, validOrder, canFollow, inCombat,
    known, searchPreview, draftFlight, draftMissions, fighterAmmo, serviceBlocked, flightLevel, flightPerformance, navalDetectionRadius, flightRendezvous, flightEstimate, legFuel, withReserve, isWaveMember, waveGroups, returningFromStrike, isFloatplane,
    canPrioritizeLaunch, previewBoard,
    scoutSeesContact: (g, e, c) => Boolean(c?.live && !e.engagement && searchCanSee({ e, g }, c.pos)) };

  // BEGIN SERVER SIMULATION
  if (coordination) Object.assign(api, { scheduleCoordinated, resolveCoordination, coordinationStatus });
  Object.assign(api, { taskForces, create, attachRandom, nextAircraftNumber, normalizeLoadedMidway, start, deploy, restoreDeployment, tick, point, shadow,
    returnWave, airWaveRoutes, airSpeed, sectorPoint, setCourse, setCourses, order, retargetWave, cancelOrder, score, launchCanReach,
    setFlightProfile, setLaunchPriority });
  // END SERVER SIMULATION
  return api;
}

if (typeof module !== "undefined") module.exports = createMidwayEngine;
