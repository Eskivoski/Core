"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { loadScenario, loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { library, midway, synthetic, temporary, variant } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const script = path.join(core, "scripts", "validate-scenario.cjs");
const scenarioDir = "scenarios/" + midway;
const manifestFile = scenarioDir + "/scenario.json";
const air = "battle-of-britain-1940";
const airManifest = `scenarios/${air}/scenario.json`;
const historicalFlag = "--historical-pilot";
const referenceLibrary = process.env.E05_LIBRARY_DIR;
const referenceOptions = { skip: !referenceLibrary && "Set E05_LIBRARY_DIR to the ninth-wave Library export" };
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

function run(root, status, id = midway, ...flags) {
  const before = snapshot(root);
  const child = invoke(root, [root, id, ...flags, "--json"], status);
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

function fileFor(root, field, manifest = manifestFile) {
  return path.posix.join(path.posix.dirname(manifest), read(path.join(root, manifest))[field].file);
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
  assert.match(invoke(root, ["--help"], 0).stdout, /LIBRARY_DIR SCENARIO_ID \[--historical-pilot\]/);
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

test("the opt-in reports both reference fingerprints in the original JSON format", referenceOptions, t => {
  const root = copyLibrary(t, referenceLibrary);
  const midwayReport = run(root, 0);
  assert.deepEqual(run(root, 0, midway, historicalFlag), midwayReport);
  assert.equal(midwayReport.definition.sha256, "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de");
  const expectedAir = { ok: true, scenarioId: air, version: 1, ruleset: "air.sector", rulesVersion: 1,
    definition: { schemaVersion: 1, sha256: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75" } };
  assert.deepEqual(run(root, 0, air, historicalFlag), expectedAir);
  assert.deepEqual(run(root, 1, air).error, { code: "unsupported-family", file: airManifest, field: "ruleset",
    message: 'Unsupported scenario family "air.sector". Supported: aeronaval.midway.' });

  change(root, fileFor(root, "objectives", airManifest), data => { data.rounds = 3; });
  const { scenario } = loadScenarioWithAdapter(root, air,
    identity => selectAdapter(identity, { enableHistoricalPilot: true }));
  const expectedDraft = definitionFor(scenario);
  assert.notDeepEqual(expectedDraft, expectedAir.definition);
  assert.deepEqual(run(root, 0, air, historicalFlag), { ...expectedAir, definition: expectedDraft });
  assert.deepEqual(run(root, 0, midway, historicalFlag), midwayReport);
});

test("the opt-in rejects the circuit and crossed or aliased historical identities", referenceOptions, t => {
  const root = copyLibrary(t, referenceLibrary);
  const circuit = "t05a-circuit";
  const circuitDir = `scenarios/${circuit}`;
  fs.cpSync(path.join(__dirname, "fixtures/t05a", circuitDir), path.join(root, circuitDir), { recursive: true });
  const circuitError = run(root, 1, circuit, historicalFlag).error;
  assert.equal(circuitError.code, "unsupported-family");
  assert.equal(circuitError.file, circuitDir + "/scenario.json");
  assert.equal(circuitError.field, "ruleset");

  for (const [file, id, ruleset, field] of [
    [manifestFile, midway, "air.sector", "id"],
    [airManifest, air, "aeronaval.midway", "ruleset"]
  ]) {
    change(root, file, data => { data.ruleset = ruleset; });
    const error = run(root, 1, id, historicalFlag).error;
    assert.equal(error.code, "invalid-content");
    assert.equal(error.file, file);
    assert.equal(error.field, field);
    assert.match(error.message, /^Unsupported ruleset or version/);
  }

  const alias = "air-pilot-alias";
  const aliasFile = `scenarios/${alias}/scenario.json`;
  fs.mkdirSync(path.dirname(path.join(root, aliasFile)));
  write(path.join(root, aliasFile), { ...read(path.join(root, airManifest)), id: alias, ruleset: "air.sector" });
  const error = run(root, 1, alias, historicalFlag).error;
  assert.equal(error.file, aliasFile);
  assert.equal(error.field, "id");
  assert.match(error.message, /^Unsupported ruleset or version/);
});

test("historical manifest and referenced data errors identify the file and field", referenceOptions, t => {
  const root = copyLibrary(t, referenceLibrary);
  const deployment = fileFor(root, "deployment", airManifest);
  const objectives = fileFor(root, "objectives", airManifest);
  const cases = [
    [airManifest, "id", data => { data.id = midway; }],
    [airManifest, "schemaVersion", data => { data.schemaVersion = 2; }],
    [airManifest, "version", data => { data.version = 0; }],
    [airManifest, "rulesVersion", data => { data.rulesVersion = 2; }],
    [airManifest, "modes", data => { data.modes = ["ai"]; }],
    [airManifest, "deployment", data => { delete data.deployment; }],
    [deployment, "id", data => { data.id = "air.other-deployment"; }],
    [objectives, "schemaVersion", data => { data.schemaVersion = 2; }]
  ];
  for (const [file, field, edit] of cases) {
    const original = read(path.join(root, file));
    change(root, file, edit);
    const { error } = run(root, 1, air, historicalFlag);
    assert.equal(error.code, "invalid-content");
    assert.equal(error.file, file);
    assert.equal(error.field, field);
    write(path.join(root, file), original);
  }

  const source = path.join(root, objectives);
  fs.writeFileSync(source, "{");
  assert.deepEqual(run(root, 1, air, historicalFlag).error,
    { code: "invalid-json", file: objectives, message: "Correct the JSON syntax." });
  fs.unlinkSync(source);
  assert.deepEqual(run(root, 1, air, historicalFlag).error, { code: "missing-file", file: objectives,
    message: "Restore the missing Library file or correct its reference." });
});

test("the historical simulation diagnoses aircraft, bases, sectors, rounds and scoring", referenceOptions, t => {
  const root = copyLibrary(t, referenceLibrary);
  const cases = [
    ["deployment", "aircraft", data => { delete data.aircraft; }],
    ["deployment", "aircraft", data => { data.aircraft.pop(); }],
    ["deployment", "aircraft[].id", data => { data.aircraft[1].id = data.aircraft[0].id; }],
    ["deployment", "aircraft[].typeId", data => { data.aircraft[0].typeId = "missing.aircraft"; }],
    ["deployment", "aircraft[].base and aircraft[].side", data => { data.aircraft[0].base = data.aircraft[1].base; }],
    ["map", "bases", data => { delete data.bases; }],
    ["map", "bases[].side", data => { data.bases[0].side = "unknown"; }],
    ["map", "sectors", data => { data.sectors.pop(); }],
    ["map", "sectors[].id", data => { data.sectors[1].id = data.sectors[0].id; }],
    ["map", "sectors[].lat or sectors[].lon", data => { data.sectors[0].lat = 91; }],
    ["objectives", "rounds", data => { delete data.rounds; }],
    ["objectives", "rounds", data => { data.rounds = 101; }],
    ["balance", "pointsPerRound", data => { data.pointsPerRound = 0; }],
    ["balance", "pointsPerRound", data => { data.pointsPerRound = Number.MAX_SAFE_INTEGER; }]
  ];
  for (const [reference, field, edit] of cases) {
    const file = fileFor(root, reference, airManifest);
    const original = read(path.join(root, file));
    change(root, file, edit);
    const { error } = run(root, 1, air, historicalFlag);
    assert.equal(error.code, "invalid-content", `${reference}.${field}: ${error.message}`);
    assert.equal(error.file, file, error.message);
    assert.equal(error.field, field, error.message);
    write(path.join(root, file), original);
  }
});

test("E02 cannot publish or leave a Midway draft under the reserved historical ID", t => {
  const root = copyLibrary(t);
  fs.rmSync(path.join(root, "scenarios", air), { recursive: true, force: true });
  const before = snapshot(root);
  const draftScript = path.join(core, "scripts", "create-scenario-draft.cjs");
  const child = spawnSync(process.execPath, [draftScript, root, midway, air], {
    cwd: core, encoding: "utf8", timeout: 5000
  });
  assert.ifError(child.error);
  assert.equal(child.status, 1, child.stdout + child.stderr);
  assert.equal(child.stdout, "");
  assert.match(child.stderr, /Unsupported ruleset or version: aeronaval\.midway v1 for battle-of-britain-1940/);
  assert.deepEqual(snapshot(root), before);
});
