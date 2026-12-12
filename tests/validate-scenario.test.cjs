"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { library, midway, synthetic, temporary, variant } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const script = path.join(core, "scripts", "validate-scenario.cjs");
const scenarioDir = "scenarios/" + midway;
const manifestFile = scenarioDir + "/scenario.json";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

function snapshot(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true })
    .map(entry => {
      const file = path.join(entry.parentPath, entry.name);
      return [path.relative(root, file), entry.isFile() ? fs.readFileSync(file) : null];
    }).sort(([a], [b]) => a.localeCompare(b));
}

function invoke(root, args, status) {
  const allowed = [core, root].map(dir => "--allow-fs-read=" + dir);
  const savePath = path.join(path.dirname(root), "unused-saves");
  const child = spawnSync(process.execPath, ["--permission", ...allowed, script, ...args], {
    cwd: core, encoding: "utf8", timeout: 5000,
    env: { ...process.env, DATA_DIR: savePath, SCENARIO_CATALOG_FILE: path.join(savePath, "catalog.json") }
  });
  assert.ifError(child.error);
  assert.equal(child.status, status, child.stderr + child.stdout);
  return child;
}

function run(root, status, id = midway) {
  const before = snapshot(root);
  const child = invoke(root, [root, id, "--json"], status);
  assert.deepEqual(snapshot(root), before);
  assert.equal(child.stderr, "");
  const report = JSON.parse(child.stdout);
  assert.equal(report.ok, status === 0);
  assert.equal(report.scenarioId, id);
  return report;
}

function copyLibrary(t, source = library) {
  const root = path.join(temporary(t), "Library working copy");
  const dirs = ["assets", "scenarios", "units"].filter(dir => fs.existsSync(path.join(source, dir)));
  const before = dirs.map(dir => snapshot(path.join(source, dir)));
  for (const dir of dirs) fs.cpSync(path.join(source, dir), path.join(root, dir), { recursive: true });
  t.after(() => assert.deepEqual(dirs.map(dir => snapshot(path.join(source, dir))), before));
  return root;
}

function change(root, file, edit) {
  const filename = path.join(root, file);
  const data = read(filename);
  edit(data);
  write(filename, data);
}

function fileFor(root, field) {
  return scenarioDir + "/" + read(path.join(root, manifestFile))[field].file;
}

test("preflight reports the resolved Library definition and accepts paths with spaces", t => {
  const root = copyLibrary(t);
  const expected = loadScenario(root, midway);
  const { version, ruleset, rulesVersion } = expected.manifest;
  assert.deepEqual(run(root, 0), { ok: true, scenarioId: midway, version, ruleset, rulesVersion,
    definition: definitionFor(expected) });
  const before = snapshot(root);
  const text = invoke(root, [root, midway], 0);
  assert.match(text.stdout, /Valid scenario midway-1942/);
  assert.ok(text.stdout.includes(definitionFor(expected).sha256));
  assert.equal(text.stderr, "");
  assert.deepEqual(snapshot(root), before);
});

test("the published M04 and pre-chart packages keep their Core fingerprints", { skip: !process.env.M04_LIBRARY_DIR }, t => {
  const current = copyLibrary(t, path.resolve(process.env.M04_LIBRARY_DIR));
  const previous = copyLibrary(t);
  assert.equal(run(current, 0).definition.sha256, "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de");
  assert.equal(run(previous, 0).definition.sha256, "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd");
});

test("preflight shares the production catalog's adapter selection for Midway variants", t => {
  const root = variant(temporary(t), "variant", 2, 2);
  const catalog = id => createCatalog({ library: root, singleId: id });
  const expected = catalog(synthetic).main.current.format.metadata.definition;
  assert.deepEqual(run(root, 0, synthetic).definition, expected);

  const reserved = "t05a-circuit";
  const scenarios = path.join(root, "scenarios");
  const directory = path.join(scenarios, synthetic);
  const { deployment, balance, map, objectives } = read(path.join(directory, "scenario.json"));
  for (const relative of ["scenario.json", deployment.file, balance.file, map.file, objectives.file]) {
    const file = path.join(directory, relative);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replaceAll(synthetic, reserved));
  }
  fs.renameSync(directory, path.join(scenarios, reserved));

  const rejection = /Unsupported ruleset or version: aeronaval\.midway v1 for t05a-circuit/;
  assert.throws(() => catalog(reserved), rejection);
  const report = run(root, 1, reserved);
  assert.equal(report.definition, undefined);
  assert.equal(report.error.file, "scenarios/t05a-circuit/scenario.json");
  assert.equal(report.error.field, "id or rulesVersion");
  assert.match(report.error.message, rejection);
});

test("an unresolved unit reference points to the deployment and includes the missing type ID", t => {
  const root = copyLibrary(t);
  const file = fileFor(root, "deployment");
  change(root, file, data => { data.groups[0].typeId = "test.missing-unit"; });
  assert.deepEqual(run(root, 1).error, { code: "invalid-content", file,
    field: "surface[].typeId or groups[].typeId", message: "Unknown unit ID: test.missing-unit" });
});

test("an asset ID mismatch points to the manifest's actual referenced file", t => {
  const root = copyLibrary(t);
  const file = fileFor(root, "objectives");
  change(root, file, data => { data.id = "other.objectives"; });
  assert.deepEqual(run(root, 1).error, { code: "invalid-content", file, field: "id", message: "Data ID does not match manifest" });
});

test("duplicate instance IDs are identified across surface units and aircraft groups", t => {
  const root = copyLibrary(t);
  const file = fileFor(root, "deployment");
  change(root, file, data => { data.groups[0].id = data.surface[0].id; });
  const error = run(root, 1).error;
  assert.equal(error.file, file);
  assert.equal(error.field, "surface[].id or groups[].id");
  assert.match(error.message, /^Duplicate content ID: midway-1942\.instance\./);
});

test("Core rejects the airfield-only roster before play", t => {
  const root = copyLibrary(t);
  const file = fileFor(root, "deployment");
  change(root, file, data => {
    data.surface = data.surface.filter(entry => entry.id === "midway");
    data.groups = data.groups.filter(entry => entry.base === "midway");
  });
  const error = run(root, 1).error;
  assert.equal(error.file, file);
  assert.equal(error.field, "surface and groups");
  assert.match(error.message, /Midway full \(AI\/PvP\) requires a carrier for jp/);
});

test("an invalid chart produces a diagnostic with the map path", t => {
  const root = copyLibrary(t, process.env.M04_LIBRARY_DIR || library);
  const file = fileFor(root, "map");
  change(root, file, data => { data.chart = null; });
  assert.deepEqual(run(root, 1).error, { code: "invalid-content", file, field: "chart", message: "Invalid chart fields" });
});

test("missing scenario data and missing artwork identify the missing path", t => {
  const root = copyLibrary(t);
  const file = fileFor(root, "objectives");
  const bytes = fs.readFileSync(path.join(root, file));
  fs.unlinkSync(path.join(root, file));
  assert.deepEqual(run(root, 1).error, { code: "missing-file", file,
    message: "Restore the missing Library file or correct its reference." });
  fs.writeFileSync(path.join(root, file), bytes);

  const silhouette = read(path.join(root, "units/air/wildcat.json")).silhouette;
  fs.unlinkSync(path.join(root, silhouette));
  const error = run(root, 1).error;
  assert.equal(error.code, "missing-file");
  assert.equal(error.file, silhouette);
});

test("unsupported families are called out before their deployment is read", t => {
  const root = temporary(t);
  const id = "t05a-circuit";
  const file = "scenarios/" + id + "/scenario.json";
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.copyFileSync(path.join(__dirname, "fixtures/t05a", file), path.join(root, file));
  assert.deepEqual(run(root, 1, id).error, { code: "unsupported-family", file, field: "ruleset",
    message: 'Unsupported scenario family "test.air-navigation". Supported: aeronaval.midway.' });
});

test("invalid manifests and unsupported Midway rules versions produce content failures", t => {
  const root = copyLibrary(t);
  change(root, manifestFile, data => { data.rulesVersion += 1; });
  const error = run(root, 1).error;
  assert.equal(error.field, "id or rulesVersion");
  assert.match(error.message, /Unsupported ruleset or version: aeronaval\.midway v2/);
  fs.writeFileSync(path.join(root, manifestFile), "throw new Error('scenario-code-marker')");
  assert.deepEqual(run(root, 1).error, { code: "invalid-json", file: manifestFile, message: "Correct the JSON syntax." });
});

test("help and argument errors are distinct from content failures", t => {
  const root = temporary(t);
  assert.match(invoke(root, ["--help"], 0).stdout, /LIBRARY_DIR SCENARIO_ID/);
  const missing = invoke(root, [root], 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /LIBRARY_DIR SCENARIO_ID/);
  const badId = invoke(root, [root, "../other", "--json"], 2);
  assert.equal(badId.stderr, "");
  assert.equal(JSON.parse(badId.stdout).error.code, "invalid-arguments");
  const absent = invoke(root, [root, midway], 1);
  assert.equal(absent.stdout, "");
  assert.ok(absent.stderr.includes(manifestFile));
  assert.deepEqual(snapshot(root), []);
});
