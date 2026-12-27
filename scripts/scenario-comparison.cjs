"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const assets = ["deployment", "balance", "map", "objectives"];
const rosters = ["surface", "groups"];
const pointer = parts => "/" + parts.map(part => part.replaceAll("~", "~0").replaceAll("/", "~1")).join("/");

function comparisonAdapter(identity, enableHistoricalPilot) {
  if (enableHistoricalPilot === true) {
    return selectAdapter(identity, { enableHistoricalPilot: true });
  }
  if (identity.ruleset !== "aeronaval.midway") {
    throw new Error("Unsupported ruleset or version: E03 supports aeronaval.midway v1.");
  }
  return selectAdapter(identity);
}

function canonical(data) {
  return JSON.parse(JSON.stringify(data, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  }));
}

function load(library, scenarioId, { enableHistoricalPilot } = {}) {
  let root;
  try {
    root = fs.realpathSync(library);
    // Use the same reader, production selector, simulation validation and fingerprint as E01.
    const { scenario, adapter } = loadScenarioWithAdapter(root, scenarioId,
      identity => comparisonAdapter(identity, enableHistoricalPilot));
    const { engine, modes, sides } = adapter.createSimulation(scenario);
    const { version, ruleset, rulesVersion } = scenario.manifest;
    const metadata = { scenarioId, version, ruleset, rulesVersion, definition: definitionFor(scenario) };
    const initial = {};
    // The local air pilot validates and resolves all assignments in createSimulation.
    // Only Midway generates additional rosters for each mode and host side.
    if (ruleset === "air.sector") {
      const { rounds } = scenario.objectives;
      const { pointsPerRound } = scenario.balance;
      metadata.scoring = { rounds, pointsPerRound, maximumPoints: rounds * pointsPerRound };
      return { scenario, initial, metadata };
    }
    for (const mode of modes) {
      initial[mode] = Object.fromEntries(sides.map(human => {
        const computerSide = mode === "pvp" ? null : engine.other(human);
        const { bases, flights } = engine.create({ human, computerSide, demo: mode === "demo" });
        return [human, { bases, flights }];
      }));
    }
    return { scenario, initial, metadata };
  } catch (error) {
    return { error: { scenarioId, ...diagnostic(error, root) } };
  }
}

function diagnostic(error, root) {
  if (error.path || error.syscall || error.code === "ERR_ACCESS_DENIED") {
    const relative = root && error.path ? path.relative(root, error.path) : "";
    const file = relative && relative !== ".." && !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative) ? relative.split(path.sep).join("/") : ".";
    const code = error.code === "ENOENT" ? "missing-file" : "read-error";
    return { code, file, message: "Check the Library root and its referenced files." };
  }
  if (error instanceof SyntaxError) {
    return { code: "invalid-json", message: "Check the scenario's JSON files and unit catalog." };
  }
  const message = error.message.split("\n", 1)[0].replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
  const code = message.startsWith("Unsupported ruleset or version:") ? "unsupported-rules" : "invalid-content";
  return { code, message };
}

function normalizeNamespace(before, after, identityChanges) {
  const oldId = before.manifest.id;
  const newId = after.manifest.id;
  if (oldId === newId) return after;

  identityChanges.push({ path: "/manifest/id", before: oldId, after: newId });
  const normalized = { ...after, manifest: { ...after.manifest, id: oldId } };
  for (const key of assets) {
    const oldAssetId = before.manifest[key].id;
    const newAssetId = after.manifest[key].id;
    // The reader verifies both asset IDs. E02 preserves the whole suffix, including the leading dot.
    if (newAssetId !== newId + oldAssetId.slice(oldId.length)) continue;
    identityChanges.push({ path: `/manifest/${key}/id`, before: oldAssetId, after: newAssetId });
    identityChanges.push({ path: `/${key}/id`, before: oldAssetId, after: newAssetId });
    normalized.manifest[key] = { ...after.manifest[key], id: oldAssetId };
    normalized[key] = { ...after[key], id: oldAssetId };
  }
  if (after.colors) normalized.colors = { ...after.colors, scenarioId: oldId };
  return normalized;
}

function trace(scenario) {
  const scenarioId = scenario.manifest.id;
  return new Map([...scenario.elements].map(([qualifiedId, typeId]) => {
    const instanceId = qualifiedId.slice(`${scenarioId}.instance.`.length);
    const { key, kind } = scenario.units[typeId];
    const silhouetteKey = scenario.manifest.ruleset === "air.sector" ? typeId : kind === "island" ? "island" : key;
    return [instanceId, { scenarioId, typeId, qualifiedId, silhouetteKey }];
  }));
}

// Keep ordered lists in the Core fingerprint. Match their contents by stable ID
// in the report so moving one entry does not change all its neighbours.
function indexLists(data, lists, order) {
  const indexed = { ...data };
  for (const list of lists) {
    order[list] = data[list].map(entry => entry.id);
    indexed[list] = Object.fromEntries(data[list].map(entry => [entry.id, entry]));
  }
  return indexed;
}

function comparedData({ manifest, deployment, elements, counters, ...resolved }, initial) {
  const air = manifest.ruleset === "air.sector";
  const deploymentOrder = {};
  const mapOrder = {};
  const definition = { ...resolved, manifest, counters: Object.fromEntries(counters),
    deployment: indexLists(deployment, air ? ["aircraft"] : rosters, deploymentOrder) };
  if (air) definition.map = indexLists(resolved.map, ["bases", "sectors"], mapOrder);
  return canonical({ definition, deploymentOrder, mapOrder, initial });
}

// Match fields understood by the production Midway reader, adapter or client.
// Keep unknown fields in the diff even when they accompany classified changes.
const definitionCategories = {
  manifest: {
    metadata: [/^\/(?:version|schemaVersion)$/],
    rules: [/^\/(?:ruleset|rulesVersion|modes)$/],
    references: [/^\/(?:deployment|balance|map|objectives)\/(?:id|file)$/]
  },
  deployment: {
    deployment: [
      /^\/openingPatrolMinutes$/,
      /^\/surface\/[^/]+\/(?:id|demo|(?:start|demo)\/(?:fraction|range)|fixed\/(?:x|y))$/,
      /^\/groups\/[^/]+\/(?:id|count|demoCount|firstLaunchAt|openingSearch\/(?:side|fraction|range)|openingPatrol\/(?:side|fraction))$/
    ],
    "affiliation-assignment": [/^\/(?:surface|groups)\/[^/]+\/(?:side|base|historical\/(?:affiliation|formation))$/],
    catalog: [/^\/(?:surface|groups)\/[^/]+\/typeId$/, /^\/unitOverrides\/[^/]+\/(?:speed|sea|air|fuel|service)$/],
    representation: [/^\/(?:surface|groups)\/[^/]+\/historical\/(?:designation|profileId)$/,
      /^\/groups\/[^/]+\/draftName\/(?:designation|section)$/]
  },
  units: {
    catalog: [
      /^\/[^/]+\/(?:key|kind|speed|sea|air|fuel|service)$/,
      /^\/[^/]+\/capabilities\/(?:fighter|strike|land|scout|recovery|carrierOperations|shoreCarrierTransfer)$/
    ],
    representation: [/^\/[^/]+\/(?:label|shortLabel|role|groupRole)$/]
  },
  artwork: { representation: [/^\/[^/]+$/] },
  counters: {
    catalog: [/^\/[^/]+\/typeId$/],
    representation: [/^\/[^/]+\/(?:key|designation|profile\/(?:id|face|ink))$/],
    "affiliation-assignment": [/^\/[^/]+\/(?:affiliation|formation|origin)$/]
  },
  objectives: { objectives: [/^\/(?:fullMinutes|demoMinutes|airfieldVictoryTarget)$/] },
  balance: {
    balance: [
      /^\/aircraft\/[^/]+\/(?:defense|fighter|strike|land)$/,
      /^\/surface\/(?:initialHull|initialDeck|shipVisualRange|cruiserVisualRange|carrierCapacity\/[^/]+)$/,
      /^\/surface\/cruiserAA\/(?:range|firePerAircraft|fixedFire|escortRange|escortFire)$/,
      /^\/surface\/landBase\/(?:initialInstallations|damagePerHit|runways|runwayDamage|runwayThreshold|legacySpeed)$/,
      /^\/surface\/landBase\/(?:runwayRepairDelay|runwayRepairRate|runwayLaunchInterval)$/,
      /^\/airCombat\/(?:scoutInterceptionFactor|scoutMatchups\/[^/]+\/[^/]+)$/
    ]
  },
  map: {
    chart: [/^\/chart(?:\/|$)/, /^\/(?:width|height|anchor\/(?:x|y)|zones\/(?:jp|us)\/(?:axisDegrees|halfDegrees|inner|outer))$/]
  }
};

const airCategories = {
  manifest: definitionCategories.manifest,
  counters: definitionCategories.counters,
  objectives: { objectives: [/^\/rounds$/] },
  balance: { scoring: [/^\/pointsPerRound$/] },
  map: {
    bases: [/^\/bases\/[^/]+\/(?:id|label|side|lat|lon)$/],
    sectors: [/^\/sectors\/[^/]+\/(?:id|label|lat|lon)$/]
  },
  deployment: {
    composition: [/^\/aircraft\/[^/]+\/(?:id|typeId)$/],
    "affiliation-assignment": [/^\/aircraft\/[^/]+\/(?:side|base|historical\/affiliation)$/],
    representation: [/^\/aircraft\/[^/]+\/historical\/(?:designation|profileId)$/]
  },
  units: {
    catalog: [/^\/[^/]+\/(?:key|kind|capabilities(?:\/commit)?)$/],
    representation: [/^\/[^/]+\/label$/]
  },
  artwork: { representation: [/^\/[^/]+\/(?:viewBox|paths)$/] }
};

function categoryFor([scope, section, ...fields], air) {
  if (scope === "deploymentOrder" || scope === "mapOrder") return air ? "order" : "deployment";
  if (scope === "initial") {
    const [, , , field] = fields;
    return ["side", "base", "home", "origin"].includes(field) ? "affiliation-assignment" : "deployment";
  }
  if (scope === "definition") {
    if (section === "colors" || section === "unitColors") return "representation";
    const [field] = fields;
    if (assets.includes(section) && fields.length === 1) {
      if (field === "id") return "references";
      if (field === "schemaVersion") return "metadata";
    }
    const categories = air ? airCategories : definitionCategories;
    const rules = Object.hasOwn(categories, section) ? categories[section] : {};
    const location = pointer(fields);
    const match = Object.entries(rules).find(([, patterns]) => patterns.some(pattern => pattern.test(location)));
    if (match) return match[0];
  }
  return "unclassified";
}

function differences(before, after, parts, changes, air) {
  if (isDeepStrictEqual(before, after)) return;
  const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
  const location = pointer(parts);
  const chartPresence = location === "/definition/map/chart" && (before === undefined || after === undefined);
  if (!chartPresence && (before === undefined || record(before)) && (after === undefined || record(after))) {
    const keys = [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])].sort();
    if (keys.length) {
      for (const key of keys) {
        differences(before && Object.hasOwn(before, key) ? before[key] : undefined,
          after && Object.hasOwn(after, key) ? after[key] : undefined, [...parts, key], changes, air);
      }
      return;
    }
  }
  const category = categoryFor(parts, air);
  changes.push({ category, path: location, ...(before !== undefined && { before }), ...(after !== undefined && { after }) });
}

function compare(before, after) {
  const { ruleset, rulesVersion } = before.metadata;
  if (ruleset !== after.metadata.ruleset || rulesVersion !== after.metadata.rulesVersion) {
    return { schemaVersion: 1, ok: false, error: {
      code: "incompatible-rules", message: "Both scenarios must use the same ruleset and rules version."
    } };
  }
  const identityChanges = [];
  const normalized = normalizeNamespace(before.scenario, after.scenario, identityChanges);
  const changes = [];
  differences(comparedData(before.scenario, before.initial), comparedData(normalized, after.initial), [], changes,
    ruleset === "air.sector");

  const left = trace(before.scenario);
  const right = trace(after.scenario);
  const instances = [...new Set([...left.keys(), ...right.keys()])].sort().map(instanceId => ({
    instanceId, before: left.get(instanceId) ?? null, after: right.get(instanceId) ?? null
  }));

  // A new fingerprint input must never yield a claim of equivalence just because
  // the comparison has no field for it yet.
  const normalizedHash = definitionFor(normalized).sha256;
  if (!changes.length && before.metadata.definition.sha256 !== normalizedHash) {
    changes.push({ category: "unclassified", path: "/definitionFingerprint", before: before.metadata.definition.sha256,
      after: normalizedHash });
  }
  const result = changes.length ? "changed" : identityChanges.length ? "identity-only" : "identical";
  return { schemaVersion: 1, ok: true, result, before: before.metadata, after: after.metadata,
    identityChanges, instances, changes };
}

module.exports = { compare, load };
