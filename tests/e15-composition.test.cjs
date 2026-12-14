"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { parseProposal, revise } = require("../scripts/design-proposal.cjs");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const source = path.resolve(process.env.E06_LIBRARY_DIR || library);
const air = "battle-of-britain-1940";
const wildcat = { id: "yorktown-wildcat-1", count: 12, demoCount: 12 };
const raf = { id: "raf-504", base: "hendon" };
const lw = { id: "lw-kg76", base: "calais" };
const trial = { id: "raf-trial", from: raf.id, base: raf.base, designation: "Trial B" };
const naval = { schemaVersion: 2, scenarioId: midway,
  baseDefinitionSha256: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  objectives: { fullMinutes: 3, demoMinutes: 1 }, groups: [wildcat] };
const pilot = { schemaVersion: 2, scenarioId: air,
  baseDefinitionSha256: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75",
  objectives: { rounds: 3 }, balance: { pointsPerRound: 2 }, aircraft: [raf, lw, trial] };
const expected = {
  [midway]: "ad2c94a5677b0fc591648b9682208d30a668131dc7fbd798f5ea2b86760c44c1",
  [air]: "8a107a12a73673fd9f7dd585fddfc9ac20d5c1c4a39ec2f4831b6fcd29adc0b9"
};
const script = name => path.resolve(__dirname, "../scripts/" + name + ".cjs");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const game = (root, id) => createCatalog({ library: root, singleId: id }, { enableHistoricalPilot: id === air });
const hash = (root, id) => game(root, id).main.current.format.metadata.definition.sha256;
const definition = (root, id) => game(root, id).main.current.scenario;
const asset = (root, id, key = "deployment/units.json") => path.join(root, "scenarios", id, key);

function snapshot(root) {
  return new Map(fs.readdirSync(root, { recursive: true }).map(name => {
    const file = path.join(root, name);
    return [name, fs.lstatSync(file).isFile() ? fs.readFileSync(file) : null];
  }));
}

function fixture(t) {
  const root = temporary(t);
  const input = path.join(root, "Source Library");
  for (const dir of ["scenarios", "units"]) fs.cpSync(path.join(source, dir), path.join(input, dir), { recursive: true });
  return { root, input, proposal: path.join(root, "Private proposal.json"), output: path.join(root, "New Library") };
}

function run(args, error) {
  const result = spawnSync(process.execPath, args, { encoding: "utf8", timeout: 15000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, error ? 1 : 0, result.stdout + result.stderr);
  if (error) {
    assert.equal(result.stdout, "");
    assert.match(result.stderr, error);
  } else assert.equal(result.stderr, "");
  return result.stdout;
}

function apply({ input, proposal, output }, data, error, preload) {
  const text = typeof data === "string" ? data : JSON.stringify(data);
  fs.writeFileSync(proposal, text);
  const before = snapshot(input);
  const flags = preload ? ["--require", preload] : [];
  const stdout = run([...flags, script("create-design-copy"), input, proposal, output], error);
  assert.equal(fs.readFileSync(proposal, "utf8"), text);
  assert.deepEqual(snapshot(input), before);
  if (error) assert.ok(!fs.existsSync(output));
  return stdout;
}

function review({ input, output }, data) {
  const { scenarioId: id, baseDefinitionSha256 } = data;
  const sibling = id === midway ? air : midway;
  const flags = id === air ? ["--historical-pilot"] : [];
  const stdout = apply({ input, output, proposal: output + ".json" }, data);
  assert.deepEqual(definition(output, sibling), definition(input, sibling));
  for (const digest of [expected[id], baseDefinitionSha256, hash(input, sibling)]) assert.ok(stdout.includes(digest));
  const validation = JSON.parse(run([script("validate-scenario"), output, id, ...flags, "--json"]));
  const report = JSON.parse(run([script("compare-scenarios"), input, id, output, id, ...flags, "--json"]));
  assert.equal(validation.definition.sha256, expected[id]);
  assert.equal(report.before.definition.sha256, baseDefinitionSha256);
  assert.deepEqual(report.after.definition, validation.definition);
  assert.equal(report.result, "changed");
  assert.deepEqual(report.identityChanges, []);
  const html = output + ".html";
  run([script("preview-scenario"), output, id, html, ...flags]);
  const preview = fs.readFileSync(html, "utf8");
  assert.ok(preview.includes(expected[id]));
  if (id === air) {
    assert.deepEqual(report.after.scoring, { rounds: 3, pointsPerRound: 2, maximumPoints: 6 });
    assert.match(preview, /Trial B/);
    assert.match(preview, /Maximum points<\/dt><dd>6/);
  } else {
    assert.deepEqual(report.changes.filter(change => change.path.startsWith("/definition/")).map(c => c.path).sort(),
      ["/definition/deployment/groups/yorktown-wildcat-1/count", "/definition/deployment/groups/yorktown-wildcat-1/demoCount",
        "/definition/objectives/demoMinutes", "/definition/objectives/fullMinutes"]);
    assert.ok(preview.split("<article").some(card => card.includes(wildcat.id) && card.includes(">12 aircraft<")));
  }
}

test("both editor examples commute, pass validation, comparison and preview, and reject stale reuse", t => {
  const f = fixture(t);
  for (const [first, second] of [[naval, pilot], [pilot, naval]]) {
    const partial = path.join(f.root, first.scenarioId);
    const combined = partial + "-combined";
    review({ ...f, output: partial }, first);
    review({ input: partial, output: combined }, second);
    apply({ ...f, input: combined }, first, /Stale baseDefinitionSha256/);
    assert.equal(hash(combined, midway), expected[midway]);
    assert.equal(hash(combined, air), expected[air]);
  }
  assert.deepEqual(snapshot(path.join(f.root, midway + "-combined")), snapshot(path.join(f.root, air + "-combined")));
});

test("the game catalog projects distinct instances and recovers only against the revised definitions", t => {
  const f = fixture(t);
  const partial = path.join(f.root, "First");
  apply({ ...f, output: partial }, naval);
  apply({ ...f, input: partial }, pilot);
  const file = path.join(f.root, "catalog.json");
  write(file, [{ id: midway, launchBase: "./" }, { id: air, launchBase: "air/" }]);
  const open = library => createCatalog({ library, file }, { enableHistoricalPilot: true });
  const catalog = open(f.output);
  const recover = (context, data) => {
    const room = { ...context.format.metadata, ...data, id: "trial", activeAt: 1 };
    assert.throws(() => open(f.input).recover(room, room.id), /Incompatible definition/);
    open(f.output).recover(room, room.id);
  };
  const navalGame = catalog.main.current;
  for (const mode of ["demo", "pvp"]) {
    const state = navalGame.engine.create({ demo: mode === "demo" });
    const counters = navalGame.projectCounters(Object.values(state.bases), Object.values(state.flights));
    for (const id of [wildcat.id, "yorktown-wildcat-2"]) {
      assert.equal(state.flights[id].count, 12);
      assert.equal(counters.get(id).entryId, id);
      assert.equal(counters.get(id).designation, "VF-3");
      assert.equal(counters.get(id).part, undefined);
    }
    delete state.rng;
    recover(navalGame, { mode, state, hostSide: "us", seats: { us: {} }, history: [] });
  }
  const airGame = catalog.resolve("/air/").route.current;
  const { engine } = airGame;
  const room = engine.create();
  const view = seat => engine.project(room, seat);
  assert.deepEqual(view("lw").units.map(unit => unit.id), [lw.id]);
  const [original, extra] = view("raf").units;
  assert.deepEqual(extra, { ...original, id: trial.id, designation: trial.designation });
  for (let i = 0; i < 3; i++) {
    engine.act(room, "lw", view("lw").actions[0]);
    assert.equal(view("raf").history.length, i);
    recover(airGame, room);
    engine.act(room, "raf", view("raf").actions.find(action => action.unitId === trial.id));
  }
  assert.equal(view("raf").phase, "finished");
  assert.equal(view("lw").scores.raf, 6);
  assert.equal(view("lw").history[2].raf.designation, "Trial B");
  recover(airGame, room);
});

test("sparse Midway edits preserve deployment details and independent demo quantities byte for byte", t => {
  const f = fixture(t);
  const manifest = asset(f.input, midway, "scenario.json");
  const data = read(manifest);
  data.deployment.file = "deployment/roster.json";
  write(manifest, data);
  const file = asset(f.input, midway, data.deployment.file);
  const text = fs.readFileSync(asset(f.input, midway), "utf8")
    .replace('"count":9,"demoCount":12', '"count":9,"demoCount":12,"notes":[{"count":9007199254740993}]')
    .replace('"count":9,"historical"', '"co\\u0075nt" : 9.0e0,"historical"');
  fs.writeFileSync(file, text);
  const changes = [{ id: "akagi-val-1", count: 8, demoCount: 12 }, { id: "akagi-val-2", count: 10 }];
  apply(f, { schemaVersion: 2, scenarioId: midway, baseDefinitionSha256: hash(f.input, midway), groups: changes });
  assert.equal(fs.readFileSync(asset(f.output, midway, data.deployment.file), "utf8"),
    text.replace('"count":9,"demoCount":12', '"count":8,"demoCount":12').replace(" : 9.0e0", " : 10"));
  const { engine } = game(f.output, midway).main.current;
  for (const [demo, first, second] of [[false, 8, 10], [true, 12, undefined]]) {
    const { flights } = engine.create({ demo });
    assert.equal(flights[changes[0].id].count, first);
    assert.equal(flights[changes[1].id]?.count, second);
  }
  assert.deepEqual(definition(f.output, midway).objectives, definition(f.input, midway).objectives);
});

test("air assignments, removed templates, explicit profiles and last-use catalog filtering follow the source", t => {
  const f = fixture(t);
  const map = asset(f.input, air, "map.json");
  const locations = read(map);
  locations.bases.push({ ...locations.bases[0], id: "alternate", label: "Alternate" });
  write(map, locations);
  const file = asset(f.input, air);
  const data = read(file);
  data.aircraft[0].historical.profileId = "us-army-air";
  data.aircraft[0].historical.notes = "Original only";
  const extra = { ...data.aircraft[0], id: "extra", typeId: "test.extra" };
  data.aircraft.push(extra);
  write(file, data);
  const unit = "units/air/extra.json";
  write(path.join(f.input, unit), { ...read(path.join(f.input, "units/air/hurricane.json")), id: extra.typeId });
  const from = definition(f.input, air);
  const change = { schemaVersion: 2, scenarioId: air, baseDefinitionSha256: hash(f.input, air),
    aircraft: [{ ...raf, base: "alternate" }, lw, { id: extra.id, base: raf.base }] };
  const moved = f.output + "-moved";
  apply({ ...f, output: moved }, change);
  const reassigned = definition(moved, air);
  assert.deepEqual(reassigned.deployment.aircraft[0], { ...from.deployment.aircraft[0], base: "alternate" });
  assert.deepEqual(reassigned.counters.get(raf.id), { ...from.counters.get(raf.id), origin: "alternate" });
  const added = { ...trial, id: "raf.b-1", designation: 'Test ": [雪] & <>' };
  apply({ ...f, input: moved }, { ...change, baseDefinitionSha256: hash(moved, air), aircraft: [lw, added] });
  const after = definition(f.output, air);
  assert.deepEqual(after.deployment.aircraft, [from.deployment.aircraft[1], {
    id: added.id, base: raf.base, side: "raf", typeId: "ww2-europe.hurricane",
    historical: { affiliation: "gb-raf", profileId: "us-army-air", designation: added.designation }
  }]);
  assert.deepEqual(after.counters.get(added.id), { ...from.counters.get(raf.id), designation: added.designation });
  assert.ok(!fs.existsSync(path.join(f.output, unit)));
  assert.ok(!Object.hasOwn(after.artwork, extra.typeId));
  assert.deepEqual(after.artwork["ww2-europe.hurricane"], from.artwork["ww2-europe.hurricane"]);
  assert.deepEqual(after.balance, from.balance);
  assert.deepEqual(after.objectives, from.objectives);
});

test("air score limits use both effective values and chained v1 and v2 copies keep the new instances", t => {
  const f = fixture(t);
  const next = (input, name, changes, schemaVersion = 2) => {
    const output = path.join(f.root, name);
    apply({ ...f, input, output }, { schemaVersion, scenarioId: air, baseDefinitionSha256: hash(input, air), ...changes });
    return output;
  };
  const first = next(f.input, "Roster", { aircraft: pilot.aircraft });
  const second = next(first, "Balance", { balance: pilot.balance });
  const third = next(second, "Duration", { objectives: pilot.objectives }, 1);
  assert.equal(hash(third, air), expected[air]);
  const fourth = next(third, "One", { objectives: { rounds: 1 }, balance: { pointsPerRound: Number.MAX_SAFE_INTEGER } });
  assert.equal(definition(fourth, air).balance.pointsPerRound, Number.MAX_SAFE_INTEGER);
  const fifth = next(fourth, "Hundred", { objectives: { rounds: 100 }, balance: { pointsPerRound: 1 } });
  assert.equal(definition(fifth, air).objectives.rounds, 100);
  const final = next(fifth, "Removed", { aircraft: [raf, lw] });
  assert.deepEqual(definition(final, air).deployment, definition(f.input, air).deployment);
  assert.equal(hash(next(final, "Reset", { objectives: { rounds: 4 } }), air), pilot.baseDefinitionSha256);
});

test("v2 preserves safe Midway count endpoints and rejects an unsafe untouched count", t => {
  const f = fixture(t);
  const maximum = Number.MAX_SAFE_INTEGER;
  const first = f.output + "-first";
  apply({ ...f, output: first }, { ...naval, objectives: undefined,
    groups: [{ ...wildcat, count: maximum, demoCount: 1 }] });
  const counts = definition(first, midway).deployment.groups.find(group => group.id === wildcat.id);
  assert.equal(counts.count, maximum);
  assert.equal(counts.demoCount, 1);
  apply({ ...f, input: first, output: first + "-duration" },
    { ...naval, baseDefinitionSha256: hash(first, midway), groups: undefined });
  const file = asset(f.input, midway);
  const data = read(file);
  data.groups[0].count = maximum + 1;
  write(file, data);
  apply(f, { ...naval, baseDefinitionSha256: hash(f.input, midway) }, /positive safe integer/);
});

test("a new instance cannot shadow an unused source catalog ID omitted from the output", t => {
  const f = fixture(t);
  const id = air + ".instance." + trial.id;
  write(path.join(f.input, "units/air/unused.json"), { id, schemaVersion: 1 });
  assert.equal(hash(f.input, air), pilot.baseDefinitionSha256);
  apply(f, pilot, /Duplicate content ID/);
});

test("the proposal boundary rejects crossed families, untrusted metadata, empty sections and lossy numbers", t => {
  const f = fixture(t);
  const base = { ...naval, objectives: undefined, groups: undefined };
  for (const [data, error] of [
    [base, /changed section/], [{ ...base, schemaVersion: 1 }, /proposal fields/],
    [{ ...pilot, schemaVersion: 1 }, /proposal fields/], [{ ...pilot, schemaVersion: "2" }, /schemaVersion/],
    [{ ...naval, schemaVersion: 3 }, /schemaVersion/], [{ ...pilot, scenarioId: "t05a-circuit" }, /scenarioId/],
    [{ ...naval, scenarioId: "../midway-1942" }, /scenarioId/], [{ ...pilot, baseDefinitionSha256: [] }, /Sha256/],
    [{ ...pilot, baseDefinitionSha256: naval.baseDefinitionSha256 }, /Stale/],
    [{ ...naval, baseDefinitionSha256: naval.baseDefinitionSha256.toUpperCase() }, /Sha256/],
    [{ ...pilot, groups: naval.groups }, /proposal fields/], [{ ...naval, aircraft: pilot.aircraft }, /proposal fields/],
    [{ ...naval, balance: pilot.balance }, /proposal fields/], [{ ...pilot, file: "../notes" }, /proposal fields/],
    [{ ...naval, objectives: { ...naval.objectives, airfieldVictoryTarget: "other" } }, /objectives fields/],
    [{ ...pilot, objectives: { rounds: 4 } }, /must change objectives/],
    [{ ...pilot, balance: { pointsPerRound: 1 } }, /must change balance/],
    [{ ...pilot, aircraft: [raf, lw] }, /must change aircraft/],
    [{ ...naval, groups: [wildcat, { ...wildcat, id: "yorktown-wildcat-2" }] }, /must change counts/],
    [JSON.stringify(naval).replace('"groups":', '"gr\\u006fups":[],"groups":'), /Duplicate/],
    [JSON.stringify(pilot).replace('"base":', '"b\\u0061se":"calais","base":'), /Duplicate/],
    [JSON.stringify(naval).replace('"count":12', '"count":12.00000000000000001'), /safe integer/],
    [JSON.stringify(pilot).replace('"pointsPerRound":2', '"pointsPerRound":200000000000000001e-17'), /safe integer/]
  ]) apply(f, data, error);
});

test("all numeric sections require exact fields and positive safe integers including the resolved score", () => {
  const current = definition(source, midway);
  const historical = definition(source, air);
  const check = (scenario, proposal, error) =>
    assert.throws(() => revise(scenario, parseProposal(JSON.stringify(proposal))), error);
  for (const value of [0, -1, 0.1, 1.5, "12", [1], true, null, {}, Number.MAX_SAFE_INTEGER + 1]) {
    for (const key of ["count", "demoCount"]) {
      check(current, { ...naval, groups: [{ ...wildcat, [key]: value }] }, /positive safe integer/);
    }
    for (const key of ["fullMinutes", "demoMinutes"]) {
      check(current, { ...naval, objectives: { ...naval.objectives, [key]: value } }, /positive safe integer/);
    }
    check(historical, { ...pilot, objectives: { rounds: value } }, /positive safe integer/);
    check(historical, { ...pilot, balance: { pointsPerRound: value } }, /positive safe integer/);
  }
  for (const value of [[], null, {}, { rounds: 2, extra: 1 }, { pointsPerRound: 2, file: "x" }]) {
    check(current, { ...naval, objectives: value }, /objectives fields/);
    check(historical, { ...pilot, objectives: value }, /objectives fields/);
    check(historical, { ...pilot, balance: value }, /balance fields/);
  }
  check(current, { ...naval, objectives: { fullMinutes: 2, demoMinutes: 3 } }, /exceed/);
  check(historical, { ...pilot, objectives: { rounds: 101 } }, /between 1 and 100/);
  for (const objectives of [undefined, pilot.objectives]) {
    check(historical, { ...pilot, objectives, balance: { pointsPerRound: Number.MAX_SAFE_INTEGER } }, /Maximum score/);
  }
});

test("composition checks bind each edit to a source ID, demo membership, template, base and side", () => {
  const current = definition(source, midway);
  const historical = definition(source, air);
  const bad = [null, [], {}, true, "abc", [null], [[]], [{}], [{ id: [raf.id] }]];
  const fullOnly = { id: "akagi-val-2", count: 10 };
  for (const groups of [...bad, [wildcat, wildcat], [wildcat, fullOnly], [{ ...fullOnly, id: "akagi" }],
    [{ ...wildcat, id: "unknown" }], [{ ...fullOnly, demoCount: 2 }], [{ id: wildcat.id, count: 1 }],
    [{ ...wildcat, typeId: "ww2-pacific.wildcat" }], [{ ...wildcat, base: "akagi" }]]) {
    assert.throws(() => revise(current, { ...naval, groups }), /groups|group|counts/);
  }
  const malformed = [
    { typeId: "ww2-europe.hurricane" }, { side: "raf" }, { affiliation: "gb-raf" }, { profileId: "raf-blue" },
    { historical: {} }, { silhouette: "../test.svg" }, { id: raf.id }, { id: "bad--id" }, { id: "BAD" },
    { id: "../x" }, { id: "a..b" }, { id: "x " }, { id: 2 }, { base: lw.base }, { base: [raf.base] },
    { base: "london" }, { from: "unknown" }, { from: lw.id }, { from: [raf.id] }, { from: trial.id },
    ...["", " x", "x ", "a\nb", "a\u200bb", "x".repeat(25), 3, true, null].map(designation => ({ designation }))
  ];
  for (const aircraft of [...bad, [raf], [lw], [lw, raf], [trial, lw], [raf, lw, trial, trial],
    [raf, lw, trial, { ...trial, id: "other", from: trial.id }], [raf, lw, { id: "new", base: "hendon" }],
    [{ ...raf, base: "calais" }, lw], [{ ...raf, designation: "Replacement" }, lw],
    [lw, { ...trial, id: raf.id }], ...malformed.map(fields => [raf, lw, { ...trial, ...fields }])]) {
    assert.throws(() => revise(historical, { ...pilot, aircraft }), /aircraft|base|group/);
  }
});

test("shared path checks and failed writes or reloads leave no partial v2 copy", t => {
  const f = fixture(t);
  apply({ ...f, output: path.join(f.input, "nested") }, naval, /overlapping/);
  write(f.proposal, pilot);
  fs.mkdirSync(f.output);
  const keep = path.join(f.output, "keep");
  fs.writeFileSync(keep, "untouched");
  const before = snapshot(f.root);
  for (const target of [f.input, f.proposal, f.output, keep]) {
    run([script("create-design-copy"), f.input, f.proposal, target], /already exists/);
  }
  assert.deepEqual(snapshot(f.root), before);
  const fresh = { ...f, output: f.output + "-new" };
  const preload = path.join(f.root, "fault.cjs");
  fs.writeFileSync(preload, [
    'const fs = require("node:fs");',
    'const write = fs.writeFileSync;',
    'fs.writeFileSync = (fd, bytes) => {',
    '  if (!bytes.includes("raf-trial")) return write(fd, bytes);',
    '  write(fd, bytes.subarray(0, 5));',
    '  throw new Error("Partial deployment");',
    '};'
  ].join("\n"));
  apply(fresh, pilot, /Partial deployment/, preload);
  // elements is not included in definitionFor. Reload must still match it.
  fs.writeFileSync(preload, [
    "const content = require(" + JSON.stringify(require.resolve("../server/scenario-content.cjs")) + ");",
    "const load = content.loadScenarioWithAdapter;",
    "content.loadScenarioWithAdapter = (...args) => {",
    "  const result = load(...args);",
    '  if (args[0] === process.argv[4] && args[1] === "midway-1942") result.scenario.elements.clear();',
    "  return result;",
    "};"
  ].join("\n"));
  for (const proposal of [pilot, naval]) apply(fresh, proposal, /Unexpected definition change: midway-1942/, preload);
  const manifest = asset(f.input, air, "scenario.json");
  write(manifest, { ...read(manifest), ruleset: "aeronaval.midway" });
  apply(fresh, naval, /Unsupported ruleset/);
});
