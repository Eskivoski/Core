"use strict";

const fs = require("node:fs");
const { isUtf8 } = require("node:buffer");
const { isDeepStrictEqual } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { resolveRoles } = require("../server/scenario-roles.cjs");
const { locations, inventory, readData, writeCopy } = require("./design-copy-files.cjs");
const { midway, air, parseProposal, revise } = require("./design-proposal.cjs");
const { editFiles } = require("./design-copy-json.cjs");

const usage = "node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY [--single-scenario SCENARIO_ID]";
const choose = identity => selectAdapter(identity, { enableHistoricalPilot: identity.id === air });
const fingerprint = scenario => definitionFor(scenario).sha256;

function utf8(bytes, file) {
  if (!isUtf8(bytes)) throw new Error("Expected UTF-8: " + file);
  return bytes.toString("utf8");
}

// Midway extracts a path even from a document containing other markup. Only
// carry static Library silhouettes, including the scout circles and titles.
function checkSilhouette(text, key) {
  const attribute = /\s+(?:xmlns|width|height|viewBox|role|aria-labelledby|id|fill|stroke|stroke-width|fill-rule|d|cx|cy|r)\s*=\s*(?:"[^"<>&()]*"|'[^'<>&()]*')/g;
  const tags = text.replace(attribute, "");
  if (!/^\s*<svg\s*>/.test(tags) || !/<\/svg>\s*$/.test(tags) ||
      tags.replace(/<\/?(?:svg|title|path|circle)\s*\/?>/g, "").includes("<")) {
    throw new Error("Expected a static silhouette: " + key);
  }
}

// Resolve the selected deployments before loading Core. In particular, do not let
// an unrestricted Midway silhouette reference select an arbitrary file.
function designFiles(root, entries, ids) {
  const files = new Map();
  const manifests = new Map();
  const used = new Set();
  const catalog = new Map();
  const registry = new Set();
  function include(key) {
    const bytes = readData(root, entries, key);
    files.set(key, bytes);
    return utf8(bytes, key);
  }
  function silhouette(key) {
    const bytes = readData(root, entries, key);
    checkSilhouette(utf8(bytes, key), key);
    return [key, bytes];
  }

  const visual = JSON.parse(include("units/visual-profiles.json"));
  const overrideSources = new Set();
  for (const id of ids) {
    const prefix = "scenarios/" + id + "/";
    const key = prefix + "scenario.json";
    const bytes = readData(root, entries, key);
    const manifest = JSON.parse(utf8(bytes, key));
    if (manifest.id !== id) throw new Error("Expected scenario " + id);
    manifests.set(key, bytes);
    for (const asset of ["deployment/roles.json", "map-representation.json", "colors.json"]) {
      if (entries.has(prefix + asset)) include(prefix + asset);
    }
    for (const field of ["deployment", "balance", "map", "objectives"]) {
      const file = manifest[field]?.file;
      if (typeof file !== "string" || !/^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.json$/.test(file)) {
        throw new Error("Invalid " + field + " reference for " + id);
      }
      const asset = JSON.parse(include(prefix + file));
      if (field === "deployment") {
        for (const unit of choose(manifest).content.instances(asset)) {
          used.add(unit.typeId);
          if (visual.schemaVersion === 2 && unit.historical?.profileId) {
            overrideSources.add(visual.profiles[unit.historical.profileId]);
          }
        }
      }
    }
  }

  if (entries.has("units/roles.json")) include("units/roles.json");
  for (const key of entries.keys()) {
    if (!/^units\/[^/]+\/[^/]+\.json$/.test(key)) continue;
    const bytes = readData(root, entries, key);
    const unit = JSON.parse(utf8(bytes, key));
    registry.add(unit.id);
    if (overrideSources.has(unit.id)) files.set(key, bytes);
    if (!used.has(unit.id)) continue;
    if (!/^units\/[a-z0-9-]+\/[\w-]+\.json$/.test(key) || typeof unit.silhouette !== "string" ||
        !/^units\/[a-z0-9-]+\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.svg$/.test(unit.silhouette)) {
      throw new Error("Invalid unit or silhouette path: " + key);
    }
    catalog.set(unit.id, [[key, bytes], silhouette(unit.silhouette)]);
  }
  if (ids.includes(midway)) {
    const carrier = "units/naval/silhouettes/carrier.svg";
    files.set(...silhouette(entries.has(carrier) ? carrier : "assets/midway/carrier.svg"));
  }

  // Check new instance keys against the full source registry before
  // filtering out unused types. A removed group may be a type's last user.
  return scenarios => {
    const selected = new Map(files);
    for (const scenario of scenarios) {
      for (const traceId of scenario.elements.keys()) {
        if (registry.has(traceId)) throw new Error("Duplicate content ID: " + traceId);
      }
      for (const typeId of Object.keys(scenario.units)) {
        for (const [key, bytes] of catalog.get(typeId)) selected.set(key, bytes);
      }
    }
    // Make manifests available only after writing their dependencies.
    return new Map([...selected, ...manifests]);
  };
}

function loadScenarios(root, ids) {
  return new Map(ids.map(id => {
    const { scenario, adapter } = loadScenarioWithAdapter(root, id, choose);
    adapter.createSimulation(scenario);
    if (id === midway && ![scenario.objectives.fullMinutes, scenario.objectives.demoMinutes].every(Number.isSafeInteger)) {
      throw new Error("Unsafe Midway time limits");
    }
    return [id, scenario];
  }));
}

function create(source, proposalFile, target, singleId) {
  const { library, file, destination } = locations(source, proposalFile, target);
  const proposal = parseProposal(utf8(fs.readFileSync(file), file));
  const { scenarioId, baseDefinitionSha256 } = proposal;
  if (singleId && singleId !== scenarioId) throw new Error("Proposal scenarioId does not match --single-scenario");
  const ids = singleId ? [scenarioId] : [midway, air];
  const sourceInventory = () => inventory(library, true, singleId);
  const entries = sourceInventory();
  const selectFiles = designFiles(library, entries, ids);
  const expected = loadScenarios(library, ids);
  const current = expected.get(scenarioId);
  const before = fingerprint(current);
  if (before !== baseDefinitionSha256) throw new Error("Stale baseDefinitionSha256. Current definition: " + before);
  const revised = revise(current, proposal);
  if (fingerprint(revised) === before) throw new Error("Proposal must change the resolved definition");
  expected.set(scenarioId, revised);
  const files = selectFiles(expected.values());
  editFiles(files, current, revised);
  if (files.has("units/roles.json")) {
    const instances = choose(revised.manifest).content.instances(revised.deployment);
    const key = "scenarios/" + scenarioId + "/deployment/roles.json";
    const overrides = files.has(key) ? JSON.parse(files.get(key)) : undefined;
    if (overrides?.instanceOverrides) {
      const retained = new Set(instances.map(entry => entry.id));
      const valid = Object.entries(overrides.instanceOverrides).filter(([id]) => retained.has(id));
      if (valid.length !== Object.keys(overrides.instanceOverrides).length) {
        overrides.instanceOverrides = Object.fromEntries(valid);
        files.set(key, Buffer.from(JSON.stringify(overrides, null, 2) + "\n"));
      }
    }
    revised.roles = resolveRoles(JSON.parse(files.get("units/roles.json")), overrides,
      scenarioId, instances, new Map(Object.entries(revised.units)));
  }

  return writeCopy(destination, files, () => {
    const copy = loadScenarios(destination, ids);
    for (const [id, scenario] of expected) {
      if (!isDeepStrictEqual(copy.get(id), scenario) || fingerprint(copy.get(id)) !== fingerprint(scenario)) {
        throw new Error("Unexpected definition change: " + id);
      }
    }
    if (!isDeepStrictEqual(entries, sourceInventory())) throw new Error("Source Library changed during creation");
    const sibling = ids.find(id => id !== scenarioId);
    return { destination, scenarioId, before, after: fingerprint(copy.get(scenarioId)),
      sibling, unchanged: sibling && fingerprint(copy.get(sibling)) };
  });
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  const single = args.length === 5 && args[3] === "--single-scenario";
  const inputs = single ? [...args.slice(0, 3), args[4]] : args;
  if ((!single && args.length !== 3) || inputs.some(arg => !arg.trim() || arg.startsWith("--"))) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  try {
    const { destination, scenarioId, before, after, sibling, unchanged } = create(...inputs);
    console.log("Created private Library at " + destination);
    console.log(scenarioId + " source definition SHA-256: " + before);
    console.log(scenarioId + " revised definition SHA-256: " + after);
    if (sibling) console.log(sibling + " unchanged definition SHA-256: " + unchanged);
  } catch (error) {
    console.error("Could not create design copy: " + error.message.split("\n")[0]);
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
