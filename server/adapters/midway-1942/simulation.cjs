"use strict";

const assert = require("node:assert/strict");
const createMidwayEngine = require("../../../engine/modules/aeronaval/midway-engine.js");
const flightOperations = require("../../../engine/modules/aeronaval/flight-operations.js");
const formationRoute = require("../../../engine/modules/aeronaval/formation-route.js");
const { createTaskForces } = require("../../../engine/modules/aeronaval/naval-task-forces.js");
const computerFactory = require("./computer.cjs");
const content = require("./content.cjs");
const { sides, validateDefinition } = content;
const { definitionFor } = require("../../room-format.cjs");
const { loadScenarioWithAdapter, freezeData } = require("../../scenario-content.cjs");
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
  const simulation = buildSimulation(scenario);
  return { ...simulation, restore: createRecovery(scenario, simulation.engine) };
}

// Shared by the offline preview and the opt-in catalog. This constructor
// alone grants no room access. Only the pinned pair below gets a writer.
function createMapPreview(library) {
  function validateIdentity(manifest) {
    assert.ok(manifest.id === "midway-1942" && manifest.version === 6 &&
      manifest.ruleset === "aeronaval.midway" && manifest.rulesVersion === 5 &&
      manifest.map?.file === "v07/map.json" && manifest.deployment?.file === "v07/deployment/units.json",
    "Invalid Midway map preview identity");
  }
  const { scenario } = loadScenarioWithAdapter(library, "midway-1942",
    () => ({ content: { ...content, validateIdentity } }), "v07/scenario.json");
  content.validateLayout(scenario);
  validatePreviewGeometry(scenario);
  // Bind the profiles to the actual roster before computing its digest.
  const { loadCandidateProfiles } = require("../../../scripts/validate-midway-v07-profiles.cjs");
  const { flightProfiles, deckCapacity } = loadCandidateProfiles(library, scenario);
  scenario.balance.flightProfiles = flightProfiles;
  scenario.balance.surface.carrierCapacity = deckCapacity.byCarrierId;
  scenario.balance.surface.carrierCapacityUnit = deckCapacity.unit;
  freezeData(scenario);
  const simulation = buildSimulation(scenario);
  const { TYPES, MAP, ZONES } = simulation.engine;
  for (const table of [TYPES, MAP, ZONES]) freezeData(table);
  return Object.freeze({ ...simulation, scenario, definition: definitionFor(scenario) });
}

// Both definitions share units and balance data in one Library. Never
// silently change an existing reader or fall back on partial installation.
const e01Digest = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279";
const v07Digest = "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2";

function isV07Definition(scenario) {
  return scenario.manifest.rulesVersion === 5 && definitionFor(scenario).sha256 === v07Digest;
}

function createV07Simulation(library, rootDefinition) {
  assert.equal(rootDefinition.sha256, e01Digest, "Midway v.07 requires the E01 root definition");
  const { definition, ...simulation } = createMapPreview(library);
  assert.equal(definition.sha256, v07Digest, "Unexpected Midway v.07 definition");
  return { ...simulation, restore: createRecovery(simulation.scenario, simulation.engine) };
}

function validatePreviewGeometry({ map, deployment }) {
  assert.ok(map.width === 385 && map.height === 280 && map.anchor.x === 192.5 && map.anchor.y === 140 &&
    deployment.placementScale === 1.4 && deployment.openingPatrolMinutes === 15 &&
    deployment.openingPatrolRadius === 24.5, "Invalid Midway preview extent or patrol");
  const lane = n => Number.isFinite(n) && n >= 0 && n <= 1;
  for (const side of sides) {
    const zone = map.zones[side];
    assert.ok(zone.axisDegrees === (side === "jp" ? 180 : 0) && zone.halfDegrees === 45 &&
      zone.inner === 91 && zone.outer === 161, "Invalid Midway preview sector for " + side);
    const fleet = deployment.surface.filter(ship => ship.side === side && ship.id !== "midway");
    const plans = deployment.aiFormations?.[side];
    assert.ok(fleet.length === (side === "jp" ? 6 : 3) &&
      Array.isArray(plans) && plans.length === (side === "jp" ? 4 : 3) &&
      new Set(plans.map(plan => plan.id)).size === plans.length &&
      plans.every(plan => typeof plan.id === "string" && Array.isArray(plan.lanes) &&
        plan.lanes.length === fleet.length && plan.lanes.every(lane)), "Invalid AI formations for " + side);
  }
  const inSector = (side, fraction, range) => sides.includes(side) && lane(fraction) &&
    Number.isFinite(range) && range >= map.zones[side].inner && range <= map.zones[side].outer;
  for (const ship of deployment.surface) {
    if (ship.id === "midway") {
      assert.deepEqual(ship.fixed, map.anchor, "Midway must be at the map anchor");
      continue;
    }
    assert.ok(!ship.fixed && inSector(ship.side, ship.start?.fraction, ship.start?.range) &&
      (!ship.demo || inSector(ship.side, ship.start.fraction, ship.demo.range)),
    "Outside Midway deployment sector: " + ship.id);
  }
  assert.deepEqual(deployment.groups.filter(g => g.openingPatrol).map(g => g.id).sort(),
    ["midway-pby-1", "midway-pby-2"], "Invalid opening patrol roster");
  assert.deepEqual(deployment.groups.filter(g => g.openingSearch).map(g => g.id),
    ["tone-e13a-2"], "Invalid opening search roster");
  for (const { id, draftName, firstLaunchAt, openingPatrol, openingSearch } of deployment.groups) {
    const { designation, section, qualifier } = draftName ?? {};
    assert.ok(typeof designation === "string" && designation.trim().length > 0 &&
      (section === undefined || (Number.isSafeInteger(section) && section > 0)) &&
      (qualifier === undefined || ["squadronReconDetachment", "squadronDetachment"].includes(qualifier)),
    "Invalid Midway preview historical air group name: " + id);
    if (openingPatrol !== undefined) assert.ok(openingPatrol?.side === "jp" && lane(openingPatrol.fraction),
      "Invalid opening patrol: " + id);
    if (openingSearch !== undefined) assert.ok(firstLaunchAt === 30 && openingSearch?.side === "us" &&
      inSector(openingSearch.side, openingSearch.fraction, openingSearch.range), "Invalid opening search: " + id);
  }
}

function buildSimulation(scenario) {
  const { units, deployment, balance, map, objectives } = scenario;
  const { rulesVersion } = scenario.manifest;
  assert.equal(deployment.schemaVersion, 1, "Unsupported Midway deployment schema");
  assert.equal(balance.schemaVersion, 1, "Unsupported Midway balance schema");
  assert.equal(balance.surface.carrierCapacityUnit, rulesVersion === 5 ? "aircraft" : undefined,
    "Carrier capacity unit does not match the Midway rules");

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
      if (rulesVersion === 5) {
        const groups = deployment.groups.filter(g => g.base === entry.id);
        for (const field of ["count", "demoCount"]) {
          assert.ok(groups.reduce((sum, g) => sum + (g[field] ?? 0), 0) <= capacity,
            "Overloaded " + entry.id + " in " + field);
        }
      }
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

  const serverTypes = {};
  const clientTypes = {};
  for (const [id, unit] of Object.entries(units)) {
    if (unit.kind !== "aircraft") continue;
    const { key, label, role, speed, sea, air, fuel, service, capabilities } = unit;
    const { defense, fighter, strike, land } = balance.aircraft[id] ?? {};
    assert.ok(Number.isFinite(defense) && defense >= 0 && defense <= 1, "Invalid defense for " + id);
    const { scout, recovery, carrierOperations, shoreCarrierTransfer } = capabilities;
    const publicType = { label, role, speed, sea, air, fuel, service, scout, recovery, carrierOperations, shoreCarrierTransfer };
    if (rulesVersion === 5) {
      const { cruiseKnots, maxKnots, fuelNm } = balance.flightProfiles[id];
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
    clientTypes[key] = rulesVersion === 5 && publicType.fighter
      ? { ...publicType, fighterAmmoMinutes: balance.airCombat.fighterAmmoMinutes } : publicType;
    serverTypes[key] = { ...publicType, ...coefficients };
  }

  const { carrierCapacity, shipVisualRange, cruiserVisualRange, landBase } = balance.surface;
  const { initialInstallations, runwayThreshold, runwayLaunchInterval } = landBase;
  if (rulesVersion === 5) {
    assert.ok(Number.isFinite(runwayLaunchInterval) && runwayLaunchInterval > 0,
      "Invalid Midway coordinated departure interval");
  }
  const openingPatrol = deployment.groups.find(group => group.openingPatrol);
  const patrol = openingPatrol
    ? { type: units[openingPatrol.typeId].key, elapsed: deployment.openingPatrolMinutes }
    : { type: null, elapsed: 0 };
  assert.ok(Number.isFinite(patrol.elapsed) && patrol.elapsed >= 0, "Invalid opening patrol time");
  if (rulesVersion === 5) patrol.radius = deployment.openingPatrolRadius;
  const { airCombat } = balance;
  if (rulesVersion === 3 || rulesVersion === 5) {
    assert.ok(Number.isInteger(airCombat?.fighterAmmoMinutes) && airCombat.fighterAmmoMinutes > 0,
      "Midway mission rules require positive fighter ammunition");
    const factor = airCombat.scoutMatchups?.zero?.pby;
    const cap = airCombat.scoutLossCaps?.zero?.pby;
    assert.ok([factor, cap].every(value => Number.isFinite(value) && value >= 0 && value <= 1),
      "Midway mission rules require a valid Zero versus Catalina factor and cap");
  }
  const clientConfig = {
    ...(balance.contactMemoryMinutes && { contactMemoryMinutes: balance.contactMemoryMinutes }),
    ...(rulesVersion > 1 ? { rulesVersion } : {}),
    objectives: { fullMinutes: objectives.fullMinutes, demoMinutes: objectives.demoMinutes },
    map: {
      dimensions: { width: map.width, height: map.height },
      ...(rulesVersion === 5 && { placementScale: deployment.placementScale }),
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
    surface: { carrierCapacity, ...(rulesVersion === 5 && { carrierCapacityUnit: balance.surface.carrierCapacityUnit }),
      shipVisualRange, cruiserVisualRange, landBase: { initialInstallations, runwayThreshold,
        ...(rulesVersion === 5 && { runwayLaunchInterval }) } }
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
    configuration: { rulesVersion: scenario.manifest.rulesVersion, map: clientConfig.map, navalReturnPoints, objectives, types: serverTypes,
      contactMemoryMinutes: balance.contactMemoryMinutes, surface: balance.surface, airCombat: balance.airCombat, patrol } });
  // Only the client gets the validated presentation layers. Keep the engine
  // map and the original definition (including an absent chart) intact.
  if (map.chart) clientConfig.map = { ...clientConfig.map, chart: map.chart };
  if (scenario.mapRepresentation !== undefined) clientConfig.mapRepresentation = scenario.mapRepresentation;
  if (scenario.mapSymbolSizes) clientConfig.mapSymbolSizes = scenario.mapSymbolSizes;
  // Contacts are public symbols. Never derive them from a hidden ship.
  if (scenario.colors) {
    clientConfig.colors = scenario.colors;
    clientConfig.surfacePalettes = scenario.colors.contacts;
  }
  if (scenario.unitColors) clientConfig.unitColors = scenario.unitColors;

  return {
    engine,
    sides, modes: scenario.manifest.modes,
    clientScript: "const MidwayUnitConfiguration = " + JSON.stringify(clientConfig) + ";\n"
  };
}

module.exports = { createSimulation, createMapPreview, createV07Simulation, isV07Definition };
