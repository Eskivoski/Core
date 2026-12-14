"use strict";

const assert = require("node:assert/strict");
const { execFile, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { promisify } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const script = path.join(__dirname, "../scripts/create-design-copy.cjs");
const air = "battle-of-britain-1940";
const release = path.resolve(process.env.E06_LIBRARY_DIR || library);
const samples = [
  [midway, { fullMinutes: 400, demoMinutes: 300 },
    "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
    "52e5d6f36aa9ab0804afe853a6f6d95e7bbc47ac1d0cdc3f66459dc23f622234"],
  [air, { rounds: 3 },
    "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75",
    "a90f5f4d7496c34f15a06b240230a746409f89c0b67e1c97fb211712b96b4638"]
];
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const hash = scenario => definitionFor(scenario).sha256;

function load(root, id) {
  const { scenario, adapter } = loadScenarioWithAdapter(root, id,
    identity => selectAdapter(identity, { enableHistoricalPilot: true }));
  adapter.createSimulation(scenario);
  return scenario;
}

function snapshot(root) {
  const files = new Map();
  for (const entry of fs.readdirSync(root, { withFileTypes: true, recursive: true })) {
    const file = path.join(entry.parentPath, entry.name);
    files.set(path.relative(root, file).split(path.sep).join("/"),
      entry.isFile() ? fs.readFileSync(file) : entry.isSymbolicLink() ? fs.readlinkSync(file) : null);
  }
  return files;
}

function fixture(t, sample = samples[0]) {
  const root = temporary(t);
  const source = path.join(root, "Source Library");
  const proposal = path.join(root, "Private proposal.json");
  const target = path.join(root, "New Library");
  for (const dir of ["scenarios", "units"]) {
    fs.cpSync(path.join(release, dir), path.join(source, dir), { recursive: true });
  }
  const [scenarioId, objectives, baseDefinitionSha256] = sample;
  write(proposal, { schemaVersion: 1, scenarioId, baseDefinitionSha256, objectives });
  return { root, source, proposal, target, args: [source, proposal, target] };
}

function invoke(args, status = 0, preload) {
  const options = preload ? ["--require", preload] : [];
  const result = spawnSync(process.execPath, [...options, script, ...args], { encoding: "utf8", timeout: 15000 });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr + result.stdout);
  if (status) assert.equal(result.stdout, "");
  else assert.equal(result.stderr, "");
  return result;
}

function reject(f, reason, args = f.args, preload) {
  const before = snapshot(f.root);
  assert.match(invoke(args, 1, preload).stderr, reason);
  assert.deepEqual(snapshot(f.root), before);
}

for (const sample of samples) {
  const [id, objectives, before, after] = sample;
  test(id + " changes only the proposed duration and remains usable without the source", t => {
    const { source, proposal, target, args } = fixture(t, sample);
    const sibling = id === midway ? air : midway;
    const selected = load(source, id);
    const unchanged = load(source, sibling);
    assert.equal(hash(selected), before);
    const original = snapshot(source);
    const input = fs.readFileSync(proposal);
    const { stdout } = invoke(args);
    assert.deepEqual(snapshot(source), original);
    assert.deepEqual(fs.readFileSync(proposal), input);
    fs.renameSync(source, source + "-offline");
    const revised = load(target, id);
    assert.equal(hash(revised), after);
    assert.deepEqual(revised, { ...selected, objectives: { ...selected.objectives, ...objectives } });
    assert.deepEqual(load(target, sibling), unchanged);
    for (const value of [target, before, after, hash(unchanged)]) assert.ok(stdout.includes(value));
    const data = [...snapshot(target)].filter(([, bytes]) => bytes);
    assert.equal(data.length, 68);
    for (const [file, bytes] of data) {
      assert.match(file, /\.(json|svg)$/);
      assert.equal(fs.lstatSync(path.join(target, file)).nlink, 1);
      if (file !== "scenarios/" + id + "/objectives.json") assert.deepEqual(bytes, original.get(file), file);
    }
  });
}

test("follows manifest references and leaves unrelated content and unused catalog entries behind", t => {
  const { args, source, proposal, target } = fixture(t);
  const dir = path.join(source, "scenarios", midway);
  const manifest = read(path.join(dir, "scenario.json"));
  const objectives = read(path.join(dir, manifest.objectives.file));
  manifest.objectives.file = "notes/timing.json";
  fs.mkdirSync(path.join(dir, "notes"));
  write(path.join(dir, "scenario.json"), manifest);
  const timing = JSON.stringify({ ...objectives, notes: { demoMinutes: 12, text: 'Review } "demoMinutes":360' } })
    .replace('"fullMinutes":420', '"fullMinutes": 4.20e2')
    .replace('"demoMinutes":360', '"demo\\u004dinutes" : 360')
    .replace('"notes":', '"serial":9007199254740993,\r\n"notes":');
  fs.writeFileSync(path.join(dir, manifest.objectives.file), timing);
  fs.mkdirSync(path.join(source, ".git"));
  fs.writeFileSync(path.join(source, ".git", "config"), "private");
  fs.writeFileSync(path.join(dir, "notes", "tool.exe"), "unrelated");
  fs.writeFileSync(path.join(dir, "notes", "private.json"), "unrelated");
  fs.writeFileSync(path.join(source, "units/air/silhouettes/unused.svg"), "<script/>");
  write(path.join(source, "units/air/unused.json"), { id: "unused", schemaVersion: 1 });
  const selected = load(source, midway);
  write(proposal, { ...read(proposal), baseDefinitionSha256: hash(selected),
    objectives: { fullMinutes: 420, demoMinutes: 420 } });
  const before = snapshot(source);
  invoke(args);
  assert.deepEqual(snapshot(source), before);
  assert.deepEqual(load(target, midway), { ...selected, objectives: { ...selected.objectives, demoMinutes: 420 } });
  const files = snapshot(target);
  assert.equal(files.get("scenarios/" + midway + "/notes/timing.json").toString(), timing.replace(" : 360", " : 420"));
  assert.ok(!files.has("scenarios/" + midway + "/objectives.json"));
  for (const key of files.keys()) assert.doesNotMatch(key, /unused|private|\.git|\.exe|cartography|README/);
});

test("help, usage and an invalid UTF-8 or malformed proposal produce distinct diagnostics", t => {
  assert.match(invoke(["--help"]).stdout, /SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY/);
  for (const args of [[], ["a", "b"], ["a", "--json", "b"], ["a", "b", "c", "d"]]) {
    assert.match(invoke(args, 2).stderr, /SOURCE_LIBRARY/);
  }
  const f = fixture(t);
  const valid = fs.readFileSync(f.proposal, "utf8");
  fs.writeFileSync(f.proposal, Buffer.from([255, 254]));
  reject(f, /UTF-8/);
  for (const text of [valid + "{}", "{", "[]", "null"]) {
    fs.writeFileSync(f.proposal, text);
    reject(f, /Could not create design copy/);
  }
  for (const text of [valid.replace("{", '{"schemaVersion":2,'),
    valid.replace('"demoMinutes"', '"demo\\u004dinutes":45,"demoMinutes"')]) {
    fs.writeFileSync(f.proposal, text);
    reject(f, /Duplicate/);
  }
});

test("rejects stale, unsupported, incomplete, extended and unchanged proposals", t => {
  const f = fixture(t);
  const original = read(f.proposal);
  for (const [change, error] of [
    [{ schemaVersion: "1" }, /schemaVersion/], [{ scenarioId: "t05a-circuit" }, /scenarioId/],
    [{ scenarioId: "design-variant" }, /scenarioId/], [{ baseDefinitionSha256: "wrong" }, /baseDefinitionSha256/],
    [{ baseDefinitionSha256: "0".repeat(64) }, /Stale/], [{ file: "new.json" }, /proposal fields/],
    [{ objectives: null }, /objectives fields/], [{ objectives: [] }, /objectives fields/],
    [{ objectives: { rounds: 3 } }, /objectives fields/], [{ objectives: { fullMinutes: 400 } }, /objectives fields/],
    [{ objectives: { ...original.objectives, airfieldVictoryTarget: "midway" } }, /objectives fields/],
    [{ objectives: { demoMinutes: 301, fullMinutes: 300 } }, /exceed/],
    [{ objectives: { fullMinutes: 420, demoMinutes: 360 } }, /must change/]
  ]) {
    write(f.proposal, { ...original, ...change });
    reject(f, error);
  }
  for (const value of [0, -1, 0.1, "1", true, null, Number.MAX_SAFE_INTEGER + 1]) {
    write(f.proposal, { ...original, objectives: { ...original.objectives, fullMinutes: value } });
    reject(f, /positive safe integer/);
  }
  fs.writeFileSync(f.proposal, JSON.stringify(original).replace("400", "400.00000000000000001"));
  reject(f, /positive safe integer/);
  write(f.proposal, { ...original, objectives: { fullMinutes: Number.MAX_SAFE_INTEGER, demoMinutes: 1 } });
  invoke(f.args);
  assert.equal(load(f.target, midway).objectives.fullMinutes, Number.MAX_SAFE_INTEGER);
});

test("air limits cover both endpoints and the resolved maximum score", t => {
  const f = fixture(t, samples[1]);
  const original = read(f.proposal);
  for (const rounds of [0, 3.2, "2", 101, 4]) {
    write(f.proposal, { ...original, objectives: { rounds } });
    reject(f, /rounds|must change/);
  }
  for (const rounds of [1, 100]) {
    write(f.proposal, { ...original, objectives: { rounds } });
    const target = f.target + rounds;
    invoke([f.source, f.proposal, target]);
    assert.equal(load(target, air).objectives.rounds, rounds);
  }
  const file = path.join(f.source, "scenarios", air, "deployment/balance.json");
  write(file, { ...read(file), pointsPerRound: Math.floor(Number.MAX_SAFE_INTEGER / 4) });
  write(f.proposal, { ...original, baseDefinitionSha256: hash(load(f.source, air)), objectives: { rounds: 5 } });
  reject(f, /Maximum score/);
});

test("rejects broken siblings, crossed identities and unsupported artwork", t => {
  const f = fixture(t);
  const dir = path.join(f.source, "scenarios", air);
  const file = path.join(dir, "scenario.json");
  const manifest = read(file);
  write(file, { ...manifest, ruleset: "aeronaval.midway" });
  reject(f, /Unsupported ruleset/);
  write(file, { ...manifest, map: { ...manifest.map, file: "../map.json" } });
  reject(f, /Invalid map reference/);
  write(file, manifest);
  const artwork = path.join(f.source, "units/naval/silhouettes/carrier.svg");
  fs.appendFileSync(artwork, "<script/>");
  reject(f, /static silhouette/);
  fs.copyFileSync(path.join(release, "units/naval/silhouettes/carrier.svg"), artwork);
  const unit = path.join(f.source, "units/air/wildcat.json");
  const type = read(unit);
  write(unit, { ...type, silhouette: "scenarios/other.svg" });
  reject(f, /silhouette path/);
  write(unit, type);
  write(path.join(dir, manifest.objectives.file), { ...read(path.join(dir, manifest.objectives.file)), rounds: 0 });
  reject(f, /Invalid round count/);
  fs.unlinkSync(file);
  reject(f, /Missing design file/);
});

test("overlap, missing parents and occupied destinations cannot overwrite existing files", t => {
  const f = fixture(t);
  const nested = path.join(f.source, "nested");
  const inside = path.join(f.source, "proposal.json");
  fs.copyFileSync(f.proposal, inside);
  reject(f, /overlapping/, [f.source, inside, f.target]);
  reject(f, /overlapping/, [f.source, f.proposal, nested]);
  reject(f, /ENOENT/, [f.source, f.proposal, path.join(f.target, "missing")]);
  fs.mkdirSync(f.target);
  for (const target of [f.target, f.source, f.root, f.proposal]) {
    reject(f, /already exists/, [f.source, f.proposal, target]);
  }
  fs.writeFileSync(path.join(f.target, "mine"), "keep");
  reject(f, /already exists/);
});

test("rejects junctions in every path and hard-linked files", t => {
  const f = fixture(t);
  const alias = path.join(f.root, "alias");
  const real = path.join(f.root, "real");
  fs.mkdirSync(real);
  fs.symlinkSync(real, alias, "junction");
  fs.copyFileSync(f.proposal, path.join(real, "proposal.json"));
  reject(f, /unlinked directory/, [f.source, path.join(alias, "proposal.json"), f.target]);
  reject(f, /unlinked directory/, [f.source, f.proposal, path.join(alias, "draft")]);
  reject(f, /already exists/, [f.source, f.proposal, alias]);
  const other = path.join(f.root, "linked-source");
  fs.symlinkSync(f.source, other, "junction");
  reject(f, /unlinked directory/, [other, f.proposal, f.target]);
  fs.linkSync(f.proposal, path.join(real, "hard.json"));
  reject(f, /independent regular file/);
  fs.unlinkSync(path.join(real, "hard.json"));
  const catalog = path.join(f.source, "units/visual-profiles.json");
  fs.linkSync(catalog, path.join(real, "profiles.json"));
  reject(f, /independent regular file/);
  fs.unlinkSync(path.join(real, "profiles.json"));
  const directory = path.join(f.source, "units/naval");
  fs.renameSync(directory, path.join(real, "naval"));
  fs.symlinkSync(path.join(real, "naval"), directory, "junction");
  reject(f, /independent regular file/);
});

test("rolls back a partial file, a silent byte change and a failed reload", t => {
  const f = fixture(t);
  const preload = path.join(f.root, "fault.cjs");
  const setup = [
    'const fs = require("node:fs");',
    'const write = fs.writeFileSync;',
    'let count = 0;',
    'fs.writeFileSync = (fd, bytes) => {',
    '  if (++count !== 20) return write(fd, bytes);',
    '  write(fd, bytes.subarray(0, 5));'
  ].join("\n");
  fs.writeFileSync(preload, setup + '\n  throw new Error("Injected partial write");\n};');
  reject(f, /Injected partial write/, f.args, preload);
  fs.writeFileSync(preload, setup + "\n};");
  reject(f, /byte check failed/, f.args, preload);
  const reader = require.resolve("../server/scenario-content.cjs");
  fs.writeFileSync(preload, [
    "const content = require(" + JSON.stringify(reader) + ");",
    "const load = content.loadScenarioWithAdapter;",
    "content.loadScenarioWithAdapter = (...args) => {",
    "  const result = load(...args);",
    '  if (args[0] === process.argv[4] && args[1] === "battle-of-britain-1940") result.scenario.manifest.version++;',
    "  return result;",
    "};"
  ].join("\n"));
  reject(f, /Unexpected definition change: battle-of-britain-1940/, f.args, preload);
});

test("a competing file created mid-copy survives exclusive creation and cleanup", t => {
  const f = fixture(t);
  const preload = path.join(f.root, "competing-file.cjs");
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    'const open = fs.openSync;',
    'fs.openSync = (file, flags, mode) => {',
    '  if (flags === "wx" && file.endsWith("visual-profiles.json")) fs.writeFileSync(file, "keep");',
    '  return open(file, flags, mode);',
    '};'
  ].join("\n"));
  const before = snapshot(f.source);
  assert.match(invoke(f.args, 1, preload).stderr, /EEXIST.*Incomplete cleanup/);
  assert.deepEqual(snapshot(f.source), before);
  assert.deepEqual(snapshot(f.target), new Map([["units", null], ["units/visual-profiles.json", Buffer.from("keep")]]));
});

test("detects source byte drift even when its effective definition is identical", t => {
  const f = fixture(t);
  const file = path.join(f.source, "scenarios", air, "map.json");
  const original = fs.readFileSync(file);
  const preload = path.join(f.root, "external-edit.cjs");
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    'const mkdir = fs.mkdirSync;',
    'fs.mkdirSync = (dir, options) => {',
    '  if (dir === process.argv[4]) fs.appendFileSync(' + JSON.stringify(file) + ', " ");',
    '  return mkdir(dir, options);',
    '};'
  ].join("\n"));
  assert.match(invoke(f.args, 1, preload).stderr, /Source Library changed/);
  assert.ok(!fs.existsSync(f.target));
  assert.deepEqual(fs.readFileSync(file), Buffer.concat([original, Buffer.from(" ")]));
  assert.equal(hash(load(f.source, air)), samples[1][2]);
});

test("concurrent writers leave exactly one complete private Library", async t => {
  const f = fixture(t);
  const before = snapshot(f.source);
  const run = () => promisify(execFile)(process.execPath, [script, ...f.args], { timeout: 15000 });
  const results = await Promise.allSettled([run(), run()]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  const { reason } = results.find(result => result.status === "rejected");
  assert.equal(reason.code, 1, reason.stderr);
  assert.match(reason.stderr, /already exists|EEXIST/);
  assert.equal(hash(load(f.target, midway)), samples[0][3]);
  assert.equal(hash(load(f.target, air)), samples[1][2]);
  assert.deepEqual(snapshot(f.source), before);
});
