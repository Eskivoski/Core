"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: same, parseArgs } = require("node:util");
const { verifySource, readManifest, verifyTree, readLibraryInventory, profileValidator, v07Inputs, v07Metadata, e01Metadata,
  regular, newDestination, sha256, write } = require("./pilot-release.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createRoomFormat } = require("../server/room-format.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { instances } = require("../server/adapters/midway-1942/content.cjs");
const { assetDirectory, loadReferenceAssets } = require("../server/midway-v07-assets.cjs");
const { boardFiles } = require("../server/midway-board.cjs");
const format = "eskivoski.midway.runtime.v1";
// Only reviewed release definitions are eligible, even if a candidate
// supplies a consistent manifest for a different simulation.
const releases = new Map([
  [1, { rulesVersion: 1, sha256: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de" }],
  [4, { rulesVersion: e01Metadata.scenario.rulesVersion, sha256: e01Metadata.definition.sha256 }]
]);
const inventory = "scripts/midway-runtime-files.json";
const settings = "Website/midway-settings.js";
const installedSettings = "Website/pilot-settings.js";
const destination = key => key === settings ? installedSettings : key;
const encode = value => JSON.stringify(value, null, 2) + "\n";
const digest = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const fail = message => { throw new Error(message); };

// Inventories select reviewed files. Neither a directory nor a new sibling
// inherits permission from an existing file.
const allowed = {
  Core: new Set([
    "engine/modules/aeronaval/flight-operations.js", "engine/modules/aeronaval/formation-route.js",
    "engine/modules/aeronaval/midway-engine.js", "engine/modules/aeronaval/naval-task-forces.js",
    "interface/web/engine.js", "interface/web/favicon.ico", ...boardFiles,
    "interface/web/room-transport.js",
    "interface/web/text.js", profileValidator,
    ...["computer", "content", "counters", "operational-groups", "organization", "organization-recovery",
      "recovery", "simulation"].map(name => "server/adapters/midway-1942/" + name + ".cjs"),
    ...["invitations", "paypal", "policy", "supabase"].map(name => "server/authorization/" + name + ".cjs"),
    "server/map-chart.cjs", "server/midway-board.cjs", "server/midway-service.cjs", "server/midway-v07-assets.cjs", "server/room-format.cjs",
    "server/rooms/midway-organization.cjs", "server/scenario-adapters.cjs",
    "server/scenario-catalog.cjs", "server/scenario-content.cjs", "server/scenario-roles.cjs", "server/server.cjs"
  ]),
  Website: new Set([
    "cookie-preferences.js", "index.html", "midway-settings.js", "pilot-access.js", "policies.html",
    "scenario-routes.js", "scenarios.js", "site.js", "styles.css",
    "assets/artwork/access-pack-binoculars.png", "assets/artwork/homepage-hero-pacific.png",
    "assets/artwork/welcome-pack-generals-map-table-wide.jpg",
    ...["ardenne", "battle-of-britain", "desert-war", "midway"].flatMap(name =>
      [443, 886].map(size => "assets/artwork/cards/scenario-" + name + "-" + size + ".png")),
    "assets/branding/eskivoski-1024.webp", "assets/branding/favicon.ico",
    "assets/fonts/libre-baskerville-700.woff2", "assets/fonts/librebaskerville-OFL.txt",
    "assets/fonts/source-sans-3.woff2", "assets/fonts/sourcesans3-OFL.txt"
  ])
};

const runtimePaths = new Set(Object.entries(allowed).flatMap(([name, paths]) =>
  [...paths].map(file => destination(name + "/" + file))));

function repositories(value) {
  const result = {};
  for (const name of ["Core", "Website", "Library"]) {
    const { commit, tree } = value[name];
    if (![commit, tree].every(id => typeof id === "string" && /^[a-f0-9]{40}$/.test(id))) {
      fail("Invalid Git identity for " + name);
    }
    result[name] = { commit, tree };
  }
  if (!same(value, result)) fail("Unexpected repository metadata");
  return result;
}

function read(root, files, key) {
  if (!Object.hasOwn(files, key)) fail("Missing reviewed file: " + key);
  const bytes = regular(path.join(root, key));
  if (sha256(bytes) !== files[key]) fail("Content changed: " + key);
  return bytes;
}

function json(root, files, key) {
  const bytes = read(root, files, key);
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
  } catch {
    fail("Invalid JSON: " + key);
  }
}

function selectComponent(name, list) {
  if (!Array.isArray(list) || !list.length) fail("Expected a nonempty inventory for " + name);
  return list.map((file, index) => {
    if (!allowed[name].has(file)) fail("Unapproved " + name + " inventory entry at index " + index);
    if (index && list[index - 1] >= file) fail("Expected sorted unique paths in " + name);
    return name + "/" + file;
  });
}

// The reader indexes unit types by ID. Check references against the pinned
// file map before letting it resolve any artwork or scenario data on disk.
function selectLibrary(root, files, expected, scenarioV07) {
  const base = "Library/scenarios/midway-1942/";
  const scenario = base + "scenario.json";
  const manifest = json(root, files, scenario);
  const selected = new Set([scenario, "Library/units/visual-profiles.json", "Library/units/naval/silhouettes/carrier.svg"]);
  for (const key of ["Library/units/roles.json", "Library/units/naval-visual-priorities.json",
    base + "deployment/roles.json", base + "map-representation.json", base + "colors.json"]) {
    if (Object.hasOwn(files, key)) {
      read(root, files, key);
      selected.add(key);
    }
  }
  if (Object.hasOwn(files, base + "historical-inset.json")) {
    for (const name of ["historical-inset.json", "historical-inset.svg"]) {
      const key = base + name;
      read(root, files, key);
      selected.add(key);
    }
  }
  const referenceAssets = "Library/" + assetDirectory;
  if (expected.scenario.version === 4 && !Object.hasOwn(files, referenceAssets + "manifest.json")) {
    fail("Missing Midway resource: " + referenceAssets + "manifest.json");
  }
  if (Object.hasOwn(files, referenceAssets + "manifest.json")) {
    loadReferenceAssets(file => {
      const key = referenceAssets + file;
      selected.add(key);
      return read(root, files, key);
    });
  }
  const assets = { deployment: "deployment/units.json", balance: "deployment/balance.json",
    map: "map.json", objectives: "objectives.json" };
  for (const [field, file] of Object.entries(assets)) {
    if (manifest[field]?.file !== file) fail("Unexpected Midway reference: " + field);
    selected.add(base + file);
  }
  const deployment = json(root, files, base + assets.deployment);
  const used = new Set(instances(deployment).map(entry => entry.typeId));
  if (scenarioV07 !== undefined) {
    if (expected.scenario.version !== 4 || !same(scenarioV07, v07Metadata)) fail("Unexpected Midway 6/5 metadata");
    for (const [key, hash] of v07Inputs) {
      if (files[key] !== hash) fail("Unexpected Midway 6/5 input: " + key);
      read(root, files, key);
      selected.add(key);
    }
    for (const unit of instances(json(root, files, base + "v07/deployment/units.json"))) used.add(unit.typeId);
  }
  const resolved = new Set();
  for (const key of Object.keys(files)) {
    const match = /^Library\/units\/(air|land|naval)\/([\w-]+)\.json$/.exec(key);
    if (!match) continue;
    const unit = json(root, files, key);
    if (!used.has(unit.id)) continue;
    if (resolved.has(unit.id)) fail("Duplicate Midway unit: " + key);
    resolved.add(unit.id);
    const [, category, name] = match;
    const shape = unit.kind === "island" ? "island" : name;
    if (unit.id !== "ww2-pacific." + name ||
        unit.silhouette !== "units/" + category + "/silhouettes/" + shape + ".svg") {
      fail("Unexpected Midway unit or silhouette: " + key);
    }
    selected.add(key);
    selected.add("Library/" + unit.silhouette);
  }
  if (resolved.size !== used.size) fail("Unknown unit ID in Midway deployment");
  for (const key of selected) if (!Object.hasOwn(files, key)) fail("Missing Midway resource: " + key);

  // Use only the operator's trusted Core, even when checking a complete V05.
  const library = path.join(root, "Library");
  const { metadata } = createCatalog({ library }).main.current.format;
  const release = releases.get(metadata.scenario.version);
  if (!release || metadata.scenario.rulesVersion !== release.rulesVersion ||
      metadata.definition.sha256 !== release.sha256 || !same(metadata, expected)) {
    fail("Unexpected Midway definition or format");
  }
  if (scenarioV07 && !same(createRoomFormat(createMapPreview(library).scenario).metadata, scenarioV07)) {
    fail("Unexpected resolved Midway 6/5 definition or format");
  }
  return [...selected];
}

function checkComponents(root, files, scenarioV07, origins) {
  const paths = origins ? [...origins.keys()] : Object.keys(files);
  for (const key of ["Core/server/midway-service.cjs", "Core/server/server.cjs", "Core/server/midway-board.cjs",
    ...["interface/web/engine.js", "interface/web/favicon.ico", "interface/web/room-transport.js",
      "interface/web/text.js", ...boardFiles].map(file => "Core/" + file),
    "Core/engine/modules/aeronaval/midway-engine.js", "Core/engine/modules/aeronaval/flight-operations.js",
    "Website/index.html", "Website/site.js", "Website/styles.css"]) {
    if (!paths.includes(key)) fail("Missing runtime entry: " + key);
  }
  const simulation = "Core/server/adapters/midway-1942/simulation.cjs";
  const validator = "Core/" + profileValidator;
  if (scenarioV07 !== undefined) {
    // Both editions need the complete server, adapter and engine dependency set.
    for (const file of allowed.Core) {
      if (!paths.includes("Core/" + file)) fail("Missing runtime entry: Core/" + file);
    }
  } else if (paths.includes(validator) || read(root, files, "Core/server/midway-service.cjs").includes("MIDWAY_V07_RULES")) {
    fail("Missing Midway 6/5 metadata");
  }
  const formationRoute = "Core/engine/modules/aeronaval/formation-route.js";
  if (paths.includes(simulation) && !paths.includes(formationRoute) &&
      read(root, files, origins?.get(simulation) ?? simulation).includes("formation-route.js")) {
    fail("Missing runtime entry: " + formationRoute);
  }
  const catalog = "Core/server/scenario-catalog.cjs";
  const referenceAssets = "Core/server/midway-v07-assets.cjs";
  const assetManifest = "Library/" + assetDirectory + "manifest.json";
  if (!paths.includes(referenceAssets) && (Object.hasOwn(files, assetManifest) ||
      (paths.includes(catalog) && read(root, files, catalog).includes("midway-v07-assets.cjs")))) {
    fail("Missing runtime entry: " + referenceAssets);
  }
  if (!paths.includes(installedSettings) && read(root, files, "Website/site.js").includes("pilot-settings.js")) {
    fail("Missing runtime settings for Website/site.js");
  }
  for (const key of paths) {
    if (/\.(c?js|html|css)$/.test(key) && /infotec\.cc/i.test(read(root, files, origins?.get(key) ?? key))) {
      fail("Laboratory settings are not portable: " + key);
    }
  }
}

// Resolve each existing component separately so a junction followed by ".."
// cannot disappear through lexical normalization.
function directory(input, output = false) {
  const windows = process.platform === "win32";
  const root = path.parse(input).root;
  if (windows && root && !/^[a-z]:[\\/]$/i.test(root)) fail("Use a local drive path");
  const parts = input.slice(root.length).split(windows ? /[\\/]/ : "/").filter(Boolean);
  if (windows && parts.some(part => part !== "." && part !== ".." &&
      (/[. ]$|:/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)))) fail("Unsafe path component");
  const name = output && parts.pop();
  if (output && (!name || name === "." || name === "..")) fail("Expected a new output directory");
  let current = root || process.cwd();
  for (const part of parts) {
    current = path.join(current, part);
    if (!fs.lstatSync(current).isDirectory()) fail("Expected an unlinked directory");
  }
  const parent = fs.realpathSync.native(current);
  return output ? path.join(parent, name) : parent;
}

function verify(root, expected) {
  const manifest = readManifest(root, expected);
  const { sourceManifestSha256, scenario, scenarioV07, files } = manifest;
  if (manifest.format !== format || !digest(sourceManifestSha256)) fail("Invalid runtime manifest");
  const keys = Object.keys(files);
  const selected = [];
  for (const key of keys) {
    if (runtimePaths.has(key)) selected.push(key);
    else if (!/^Library\/(?:[\w-]+\/)*[\w-]+\.(json|svg)$/.test(key) &&
        !(key.startsWith("Library/" + assetDirectory) && /^[a-z0-9-]+\.(jpg|wav)$/.test(path.basename(key)))) {
      fail("Unexpected runtime path");
    }
  }
  verifyTree(root, files);
  checkComponents(root, files, scenarioV07);
  selected.push(...selectLibrary(root, files, scenario, scenarioV07));
  const checked = { format, sourceManifestSha256, repositories: repositories(manifest.repositories), scenario, scenarioV07,
    files: Object.fromEntries(selected.sort().map(key => [key, files[key]])) };
  if (sha256(encode(checked)) !== expected) fail("Unexpected runtime inventory or manifest encoding");
  return { manifestSha256: expected, fileCount: keys.length, scenarioV07 };
}

function build(source, sourceManifestSha256, out) {
  const relative = path.relative(source, out);
  if (!relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))) {
    fail("Output overlaps the source");
  }
  const input = verifySource(source, sourceManifestSha256);
  const scenario = input.scenarios["midway-1942"];
  const origins = Object.keys(allowed).flatMap(name =>
    selectComponent(name, json(source, input.files, name + "/" + inventory)));
  const { scenarioV07 } = input;
  const library = selectLibrary(source, input.files, scenario, scenarioV07);
  const reviewedLibrary = readLibraryInventory(source, input.files, !!scenarioV07);
  if (reviewedLibrary && !same(reviewedLibrary.sort(), library.slice().sort())) {
    fail("Midway runtime selection differs from the Library content inventory");
  }
  origins.push(...library);
  const plan = new Map();
  for (const key of origins) {
    const target = destination(key);
    if (plan.has(target)) fail("Runtime path collision: " + target);
    if (!Object.hasOwn(input.files, key)) fail("Missing reviewed file: " + key);
    plan.set(target, key);
  }
  checkComponents(source, input.files, scenarioV07, plan);
  const files = Object.fromEntries([...plan.keys()].sort().map(key => [key, input.files[plan.get(key)]]));
  const bytes = encode({ format, sourceManifestSha256, repositories: repositories(input.repositories), scenario, scenarioV07, files });
  const root = newDestination(out);
  try {
    for (const [target, origin] of plan) {
      const file = path.join(root, target);
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      write(file, read(source, input.files, origin));
    }
    write(path.join(root, "manifest.json"), bytes);
    const result = verify(root, sha256(bytes));
    verifySource(source, sourceManifestSha256);
    return result;
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

function main([command, ...args]) {
  if (!["build", "verify"].includes(command)) fail("Expected build or verify. See docs/l03-midway-release.md");
  const keys = command === "build" ? ["source", "sha256", "out"] : ["dir", "sha256"];
  const options = Object.fromEntries(keys.map(key => [key, { type: "string", multiple: true }]));
  const { values } = parseArgs({ options, args });
  for (const key of keys) {
    if (values[key]?.length !== 1 || !values[key][0].trim()) fail("Supply --" + key + " exactly once");
    values[key] = values[key][0];
  }
  return command === "build" ? build(directory(values.source), values.sha256, directory(values.out, true)) :
    verify(directory(values.dir), values.sha256);
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
