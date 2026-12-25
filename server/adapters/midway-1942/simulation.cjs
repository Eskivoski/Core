"use strict";

const assert = require("node:assert/strict");
const createMidwayEngine = require("../../../engine/modules/aeronaval/midway-engine.js");
const flightOperations = require("../../../engine/modules/aeronaval/flight-operations.js");
const formationRoute = require("../../../engine/modules/aeronaval/formation-route.js");
const { createTaskForces } = require("../../../engine/modules/aeronaval/naval-task-forces.js");
const computerFactory = require("./computer.cjs");
const { sides, validateDefinition } = require("./content.cjs");
const { createRecovery } = require("./recovery.cjs");

// Match the two rosters selected by engine.create. Victory and scoring both
// require nonempty carrier fleets, even when the opponent is a human.
function validateRoster(deployment, units, surface, demo) {
  const mode = demo ? "demo" : "full (AI/PvP)";
  const fleet = deployment.surface.filter(entry => !demo || entry.demo);
  const midway = surface.get("midway");
  assert.ok(fleet.includes(midway) && midway.side === "us" && midway.fixed &&
    units[midway.typeId].kind === "island",
    `Midway ${mode} requires the fixed US island 'midway'`);
  for (const entry of fleet) {
    const position = entry.fixed
      ? [entry.fixed.x, entry.fixed.y]
      : [entry.start?.fraction, demo ? entry.demo.range : entry.start?.range];
    assert.ok(position.every(Number.isFinite), `Invalid Midway ${mode} position for ${entry.id}`);
  }
  for (const side of sides) {
    assert.ok(fleet.some(entry => entry.side === side && units[entry.typeId].kind === "carrier"),
      `Midway ${mode} requires a carrier for ${side}`);
    assert.ok(deployment.groups.some(group => (!demo || group.demoCount !== undefined) &&
      surface.get(group.base).side === side), `Midway ${mode} requires an aircraft group for ${side}`);
  }
}

function createSimulation(scenario) {
  validateDefinition(scenario);
  const { units, deployment, balance, map, objectives } = scenario;
  assert.equal(deployment.schemaVersion, 1, "Unsupported Midway deployment schema");
  assert.equal(balance.schemaVersion, 1, "Unsupported Midway balance schema");

  const capacityUnit = balance.surface.carrierCapacityUnit;
  assert.ok(capacityUnit === undefined || (capacityUnit === "aircraft" && scenario.manifest.rulesVersion === 4),
    "Unsupported Midway carrier capacity unit");
  const surface = new Map(deployment.surface.map(entry => [entry.id, entry]));
  assert.equal(surface.size, deployment.surface.length, "Duplicate Midway surface instance ID");
  assert.equal(new Set(deployment.groups.map(entry => entry.id)).size, deployment.groups.length,
    "Duplicate Midway aircraft group ID");
  for (const entry of deployment.surface) {
    const type = units[entry.typeId];
    assert.ok(sides.includes(entry.side), "Invalid Midway side for " + entry.id);
    assert.ok(type && type.kind !== "aircraft", "Invalid surface type for " + entry.id);
    if (type.kind === "carrier") {
      const capacity = balance.surface.carrierCapacity[entry.id];
      assert.ok(Number.isInteger(capacity) && capacity >= 0, "Invalid deck capacity for " + entry.id);
    }
  }
  for (const entry of deployment.groups) {
    const base = surface.get(entry.base);
    assert.ok(units[entry.typeId]?.kind === "aircraft" && base, "Invalid aircraft type or base for " + entry.id);
    assert.ok(Number.isInteger(entry.count) && entry.count > 0, "Invalid aircraft count for " + entry.id);
    if (entry.demoCount !== undefined) {
      assert.ok(base.demo && Number.isInteger(entry.demoCount) && entry.demoCount > 0,
        "Invalid demo base or count for " + entry.id);
    }
  }

  assert.ok(Number.isFinite(balance.surface.initialHull) && balance.surface.initialHull > 0,
    "Midway requires positive initial hull points");
  validateRoster(deployment, units, surface, false);
  validateRoster(deployment, units, surface, true);
  if (capacityUnit === "aircraft") {
    for (const ship of surface.values()) {
      if (units[ship.typeId].kind !== "carrier") continue;
      const limit = balance.surface.carrierCapacity[ship.id];
      const groups = deployment.groups.filter(group => group.base === ship.id);
      for (const key of ["count", "demoCount"]) {
        const parked = groups.reduce((total, g) => total + (g[key] ?? 0), 0);
        assert.ok(Number.isSafeInteger(limit) && limit >= parked, "Overloaded " + ship.id + " in " + key);
      }
    }
  }

  // Phase 2 rooms used rules 4 before the flight table was added. Keep their
  // resolved definition and minute-based fuel intact when reopening them.
  const distanceFuel = scenario.manifest.rulesVersion === 4 && Object.hasOwn(balance, "flightProfiles");
  const { coordinatedStrike } = balance;
  if (coordinatedStrike !== undefined) {
    assert.ok(distanceFuel && capacityUnit === "aircraft" && coordinatedStrike?.waitMinutes === 5 &&
      Number.isFinite(balance.surface.landBase.runwayLaunchInterval) && balance.surface.landBase.runwayLaunchInterval > 0,
      "Invalid coordinated strike configuration");
  }
  const serverTypes = {};
  const clientTypes = {};
  for (const [id, unit] of Object.entries(units)) {
    if (unit.kind !== "aircraft") continue;
    const { key, label, role, speed, sea, air, fuel, service, capabilities } = unit;
    const { defense, fighter, strike, land } = balance.aircraft[id] ?? {};
    assert.ok(Number.isFinite(defense) && defense >= 0 && defense <= 1, "Invalid defense for " + id);
    const { scout, recovery, carrierOperations, shoreCarrierTransfer } = capabilities;
    const publicType = { label, role, speed, sea, air, fuel, service, scout, recovery, carrierOperations, shoreCarrierTransfer };
    if (distanceFuel) {
      const { cruiseKnots, maxKnots, fuelNm } = balance.flightProfiles?.[id] ?? {};
      assert.ok([cruiseKnots, maxKnots, fuelNm].every(n => Number.isFinite(n) && n > 0) &&
        cruiseKnots <= maxKnots, "Invalid or missing flight profile for " + id);
      Object.assign(publicType, { cruise: cruiseKnots, speed: maxKnots, fuel: fuelNm });
    }
    const coefficients = { defense };
    for (const [field, value] of Object.entries({ fighter, strike, land })) {
      if (!capabilities[field] && value === undefined) continue;
      assert.ok(capabilities[field] && Number.isFinite(value) && value >= 0,
        "Invalid " + field + " coefficient for " + id);
      coefficients[field] = value;
      publicType[field] = value > 0;
    }
    assert.ok(!Object.hasOwn(serverTypes, key), "Duplicate aircraft runtime key: " + key);
    clientTypes[key] = publicType;
    serverTypes[key] = { ...publicType, ...coefficients };
  }

  const { carrierCapacity, shipVisualRange, cruiserVisualRange, landBase } = balance.surface;
  const { initialInstallations, runwayThreshold } = landBase;
  const openingPatrol = deployment.groups.find(group => group.openingPatrol);
  const patrol = openingPatrol
    ? { type: units[openingPatrol.typeId].key, elapsed: deployment.openingPatrolMinutes }
    : { type: null, elapsed: 0 };
  assert.ok(Number.isFinite(patrol.elapsed) && patrol.elapsed >= 0, "Invalid opening patrol time");
  const { rulesVersion } = scenario.manifest;
  const { airCombat } = balance;
  if (rulesVersion === 3 || rulesVersion === 4) {
    assert.ok(Number.isInteger(airCombat?.fighterAmmoMinutes) && airCombat.fighterAmmoMinutes > 0,
      "Midway mission rules require positive fighter ammunition");
    const factor = airCombat.scoutMatchups?.zero?.pby;
    const cap = airCombat.scoutLossCaps?.zero?.pby;
    assert.ok([factor, cap].every(value => Number.isFinite(value) && value >= 0 && value <= 1),
      "Midway mission rules require a valid Zero versus Catalina factor and cap");
  }
  const { japaneseAI } = balance;
  if (japaneseAI !== undefined) {
    assert.ok(distanceFuel && capacityUnit === "aircraft" && japaneseAI &&
      [japaneseAI.openingMinutes, japaneseAI.openingGroupLimit, japaneseAI.navalReportMinutes]
        .every(value => Number.isSafeInteger(value) && value > 0),
      "Invalid Midway computer strike policy");
    const roles = japaneseAI.midwayStrikeByOrigin;
    const carriers = deployment.surface.filter(b => b.side === "jp" && units[b.typeId].kind === "carrier");
    assert.ok(roles && Object.keys(roles).length === carriers.length && carriers.every(b =>
      Object.hasOwn(roles, b.id) && ["val", "kate"].includes(roles[b.id]) &&
      deployment.groups.some(g => g.base === b.id && units[g.typeId].key === roles[b.id])),
      "Missing or invalid Japanese carrier assignment");
  }
  const clientConfig = {
    ...(japaneseAI && { japaneseReserveHelp: true }),
    ...(coordinatedStrike && { coordinatedStrike }),
    ...(distanceFuel && { distanceFuel, airCombat: { fighterAmmoMinutes: airCombat.fighterAmmoMinutes } }),
    ...(balance.contactMemoryMinutes && { contactMemoryMinutes: balance.contactMemoryMinutes }),
    ...(rulesVersion > 1 ? { rulesVersion } : {}),
    objectives: { fullMinutes: objectives.fullMinutes, demoMinutes: objectives.demoMinutes },
    map: {
      dimensions: { width: map.width, height: map.height },
      anchor: { x: map.anchor.x, y: map.anchor.y },
      zones: Object.fromEntries(Object.entries(map.zones).map(([side, zone]) => [side, {
        axis: zone.axisDegrees * Math.PI / 180,
        half: zone.halfDegrees * Math.PI / 180,
        inner: zone.inner,
        outer: zone.outer
      }]))
    },
    patrol,
    types: clientTypes,
    surface: { carrierCapacity, ...(capacityUnit && { carrierCapacityUnit: capacityUnit }), shipVisualRange, cruiserVisualRange, landBase: { initialInstallations, runwayThreshold,
      ...(coordinatedStrike && { runwayLaunchInterval: landBase.runwayLaunchInterval }) } }
  };
  const navalReturnPoints = map.navalReturnPoints ?? {};
  assert.equal(Object.getPrototypeOf(navalReturnPoints), Object.prototype, "Invalid naval return points");
  for (const [side, pos] of Object.entries(navalReturnPoints)) {
    assert.ok(sides.includes(side) && Number.isFinite(pos?.x) && Number.isFinite(pos?.y) &&
      pos.x >= 0 && pos.x <= map.width && pos.y >= 0 && pos.y <= map.height,
    "Invalid naval return point for " + side);
  }
  const engine = createMidwayEngine({ units, deployment, computerFactory, flightOperations, formationRoute,
    createTaskForces: options => createTaskForces({ ...options,
      navalPriority: id => scenario.navalVisuals?.get(id)?.priority }),
    configuration: { japaneseAI, coordinatedStrike, distanceFuel, rulesVersion: scenario.manifest.rulesVersion, map: clientConfig.map, navalReturnPoints, objectives, types: serverTypes,
      contactMemoryMinutes: balance.contactMemoryMinutes, surface: balance.surface, airCombat: balance.airCombat, patrol } });
  // Only the client gets the validated presentation layers. Keep the engine
  // map and the original definition (including an absent chart) intact.
  if (map.chart) clientConfig.map = { ...clientConfig.map, chart: map.chart };
  if (scenario.mapRepresentation !== undefined) clientConfig.mapRepresentation = scenario.mapRepresentation;
  if (scenario.mapSymbolSizes) clientConfig.mapSymbolSizes = scenario.mapSymbolSizes;
  // Share the two surface palettes without exposing any deployment entries.
  const palettes = {};
  for (const { id, side } of deployment.surface) {
    const profile = scenario.counters?.get(id)?.profile;
    if (profile && id !== "midway") palettes[side] ??= { face: profile.face, ink: profile.ink };
  }
  if (Object.keys(palettes).length) clientConfig.surfacePalettes = palettes;
  if (scenario.historicalInset !== undefined) clientConfig.historicalInset = scenario.historicalInset;

  return {
    engine,
    sides, modes: scenario.manifest.modes,
    restore: createRecovery(scenario, engine),
    clientScript: "const MidwayUnitConfiguration = " + JSON.stringify(clientConfig) + ";\n"
  };
}

module.exports = { createSimulation };
