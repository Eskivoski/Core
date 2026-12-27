"use strict";

const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const script = path.join(__dirname, "../scripts/create-scenario-draft.cjs");
const validator = path.join(__dirname, "../scripts/validate-scenario.cjs");
const draftId = "design.midway-variant";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

function snapshot(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).map(entry => {
    const file = path.join(entry.parentPath, entry.name);
    const value = entry.isFile() ? fs.readFileSync(file) : entry.isSymbolicLink() ? fs.readlinkSync(file) : null;
    return [path.relative(root, file).split(path.sep).join("/"), value];
  }).sort(([a], [b]) => a.localeCompare(b));
}

function copyLibrary(t, release = process.env.M04_LIBRARY_DIR || library) {
  const root = path.join(temporary(t), "Library design copy");
  for (const dir of ["scenarios", "units"]) {
    fs.cpSync(path.join(release, dir), path.join(root, dir), { recursive: true });
  }
  return root;
}

const scenario = (root, id = midway) => path.join(root, "scenarios", id);
const manifestFile = (root, id) => path.join(scenario(root, id), "scenario.json");

function invoke(program, args, status, nodeArgs = []) {
  const result = spawnSync(process.execPath, [...nodeArgs, program, ...args], { encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr + result.stdout);
  return result;
}

function rejectUnchanged(root, args, status, expected, nodeArgs = []) {
  const before = snapshot(root);
  const result = invoke(script, args, status, nodeArgs);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, expected);
  assert.deepEqual(snapshot(root), before);
}

function fingerprint(root, id) {
  const result = invoke(validator, [root, id, "--json"], 0);
  return JSON.parse(result.stdout).definition.sha256;
}

test("the draft changes only owned identifiers and both definitions resolve in one Core catalog", t => {
  const root = copyLibrary(t);
  const originalDir = scenario(root);
  const manifest = read(manifestFile(root));
  const oldMap = path.join(originalDir, manifest.map.file);
  const map = read(oldMap);
  manifest.map.file = "design-notes/local-map.json";
  manifest.map.id = midway + ".custom-map";
  manifest.designNote = "Midway · variante — midway-1942.map";
  map.id = manifest.map.id;
  fs.mkdirSync(path.join(originalDir, "design-notes"));
  write(path.join(originalDir, manifest.map.file), map);
  fs.unlinkSync(oldMap);
  write(manifestFile(root), manifest);
  const deploymentFile = path.join(originalDir, manifest.deployment.file);
  const deployment = read(deploymentFile);
  deployment.groups[0].designNote = "midway-1942.instance." + deployment.groups[0].id;
  write(deploymentFile, deployment);
  fs.writeFileSync(path.join(originalDir, "design-notes", "notes.txt"), manifest.designNote);

  const before = snapshot(root);
  const output = invoke(script, [root, midway, draftId], 0);
  assert.equal(output.stderr, "");
  assert.ok(output.stdout.includes(scenario(root, draftId)));
  const draft = scenario(root, draftId);
  const compared = snapshot(root).filter(([file]) => file !== "scenarios/" + draftId &&
    !file.startsWith("scenarios/" + draftId + "/"));
  assert.deepEqual(compared, before);

  const changedFiles = new Map([["scenario.json", manifest]]);
  for (const field of ["deployment", "balance", "map", "objectives"]) {
    const { file, id } = manifest[field];
    const newId = draftId + id.slice(midway.length);
    changedFiles.set(file, { ...read(path.join(originalDir, file)), id: newId });
    manifest[field].id = newId;
  }
  for (const resource of ["colors.json", "map-representation.json", "historical-inset.json", "deployment/roles.json"]) {
    const file = path.join(originalDir, resource);
    if (fs.existsSync(file)) changedFiles.set(resource, { ...read(file), scenarioId: draftId });
  }
  manifest.id = draftId;
  const originalFiles = snapshot(originalDir);
  const draftFiles = snapshot(draft);
  assert.deepEqual(draftFiles.map(([file]) => file), originalFiles.map(([file]) => file));
  for (const [file, contents] of originalFiles) {
    if (changedFiles.has(file)) assert.deepEqual(read(path.join(draft, file)), changedFiles.get(file));
    else assert.deepEqual(fs.lstatSync(path.join(draft, file)).isFile() ? fs.readFileSync(path.join(draft, file)) : null, contents);
  }

  const sourceHash = fingerprint(root, midway);
  const draftHash = fingerprint(root, draftId);
  assert.notEqual(sourceHash, draftHash);
  assert.ok(output.stdout.includes(sourceHash));
  assert.ok(output.stdout.includes(draftHash));
  const catalogFile = path.join(path.dirname(root), "catalog.json");
  write(catalogFile, [{ id: midway, launchBase: "./" }, { id: draftId, launchBase: "design/" }]);
  const loadCatalog = () => createCatalog({ file: catalogFile, library: root });
  const catalog = loadCatalog();
  const sourceContext = catalog.resolve("/api/config").route.current;
  const draftContext = catalog.resolve("/design/api/config").route.current;
  assert.equal(sourceContext.format.metadata.definition.sha256, sourceHash);
  assert.equal(draftContext.format.metadata.definition.sha256, draftHash);
  assert.equal(sourceContext.scenario.manifest.id, midway);
  assert.equal(draftContext.scenario.manifest.id, draftId);
  const trace = ".instance." + deployment.groups[0].id;
  assert.equal(sourceContext.scenario.elements.get(midway + trace), deployment.groups[0].typeId);
  assert.equal(draftContext.scenario.elements.get(draftId + trace), deployment.groups[0].typeId);
  assert.equal(draftContext.scenario.elements.has(midway + trace), false);
  for (const field of ["units", "counters", "artwork"]) {
    assert.deepEqual(draftContext.scenario[field], sourceContext.scenario[field]);
  }

  const objectivesFile = path.join(draft, changedFiles.get("scenario.json").objectives.file);
  const objectives = read(objectivesFile);
  objectives.fullMinutes += 15;
  write(objectivesFile, objectives);
  const after = loadCatalog();
  assert.equal(after.main.current.format.metadata.definition.sha256, sourceHash);
  assert.notEqual(after.resolve("/design/").route.current.format.metadata.definition.sha256, draftHash);
  assert.equal(after.resolve("/design/").route.current.scenario.objectives.fullMinutes, objectives.fullMinutes);
  assert.equal(after.main.current.scenario.objectives.fullMinutes, objectives.fullMinutes - 15);
});

test("a compatible Library without the optional chart can also create a draft", t => {
  const root = copyLibrary(t, library);
  const mapFile = path.join(scenario(root), read(manifestFile(root)).map.file);
  const map = read(mapFile);
  delete map.chart;
  write(mapFile, map);
  invoke(script, [root, midway, draftId], 0);
  assert.notEqual(fingerprint(root, midway), fingerprint(root, draftId));
  assert.equal(Object.hasOwn(read(path.join(scenario(root, draftId), "map.json")), "chart"), false);
});

test("help and invalid arguments are distinct from invalid paths", t => {
  const root = copyLibrary(t);
  assert.match(invoke(script, ["--help"], 0).stdout, /LIBRARY_DIR SOURCE_ID DRAFT_ID/);
  rejectUnchanged(root, [root, midway], 2, /two lowercase scenario IDs/);
  for (const id of ["../draft", "x\\draft", "draft/other", "UPPER", "draft.", "nul.json"]) {
    rejectUnchanged(root, [root, midway, id], 2, /two lowercase scenario IDs/);
  }
  rejectUnchanged(root, [root, "../midway-1942", draftId], 2, /two lowercase scenario IDs/);
  rejectUnchanged(root, [path.join(root, "missing"), midway, draftId], 1, /Could not create scenario draft/);
});

test("existing files and directories and reserved identities remain intact", t => {
  const root = copyLibrary(t);
  fs.mkdirSync(scenario(root, "existing-directory"));
  fs.writeFileSync(scenario(root, "existing-file"), "keep this file");
  for (const id of [midway, "existing-directory", "existing-file"]) {
    rejectUnchanged(root, [root, midway, id], 1, /Destination already exists/);
  }
  rejectUnchanged(root, [root, midway, "t05a-circuit"], 1, /Unsupported ruleset or version:.*t05a-circuit/);
  fs.renameSync(scenario(root), scenario(root, "another-source"));
  rejectUnchanged(root, [root, "another-source", midway], 1, /Reserved scenario ID: midway-1942/);
});

test("a linked scenario directory cannot be used to read outside the design copy", t => {
  const root = copyLibrary(t);
  const outside = path.join(path.dirname(root), "outside-scenario");
  fs.renameSync(scenario(root), outside);
  const before = snapshot(outside);
  fs.symlinkSync(outside, scenario(root), "junction");
  rejectUnchanged(root, [root, midway, draftId], 1, /Use a regular directory/);
  assert.deepEqual(snapshot(outside), before);
});

test("incomplete and incompatible source definitions are rejected without output", async t => {
  await t.test("missing scenario data", t => {
    const root = copyLibrary(t);
    const { file } = read(manifestFile(root)).objectives;
    fs.unlinkSync(path.join(scenario(root), file));
    rejectUnchanged(root, [root, midway, draftId], 1, /objectives\.json.*missing Library file/);
  });
  await t.test("unsupported family", t => {
    const root = copyLibrary(t);
    const manifest = read(manifestFile(root));
    manifest.ruleset = "test.air-navigation";
    write(manifestFile(root), manifest);
    rejectUnchanged(root, [root, midway, draftId], 1, /Unsupported scenario family/);
  });
  await t.test("invalid asset path", t => {
    const root = copyLibrary(t);
    const manifest = read(manifestFile(root));
    manifest.map.file = "../map.json";
    write(manifestFile(root), manifest);
    rejectUnchanged(root, [root, midway, draftId], 1, /Invalid scenario data reference/);
  });
  await t.test("unknown catalog type", t => {
    const root = copyLibrary(t);
    const file = path.join(scenario(root), read(manifestFile(root)).deployment.file);
    const deployment = read(file);
    deployment.groups[0].typeId = "test.missing-unit";
    write(file, deployment);
    rejectUnchanged(root, [root, midway, draftId], 1, /Unknown unit ID: test\.missing-unit/);
  });
});

test("a new ID colliding with a catalog content ID fails draft validation", t => {
  const root = copyLibrary(t);
  const category = path.join(root, "units", "naval");
  const example = fs.readdirSync(category).find(name => name.endsWith(".json"));
  write(path.join(category, "e02-collision.json"), { ...read(path.join(category, example)), id: draftId + ".map" });
  fingerprint(root, midway);
  rejectUnchanged(root, [root, midway, draftId], 1, /Duplicate content ID: design\.midway-variant\.map/);
});

test("a failed manifest move cleans up a destination that already received its data", t => {
  const root = copyLibrary(t);
  const preload = path.join(path.dirname(root), "fail-manifest.cjs");
  fs.writeFileSync(preload, `
const fs = require("node:fs");
const path = require("node:path");
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (to === ${JSON.stringify(manifestFile(root, draftId))}) {
    if (!fs.existsSync(path.join(path.dirname(to), "map.json"))) throw new Error("Map was not moved first");
    throw new Error("Injected manifest move failure");
  }
  return rename(from, to);
};
`);
  rejectUnchanged(root, [root, midway, draftId], 1, /Injected manifest move failure/, ["--require", preload]);
});

test("concurrent requests for the same draft leave exactly one complete scenario", async t => {
  const root = copyLibrary(t);
  const run = promisify(execFile);
  const args = [script, root, midway, draftId];
  const results = await Promise.allSettled([
    run(process.execPath, args, { timeout: 10000 }),
    run(process.execPath, args, { timeout: 10000 })
  ]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const { reason } = results.find(result => result.status === "rejected");
  assert.equal(reason.code, 1, reason.stderr);
  assert.match(reason.stderr, /Destination already exists/);
  assert.deepEqual(fs.readdirSync(root).sort(), ["scenarios", "units"]);
  assert.notEqual(fingerprint(root, midway), fingerprint(root, draftId));
});
