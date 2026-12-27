"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const usage = "node scripts/create-scenario-draft.cjs LIBRARY_DIR SOURCE_ID DRAFT_ID";
const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const deviceName = /^(?:aux|con|nul|prn|com[0-9]|lpt[0-9])(?:\.|$)/;
const assetFields = ["deployment", "balance", "map", "objectives"];
const cleanup = { recursive: true, force: true, maxRetries: 3 };

function requireDirectory(directory) {
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Use a regular directory: " + directory);
}

function mirrorDirectory(source, target, transferFile) {
  fs.mkdirSync(target);
  for (const name of fs.readdirSync(source)) {
    const from = path.join(source, name);
    const to = path.join(target, name);
    const entry = fs.lstatSync(from);
    if (entry.isDirectory()) mirrorDirectory(from, to, transferFile);
    else if (entry.isFile()) transferFile(from, to, entry);
    else throw new Error("Use a regular file or directory: " + from);
  }
}

function validate(library, id) {
  const command = path.join(__dirname, "validate-scenario.cjs");
  const permissions = ["--permission", "--allow-fs-read=" + path.dirname(__dirname), "--allow-fs-read=" + library];
  const result = spawnSync(process.execPath, [...permissions, command, library, id, "--json"], {
    encoding: "utf8", windowsHide: true
  });
  if (result.error) throw result.error;
  if (!result.stdout) throw new Error("Scenario validation did not complete for " + id);
  const report = JSON.parse(result.stdout);
  if (result.status !== 0 || !report.ok) {
    const { file, field, message } = report.error;
    throw new Error(`${id}: ${[file, field, message].filter(Boolean).join(" · ")}`);
  }
  return report.definition.sha256;
}

function renameIdentity(directory, sourceId, draftId) {
  const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
  const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
  const manifestFile = path.join(directory, "scenario.json");
  const manifest = read(manifestFile);
  manifest.id = draftId;
  for (const field of assetFields) {
    const reference = manifest[field];
    const file = path.join(directory, reference.file);
    const asset = read(file);
    // E01 has checked the ID prefix, the local path and the matching asset ID.
    reference.id = draftId + reference.id.slice(sourceId.length);
    asset.id = reference.id;
    write(file, asset);
  }
  for (const resource of ["colors.json", "map-representation.json", "historical-inset.json", "deployment/roles.json"]) {
    const file = path.join(directory, resource);
    if (!fs.existsSync(file)) continue;
    const asset = read(file);
    if (asset.scenarioId !== sourceId) throw new Error("Unexpected scenario ID in " + resource);
    write(file, { ...asset, scenarioId: draftId });
  }
  write(manifestFile, manifest);
}

function createDraft(library, sourceId, draftId) {
  const root = fs.realpathSync(library);
  const scenarios = path.join(root, "scenarios");
  const units = path.join(root, "units");
  requireDirectory(scenarios);
  requireDirectory(units);
  const destination = path.join(scenarios, draftId);
  if (fs.lstatSync(destination, { throwIfNoEntry: false })) throw new Error("Destination already exists: " + destination);
  if (draftId === "midway-1942") throw new Error("Reserved scenario ID: " + draftId);

  const source = path.join(scenarios, sourceId);
  requireDirectory(source);
  const staging = fs.mkdtempSync(path.join(root, ".scenario-draft-"));
  let ownsDestination = false;
  try {
    const stagedScenarios = path.join(staging, "scenarios");
    const stagedSource = path.join(stagedScenarios, sourceId);
    const draft = path.join(stagedScenarios, draftId);
    fs.mkdirSync(stagedScenarios);
    mirrorDirectory(source, stagedSource, (from, to) => fs.writeFileSync(to, fs.readFileSync(from), { flag: "wx" }));
    // E01 resolves real paths inside Library. A temporary hard-link view lets
    // it read the same catalog bytes without making a second catalog copy.
    mirrorDirectory(units, path.join(staging, "units"), (from, to, entry) => {
      // On Windows a read-only attribute is shared by the links and can prevent unlinking the staged name.
      if (process.platform === "win32" && !(entry.mode & 0o222)) throw new Error("Catalog file is read-only: " + from);
      fs.linkSync(from, to);
    });
    const sourceHash = validate(staging, sourceId);
    renameIdentity(stagedSource, sourceId, draftId);
    fs.renameSync(stagedSource, draft);
    const draftHash = validate(staging, draftId);
    if (draftHash === sourceHash) throw new Error("The draft must have a distinct Core definition SHA-256");

    // mkdir is exclusive even where rename can replace an empty directory.
    fs.mkdirSync(destination);
    ownsDestination = true;
    for (const name of fs.readdirSync(draft)) {
      if (name !== "scenario.json") fs.renameSync(path.join(draft, name), path.join(destination, name));
    }
    // The scenario becomes loadable only when its manifest appears.
    fs.renameSync(path.join(draft, "scenario.json"), path.join(destination, "scenario.json"));
    fs.rmSync(staging, cleanup);
    return { destination, sourceHash, draftHash };
  } catch (error) {
    try {
      if (ownsDestination) fs.rmSync(destination, cleanup);
    } finally {
      fs.rmSync(staging, cleanup);
    }
    throw error;
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  const [library, sourceId, draftId] = args;
  if (args.length !== 3 || !library.trim() || library.startsWith("--") || [sourceId, draftId].some(id =>
    !identifier.test(id) || deviceName.test(id))) {
    console.error("Use a Library directory and two lowercase scenario IDs.\n" + usage);
    process.exitCode = 2;
    return;
  }
  try {
    const { destination, sourceHash, draftHash } = createDraft(library, sourceId, draftId);
    console.log(`Created local scenario draft ${draftId} at ${destination}`);
    console.log(`Core definition SHA-256 (${sourceId}): ${sourceHash}`);
    console.log(`Core definition SHA-256 (${draftId}): ${draftHash}`);
  } catch (error) {
    const detail = error.code === "EEXIST" ? "Destination already exists: " + error.path : error.message;
    console.error("Could not create scenario draft: " + detail);
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
