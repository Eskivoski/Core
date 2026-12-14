"use strict";

const fs = require("node:fs");
const { isUtf8 } = require("node:buffer");
const { isDeepStrictEqual } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { locations, inventory, readData, writeCopy } = require("./design-copy-files.cjs");

const usage = "node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY";
const midway = "midway-1942";
const air = "battle-of-britain-1940";
const ids = [midway, air];
const choose = identity => selectAdapter(identity, { enableHistoricalPilot: identity.id === air });
const fingerprint = scenario => definitionFor(scenario).sha256;

function utf8(bytes, file) {
  if (!isUtf8(bytes)) throw new Error("Expected UTF-8: " + file);
  return bytes.toString("utf8");
}

function fields(object, names, label) {
  if (!object || typeof object !== "object" || Array.isArray(object) ||
      Object.keys(object).length !== names.length || !names.every(name => Object.hasOwn(object, name))) {
    throw new Error("Expected exactly these " + label + " fields: " + names.join(", "));
  }
}

function readProposal(file) {
  const text = utf8(fs.readFileSync(file), file);
  const proposal = JSON.parse(text, (key, value, { source }) => {
    // A JSON fraction can round to an integer before Number.isSafeInteger
    // sees it. Check for nonzero digits after the original decimal point,
    // taking the exponent into account.
    if (typeof value === "number") {
      const [mantissa, exponent = 0] = source.split(/[Ee]/);
      const [whole, fraction = ""] = mantissa.split(".");
      const point = Math.max(0, whole.length + Number(exponent));
      if (/[1-9]/.test((whole + fraction).slice(point))) throw new Error(key + " must be a positive safe integer");
    }
    return value;
  });
  const keys = ["schemaVersion", "scenarioId", "baseDefinitionSha256", "objectives"];
  fields(proposal, keys, "proposal");
  const { schemaVersion, scenarioId, baseDefinitionSha256, objectives } = proposal;
  if (schemaVersion !== 1) throw new Error("Expected schemaVersion 1");
  if (!ids.includes(scenarioId)) throw new Error("Unsupported scenarioId");
  if (typeof baseDefinitionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(baseDefinitionSha256)) {
    throw new Error("Invalid baseDefinitionSha256");
  }
  const changes = scenarioId === midway ? ["fullMinutes", "demoMinutes"] : ["rounds"];
  fields(objectives, changes, "objectives");
  // JSON.parse keeps the last occurrence. Count member names in the valid
  // JSON too, including escaped spellings, to reject ambiguous proposals.
  const strings = text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g);
  if ([...strings].filter(match => match[1]).length !== keys.length + changes.length) {
    throw new Error("Duplicate proposal field");
  }
  for (const key of changes) {
    if (!Number.isSafeInteger(objectives[key]) || objectives[key] < 1) {
      throw new Error(key + " must be a positive safe integer");
    }
  }
  if (scenarioId === midway && objectives.demoMinutes > objectives.fullMinutes) {
    throw new Error("demoMinutes must not exceed fullMinutes");
  }
  if (scenarioId === air && objectives.rounds > 100) throw new Error("rounds must be between 1 and 100");
  return proposal;
}

// The objectives are already valid JSON. Skip complete strings and track
// object depth to replace just the requested top-level number tokens. Even
// whitespace and the exact spelling of unrelated numbers survive the edit.
function editObjectives(bytes, changes) {
  const pending = new Set(Object.keys(changes));
  let depth = 0;
  const token = /[{}]|("(?:[^"\\]|\\.)*")(?:\s*:\s*(-?[\d.eE+-]+))?/g;
  const edited = bytes.toString("utf8").replace(token, (match, key, number) => {
    if (match === "{") depth++;
    if (match === "}") depth--;
    if (depth !== 1 || !number) return match;
    const name = JSON.parse(key);
    if (!Object.hasOwn(changes, name)) return match;
    if (!pending.delete(name)) throw new Error("Ambiguous objective: " + name);
    if (Number(number) === changes[name]) return match;
    return match.slice(0, -number.length) + changes[name];
  });
  if (pending.size) throw new Error("Missing duration in source objectives");
  return Buffer.from(edited);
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
  function include(key) {
    const bytes = readData(root, entries, key);
    files.set(key, bytes);
    return utf8(bytes, key);
  }
  function silhouette(key) {
    checkSilhouette(include(key), key);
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
    if (!used.has(unit.id)) continue;
    if (!/^units\/[a-z0-9-]+\/[\w-]+\.json$/.test(key) || typeof unit.silhouette !== "string" ||
        !/^units\/[a-z0-9-]+\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.svg$/.test(unit.silhouette)) {
      throw new Error("Invalid unit or silhouette path: " + key);
    }
    files.set(key, bytes);
    silhouette(unit.silhouette);
  }
  const carrier = "units/naval/silhouettes/carrier.svg";
  silhouette(entries.has(carrier) ? carrier : "assets/midway/carrier.svg");
  // Make both manifests available only after writing their dependencies.
  return new Map([...files, ...manifests]);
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
  const { scenarioId, baseDefinitionSha256, objectives } = readProposal(file);
  const entries = inventory(library, true);
  const files = designFiles(library, entries);
  const original = loadBoth(library);
  const current = original.get(scenarioId);
  const before = fingerprint(current);
  if (before !== baseDefinitionSha256) throw new Error("Stale baseDefinitionSha256. Current definition: " + before);
  if (scenarioId === air && !Number.isSafeInteger(objectives.rounds * current.balance.pointsPerRound)) {
    throw new Error("Maximum score must be a safe integer");
  }
  const revised = { ...current, objectives: { ...current.objectives, ...objectives } };
  if (fingerprint(revised) === before) throw new Error("Proposal must change at least one duration");
  const key = "scenarios/" + scenarioId + "/" + current.manifest.objectives.file;
  files.set(key, editObjectives(files.get(key), objectives));

  return writeCopy(destination, files, () => {
    const copy = loadBoth(destination);
    for (const id of ids) {
      const expected = id === scenarioId ? revised : original.get(id);
      if (!isDeepStrictEqual(copy.get(id), expected) || fingerprint(copy.get(id)) !== fingerprint(expected)) {
        throw new Error("Unexpected definition change: " + id);
      }
    }
    if (!isDeepStrictEqual(entries, inventory(library, true))) throw new Error("Source Library changed during creation");
    const sibling = ids.find(id => id !== scenarioId);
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
