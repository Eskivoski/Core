"use strict";

const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual: same, parseArgs } = require("node:util");

const names = ["Core", "Website", "Library"];
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const write = (file, bytes) => fs.writeFileSync(file, bytes, { flag: "wx", mode: 0o600 });
const fail = message => { throw new Error(message); };
const libraryInventory = "scenarios/midway-1942/content-inventory.json";
const libraryScope = /^(scenarios\/midway-1942|units)\//;
const v06 = "scenarios/midway-1942/Midway Dec 27 v.06.html";

// Library f0d340a classifies these four inputs as source-only. The reviewed
// 6/5 extension admits exactly these bytes alongside the 4/3 inventory.
const profileValidator = "scripts/validate-midway-v07-profiles.cjs";
const v07Inputs = new Map([
  ["deployment/balance-v07-profiles.json", "67a7d4af687b3b4936aee10bb2e798aa8d9f37e3cf0a2c6f28b7cfac49ac62e8"],
  ["v07/deployment/units.json", "3d057795d0713129114719fcbe60df35533a6f9e4c6d55e6490a874c619bba3f"],
  ["v07/map.json", "d787a1651b3320aa4aa501633822966caefa1b14210a17b1148cfab7bd532c2a"],
  ["v07/scenario.json", "ff2fb771394e0ec135e376ee6d4f1940eab20dc79bf73efbb33903f937768198"]
].map(([file, hash]) => ["Library/scenarios/midway-1942/" + file, hash]));
const v07Metadata = {
  scenario: { id: "midway-1942", version: 6, ruleset: "aeronaval.midway", rulesVersion: 5 },
  definition: { schemaVersion: 1, sha256: "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2" },
  saveVersion: 1, historyVersion: 1
};
const e01Metadata = {
  scenario: { id: "midway-1942", version: 4, ruleset: "aeronaval.midway", rulesVersion: 3 },
  definition: { schemaVersion: 1, sha256: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279" },
  saveVersion: 1, historyVersion: 1
};

function includesV07(root, files) {
  const key = "Core/scripts/midway-runtime-files.json";
  if (!Object.hasOwn(files, key)) return false;
  const bytes = regular(path.join(root, key));
  if (sha256(bytes) !== files[key]) fail("Content changed: " + key);
  let inventory;
  try { inventory = JSON.parse(bytes); } catch { fail("Invalid JSON: " + key); }
  return Array.isArray(inventory) && inventory.includes(profileValidator);
}

// Exact paths for manifestless historical Library pins. Current pins classify
// and hash the full Midway and unit scope in the Library inventory.
const legacyLibrary = new Set([
  v06,
  ...["Midway-Draft-v.15.html", "Midway-Draft-v.16.html", "Midway-Draft-v.17.html",
    "Midway-Escala-385mn-y-Operaciones-Aeronavales-v05.html", "README.md",
    "cartography/README.md", "cartography/geo.js", "cartography/index.html",
    "colors.json", "deployment/balance.json", "deployment/roles.json", "deployment/units.json",
    "historical-inset.json", "historical-inset.svg", "map-representation.json", "map.json",
    "objectives.json", "scenario.json", "units.md"].map(file => "scenarios/midway-1942/" + file),
  ...["README.md", "air/README.md", "common/README.md", "land/README.md", "naval/README.md",
    "land/midway.json", "land/silhouettes/island.svg", "naval/silhouettes/carrier.svg",
    "naval-visual-priorities.json", "roles.json", "visual-profiles.json"].map(file => "units/" + file),
  ...Object.entries({
    air: ["avenger", "buffalo", "d4y", "do17", "e13a", "fortress", "hurricane", "kate-scout",
      "kate", "marauder", "pby", "sbd-scout", "sbd", "tbd", "val", "vindicator", "wildcat", "zero"],
    naval: ["akagi", "chikuma", "enterprise", "hiryu", "hornet", "kaga", "soryu", "tone", "yorktown"]
  }).flatMap(([group, ids]) => ids.flatMap(id =>
    ["units/" + group + "/" + id + ".json", "units/" + group + "/silhouettes/" + id + ".svg"]))
]);

const masterImages = new Set(Object.entries({
  contacts: ["jp-390", "us-390"],
  controls: ["desktop-measured", "desktop-overview", "mobile-overview", "mobile-unit"],
  deployment: ["desktop-drag", "desktop-members", "mobile-setup", "mobile-stack"],
  groups: ["sightings", "task-force", "wave"],
  waves: ["blocked", "demo", "load", "mobile-route", "mobile", "roles", "route", "selection", "unescorted", "us"]
}).flatMap(([group, ids]) => ids.map(id => "docs/master/images/" + group + "/" + id + ".png")));

// Reject unfamiliar tracked material for review instead of silently omitting
// parts of a tree. In particular, keep runtime JSON out of source directories.
const sources = {
  Core: [
    /^scripts\/midway-runtime-files\.json$/,
    /^(docs|engine|interface|scripts|server|tests)\/.+\.(md|cjs|js|html|css|svg|ico)$/,
    /^interface\/(historical-air|circuit)\/assets\.json$/,
    /^tests\/fixtures\/(t05a\/(units\/air\/glider|scenarios\/t05a-circuit\/(balance|deployment|map|objectives|scenario))|t06a\/scenario)\.json$/
  ],
  Website: [
    /^scripts\/midway-runtime-files\.json$/,
    /^[\w-]+\.(js|html|css)$/,
    /^(assets|fixtures)\/.+\.(md|txt|png|jpg|webp|ico|woff2)$/,
    /^(scripts|tests)\/.+\.(cjs|mjs)$/
  ],
  Library: [
    /^scenarios\/.+\.(md|svg|js|html)$/,
    /^scenarios\/battle-of-britain-1940\/(scenario|objectives|map|map-representation|colors|historical-inset|deployment\/(balance|units))\.json$/
  ]
};

// Each exception names a reviewed Library blob, not a directory.
const libraryPathExceptions = new Set([
  "scenarios/Battle of Britain v.2/Battle over Britan v.01.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.02.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.06.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.08.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.10.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.11.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.12.html",
  "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.14.html",
  "scenarios/Battle of Britain v.2/Battle-over-Britain-test-3.html",
  "scenarios/Battle of Britain v.2/Dia-del-Aguila-Jugable-v22.html",
  "scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v.24.html",
  "scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v.28.html",
  "scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v.29.html",
  "scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v.30.html",
  "scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v.31.html",
  "scenarios/desert-war/assets/La-Guerra-del-Desierto-mapa-v3-ETOPO1.png"
]);
function checkPath(name, relative, indexedLibrary) {
  if (name === "Library" && (relative === v06 || libraryPathExceptions.has(relative))) return;
  for (const part of relative.split("/")) {
    if (!/^[\w-][\w.-]*$/.test(part) || part.endsWith(".") ||
        /^(con|prn|aux|nul|com\d|lpt\d|node_modules|private|secrets?|credentials?|tmp|output|saves)(\.|$)/i.test(part)) {
      fail("Unsafe source path in " + name);
    }
  }
  let allowed = relative === "README.md" || sources[name].some(pattern => pattern.test(relative));
  if (name === "Library" && libraryScope.test(relative)) allowed = indexedLibrary || legacyLibrary.has(relative);
  if (name === "Core" && relative.startsWith("docs/master/images/")) allowed = masterImages.has(relative);
  if (!allowed) fail("Unreviewed source path: " + name + "/" + relative);
}

function readLibraryInventory(root, files, v07 = false) {
  const prefix = "Library/";
  const key = prefix + libraryInventory;
  if (!Object.hasOwn(files, key)) {
    if (v07) fail("Missing Library content inventory for Midway 6/5");
    return null;
  }
  const paths = Object.keys(files).filter(file => file.startsWith(prefix))
    .map(file => file.slice(prefix.length)).filter(file => libraryScope.test(file) && file !== libraryInventory);
  const bytes = regular(path.join(root, key));
  if (sha256(bytes) !== files[key]) fail("Content changed: " + key);
  const { schema, owner, files: entries } = JSON.parse(bytes);
  if (schema !== 1 || owner !== "Eskivoski/Library" || !entries ||
      typeof entries !== "object" || Array.isArray(entries)) fail("Invalid Library content inventory");
  for (const file of paths) {
    if (!Object.hasOwn(entries, file)) fail("Unreviewed source path: " + prefix + file);
    const { use, sha256: expected } = entries[file] ?? {};
    if (!["midway-runtime", "other-runtime", "source-only"].includes(use) ||
        expected !== files[prefix + file] ||
        ((file === v06 || file.includes("/cartography/")) && use !== "source-only")) {
      fail("Invalid Library inventory entry: " + prefix + file);
    }
  }
  const listed = new Set(paths);
  for (const file of Object.keys(entries)) {
    if (!listed.has(file)) fail("Missing Library inventory file: " + prefix + file);
  }
  const selected = paths.filter(file => entries[file].use === "midway-runtime").map(file => prefix + file);
  if (v07) {
    if (!Object.hasOwn(files, "Core/" + profileValidator)) fail("Missing Midway profile validator");
    for (const [file, hash] of v07Inputs) {
      if (files[file] !== hash || entries[file.slice(prefix.length)]?.use !== "source-only") {
        fail("Unexpected Midway 6/5 input: " + file);
      }
      selected.push(file);
    }
  }
  return selected;
}

function git(cwd, args, input) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (/^GIT_/i.test(key)) delete env[key];
  return execFileSync("git", ["--no-replace-objects", "--no-lazy-fetch", ...args], {
    cwd, env, input, maxBuffer: 128 * 1024 * 1024, windowsHide: true
  });
}

function exportTree(root, name, cwd, revision, files) {
  if (!/^[0-9a-f]{40}$/i.test(revision)) fail("Expected a full commit SHA for " + name);
  const commit = revision.toLowerCase();
  if (git(cwd, ["cat-file", "-t", commit]).toString().trim() !== "commit") fail("Expected a commit for " + name);
  const tree = git(cwd, ["rev-parse", "--verify", commit + "^{tree}"]).toString().trim();
  const listing = git(cwd, ["ls-tree", "--full-tree", "-rz", tree]).toString("utf8");
  const entries = listing.split("\0").slice(0, -1).map(line => {
    const match = /^100644 blob ([0-9a-f]{40})\t(.+)$/.exec(line);
    if (!match) fail("Expected regular non-executable files in " + name);
    const [, oid, relative] = match;
    return { oid, relative };
  });
  if (!entries.length) fail("Empty source tree for " + name);
  const indexedLibrary = name === "Library" && entries.some(({ relative }) => relative === libraryInventory);
  for (const { relative } of entries) checkPath(name, relative, indexedLibrary);

  // Raw blobs bypass checkout filters, export attributes and host line endings.
  const input = entries.map(({ oid }) => oid + "\n").join("");
  const batch = git(cwd, ["cat-file", "--batch"], input);
  let offset = 0;
  for (const { oid, relative } of entries) {
    const end = batch.indexOf(10, offset);
    const [id, type, size] = batch.toString("ascii", offset, end).split(" ");
    if (id !== oid || type !== "blob" || !/^\d+$/.test(size)) fail("Missing Git blob " + oid);
    offset = end + 1;
    const blob = batch.subarray(offset, offset + Number(size));
    offset += blob.length;
    const hash = createHash("sha1").update("blob " + size + "\0").update(blob).digest("hex");
    if (hash !== oid || batch[offset++] !== 10) fail("Invalid Git blob " + oid);
    const key = name + "/" + relative;
    const target = path.join(root, key);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    write(target, blob);
    files[key] = sha256(blob);
  }
  return { commit, tree };
}

function pilotEntries(root, files) {
  const historical = [
    "Core/tests/h06-browser.cjs",
    "Core/server/adapters/historical-air/content.cjs",
    "Core/server/rooms/historical-pilot.cjs",
    "Core/interface/historical-air/index.html",
    "Website/scripts/stage-historical-pilot.cjs",
    "Library/scenarios/battle-of-britain-1940/scenario.json"
  ];
  const present = file => Object.hasOwn(files, file);
  const air = historical.some(present);
  if (air && !historical.every(present)) fail("Incomplete historical pilot across repositories");
  // Historical V05 source bundles remain verifiable by their original digest.
  const webEntry = present("Core/server/midway-board.cjs") ? "Core/interface/web/v07/index.html" : "Core/interface/web/index.html";
  for (const file of ["Core/tests/t07-browser.cjs", "Core/interface/circuit/index.html",
    webEntry, "Core/server/server.cjs", "Website/scripts/stage-family-pilot.cjs"]) {
    if (!present(file)) fail("Missing pilot source: " + file);
  }

  const libraryDir = path.join(root, "Library");
  const entries = [
    { id: "midway-1942", launchBase: "./", libraryDir },
    { id: "t05a-circuit", launchBase: "circuit/", libraryDir: path.join(root, "Core/tests/fixtures/t05a") }
  ];
  if (air) entries.push({ id: "battle-of-britain-1940", launchBase: "britain/", libraryDir });
  return entries;
}

function scenarioMetadata(root, files) {
  const entries = pilotEntries(root, files);
  // Use the selected release's own adapter selection, validation and room
  // format for both generations. The temporary catalog contains local paths.
  const { createCatalog } = require(path.join(root, "Core/server/scenario-catalog.cjs"));
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v05-"));
  try {
    const file = path.join(scratch, "catalog.json");
    write(file, JSON.stringify(entries));
    const catalog = createCatalog({ file }, { enableTestCircuit: true,
      enableHistoricalPilot: entries.some(entry => entry.id === "battle-of-britain-1940") });
    return Object.fromEntries(entries.map(({ id }) => {
      const { scenario, definition, saveVersion, historyVersion } =
        catalog.resolve(catalog.bases[id] + "/").route.current.format.metadata;
      const { version, ruleset, rulesVersion } = scenario;
      const { schemaVersion, sha256 } = definition;
      if (scenario.id !== id) fail("Incorrect catalog route for " + id);
      return [id, { scenario: { id, version, ruleset, rulesVersion },
        definition: { schemaVersion, sha256 }, saveVersion, historyVersion }];
    }));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

function regular(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.nlink !== 1) fail("Expected an independent regular file: " + file);
  return fs.readFileSync(file);
}

function readManifest(root, expected) {
  if (!/^[a-f0-9]{64}$/.test(expected)) fail("Expected the trusted manifest SHA-256");
  if (!fs.lstatSync(root).isDirectory()) fail("Expected a candidate directory");
  const bytes = regular(path.join(root, "manifest.json"));
  if (sha256(bytes) !== expected) fail("Manifest checksum mismatch");
  return JSON.parse(bytes);
}

function verifySource(root, expected) {
  const manifest = readManifest(root, expected);
  const { schema, repositories, scenarios, files } = manifest;
  if (schema !== 1) fail("Unsupported manifest schema");
  for (const name of names) {
    const { commit, tree } = repositories[name];
    if (![commit, tree].every(oid => /^[0-9a-f]{40}$/.test(oid))) fail("Invalid Git identity for " + name);
  }
  const entries = pilotEntries(root, files);
  if (Object.keys(scenarios).length !== entries.length) fail("Unexpected scenario inventory");
  for (const { id } of entries) {
    const { scenario, definition, saveVersion, historyVersion } = scenarios[id];
    const versions = [scenario.version, scenario.rulesVersion, definition.schemaVersion, saveVersion, historyVersion];
    if (scenario.id !== id || !scenario.ruleset || !/^[0-9a-f]{64}$/.test(definition.sha256) ||
        !versions.every(value => Number.isSafeInteger(value) && value > 0)) fail("Invalid room metadata for " + id);
  }

  const indexedLibrary = Object.hasOwn(files, "Library/" + libraryInventory);
  for (const key of Object.keys(files)) {
    const name = key.split("/")[0];
    if (!names.includes(name)) fail("Invalid manifest path");
    checkPath(name, key.slice(name.length + 1), indexedLibrary);
  }
  verifyTree(root, files);
  const v07 = includesV07(root, files);
  if (!same(manifest.scenarioV07, v07 ? v07Metadata : undefined)) fail("Unexpected Midway 6/5 metadata");
  if (v07 && !same(scenarios["midway-1942"], e01Metadata)) fail("Unexpected Midway definition or format for E01");
  readLibraryInventory(root, files, v07);
  return manifest;
}

// Derive the entire directory set, including case, from the pinned list.
// Never open paths taken directly from a candidate manifest.
function verifyTree(root, files) {
  const missing = new Set(Object.keys(files));
  const directories = new Set();
  for (const key of missing) {
    for (let dir = path.posix.dirname(key); dir !== "."; dir = path.posix.dirname(dir)) {
      directories.add(dir);
    }
  }
  const paths = [...missing, ...directories, "manifest.json"];
  if (new Set(paths.map(key => key.toLowerCase())).size !== paths.length) fail("Path collision");
  function visit(prefix) {
    const entries = fs.readdirSync(path.join(root, prefix));
    if (!prefix && !entries.includes("manifest.json")) fail("Missing file: manifest.json");
    for (const entry of entries) {
      const key = prefix + entry;
      if (key === "manifest.json") continue;
      const file = path.join(root, key);
      if (directories.has(key)) {
        if (!fs.lstatSync(file).isDirectory()) fail("Expected directory: " + key);
        visit(key + "/");
      } else {
        if (!missing.delete(key)) fail("Unexpected entry: " + key);
        if (sha256(regular(file)) !== files[key]) fail("Content changed: " + key);
      }
    }
  }
  visit("");
  if (missing.size) fail("Missing file: " + missing.values().next().value);
}

function verify(root, expected) {
  const { files } = verifySource(root, expected);
  return { manifestSha256: expected, fileCount: Object.keys(files).length };
}

function newDestination(out) {
  const absolute = path.resolve(out);
  const parent = fs.realpathSync(path.dirname(absolute));
  for (let dir = parent; ; dir = path.dirname(dir)) {
    const has = name => fs.existsSync(path.join(dir, name));
    if (has(".git") || (has("HEAD") && has("objects") && has("refs"))) fail("Destination inside Git storage");
    if (path.dirname(dir) === dir) break;
  }
  const root = path.join(parent, path.basename(absolute));
  fs.mkdirSync(root, { mode: 0o700 });
  return root;
}

function exportCandidate(options) {
  const root = newDestination(options.out);
  try {
    const repositories = {};
    const files = {};
    for (const name of names) {
      const key = name.toLowerCase();
      repositories[name] = exportTree(root, name, options[key], options[key + "-sha"], files);
    }
    const v07 = includesV07(root, files);
    readLibraryInventory(root, files, v07);
    const scenarios = scenarioMetadata(root, files);
    let scenarioV07;
    if (v07) {
      const { createMapPreview } = require(path.join(root, "Core/server/adapters/midway-1942/simulation.cjs"));
      const { createRoomFormat } = require(path.join(root, "Core/server/room-format.cjs"));
      scenarioV07 = createRoomFormat(createMapPreview(path.join(root, "Library")).scenario).metadata;
    }
    const bytes = JSON.stringify({ schema: 1, repositories, scenarios, scenarioV07, files }, null, 2) + "\n";
    write(path.join(root, "manifest.json"), bytes);
    return verify(root, sha256(bytes));
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    throw error;
  }
}

function main([command, ...args]) {
  if (!["export", "verify"].includes(command)) fail("Expected export or verify. See docs/v05-pilot-release.md");
  const keys = command === "verify" ? ["dir", "sha256"] :
    ["out", ...names.flatMap(name => [name.toLowerCase(), name.toLowerCase() + "-sha"])];
  const options = Object.fromEntries(keys.map(key => [key, { type: "string", multiple: true }]));
  const { values } = parseArgs({ options, args });
  for (const key of keys) {
    if (values[key]?.length !== 1 || !values[key][0]) fail("Supply --" + key + " exactly once");
    values[key] = values[key][0];
  }
  return command === "verify" ? verify(path.resolve(values.dir), values.sha256) : exportCandidate(values);
}

module.exports = { verifySource, readManifest, verifyTree, readLibraryInventory, regular, newDestination, sha256, write,
  profileValidator, v07Inputs, v07Metadata, e01Metadata };

if (require.main === module) {
  try {
    console.log(JSON.stringify(main(process.argv.slice(2))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
