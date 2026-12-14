"use strict";

const fs = require("node:fs");
const { isUtf8 } = require("node:buffer");
const { isDeepStrictEqual } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { locations, inventory, readData, writeCopy } = require("./design-copy-files.cjs");
const { midway, air, parseProposal, revise } = require("./design-proposal.cjs");
const { editFiles } = require("./design-copy-json.cjs");

const usage = "node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY";
const ids = [midway, air];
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

// Resolve the two deployments before loading Core. In particular, do not let
// an unrestricted Midway silhouette reference select an arbitrary file.
function designFiles(root, entries) {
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

  for (const id of ids) {
    const prefix = "scenarios/" + id + "/";
    const key = prefix + "scenario.json";
    const bytes = readData(root, entries, key);
    const manifest = JSON.parse(utf8(bytes, key));
    if (manifest.id !== id) throw new Error("Expected scenario " + id);
    manifests.set(key, bytes);
    for (const field of ["deployment", "balance", "map", "objectives"]) {
      const file = manifest[field]?.file;
      if (typeof file !== "string" || !/^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.json$/.test(file)) {
        throw new Error("Invalid " + field + " reference for " + id);
      }
      const asset = JSON.parse(include(prefix + file));
      if (field === "deployment") {
        for (const unit of choose(manifest).content.instances(asset)) used.add(unit.typeId);
      }
    }
  }

  include("units/visual-profiles.json");
  for (const key of entries.keys()) {
    if (!/^units\/[^/]+\/[^/]+\.json$/.test(key)) continue;
    const bytes = readData(root, entries, key);
    const unit = JSON.parse(utf8(bytes, key));
    registry.add(unit.id);
    if (!used.has(unit.id)) continue;
    if (!/^units\/[a-z0-9-]+\/[\w-]+\.json$/.test(key) || typeof unit.silhouette !== "string" ||
        !/^units\/[a-z0-9-]+\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.svg$/.test(unit.silhouette)) {
      throw new Error("Invalid unit or silhouette path: " + key);
    }
    catalog.set(unit.id, [[key, bytes], silhouette(unit.silhouette)]);
  }
  const carrier = "units/naval/silhouettes/carrier.svg";
  files.set(...silhouette(entries.has(carrier) ? carrier : "assets/midway/carrier.svg"));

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
    // Make both manifests available only after writing their dependencies.
    return new Map([...selected, ...manifests]);
  };
}

function loadBoth(root) {
  return new Map(ids.map(id => {
    const { scenario, adapter } = loadScenarioWithAdapter(root, id, choose);
    adapter.createSimulation(scenario);
    if (id === midway && ![scenario.objectives.fullMinutes, scenario.objectives.demoMinutes].every(Number.isSafeInteger)) {
      throw new Error("Unsafe Midway time limits");
    }
    return [id, scenario];
  }));
}

function create(source, proposalFile, target) {
  const { library, file, destination } = locations(source, proposalFile, target);
  const proposal = parseProposal(utf8(fs.readFileSync(file), file));
  const { scenarioId, baseDefinitionSha256 } = proposal;
  const entries = inventory(library, true);
  const selectFiles = designFiles(library, entries);
  const original = loadBoth(library);
  const current = original.get(scenarioId);
  const before = fingerprint(current);
  if (before !== baseDefinitionSha256) throw new Error("Stale baseDefinitionSha256. Current definition: " + before);
  const revised = revise(current, proposal);
  if (fingerprint(revised) === before) throw new Error("Proposal must change the resolved definition");
  const sibling = ids.find(id => id !== scenarioId);
  const files = selectFiles([revised, original.get(sibling)]);
  editFiles(files, current, revised);

  return writeCopy(destination, files, () => {
    const copy = loadBoth(destination);
    for (const id of ids) {
      const expected = id === scenarioId ? revised : original.get(id);
      if (!isDeepStrictEqual(copy.get(id), expected) || fingerprint(copy.get(id)) !== fingerprint(expected)) {
        throw new Error("Unexpected definition change: " + id);
      }
    }
    if (!isDeepStrictEqual(entries, inventory(library, true))) throw new Error("Source Library changed during creation");
    return { destination, scenarioId, before, after: fingerprint(copy.get(scenarioId)),
      sibling, unchanged: fingerprint(copy.get(sibling)) };
  });
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  if (args.length !== 3 || args.some(arg => !arg.trim() || arg.startsWith("--"))) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  try {
    const { destination, scenarioId, before, after, sibling, unchanged } = create(...args);
    console.log("Created private Library at " + destination);
    console.log(scenarioId + " source definition SHA-256: " + before);
    console.log(scenarioId + " revised definition SHA-256: " + after);
    console.log(sibling + " unchanged definition SHA-256: " + unchanged);
  } catch (error) {
    console.error("Could not create design copy: " + error.message.split("\n")[0]);
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
