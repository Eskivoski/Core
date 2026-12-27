"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const script = path.join(core, "scripts/compare-scenarios.cjs");
const validator = path.join(core, "scripts/validate-scenario.cjs");
const creator = path.join(core, "scripts/create-scenario-draft.cjs");
const m04 = path.resolve(process.env.M04_LIBRARY_DIR || library);
const draftId = "design.midway-draft";
const m04Hash = "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de";
const earlierHash = "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd";

function snapshot(root) {
  return fs.readdirSync(root, { recursive: true, withFileTypes: true }).map(entry => {
    const file = path.join(entry.parentPath, entry.name);
    if (entry.isFile()) return [path.relative(root, file), fs.readFileSync(file)];
    return [path.relative(root, file), entry.isSymbolicLink() ? fs.readlinkSync(file) : null];
  }).sort(([left], [right]) => left.localeCompare(right));
}

function copyLibrary(t) {
  const root = path.join(temporary(t), "Library design copy");
  for (const dir of ["scenarios", "units"]) {
    fs.cpSync(path.join(m04, dir), path.join(root, dir), { recursive: true });
  }
  return root;
}

function invoke(program, args, expectedStatus, permissions = []) {
  const result = spawnSync(process.execPath, [...permissions, program, ...args], { encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, expectedStatus, result.output.join("\n"));
  return result;
}

function compare(before, beforeId, after, afterId, { status = 0, json = true, historical = false } = {}) {
  const roots = [...new Set([before, after])];
  const copies = roots.map(snapshot);
  // The comparison process has no filesystem write permission, including in its temp directory.
  const permissions = ["--permission", ...[core, ...roots].map(root => "--allow-fs-read=" + root)];
  const args = [before, beforeId, after, afterId];
  if (historical) args.push("--historical-pilot");
  if (json) args.push("--json");
  const result = invoke(script, args, status, permissions);
  assert.deepEqual(roots.map(snapshot), copies);
  if (!json) return result;
  assert.equal(result.stderr, "");
  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.ok(!result.stdout.includes("Library design copy"));
  return report;
}

function edit(file, change) {
  const asset = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify(change(asset) ?? asset));
}

const scenario = (root, id, file) => path.join(root, "scenarios", id, file);
const e01 = (root, id) => JSON.parse(invoke(validator, [root, id, "--json"], 0).stdout);
const changeAt = (report, path) => report.changes.find(change => change.path === path);

test("the original matches itself and JSON is independent of root and object key order", t => {
  const source = copyLibrary(t);
  const other = copyLibrary(t);
  edit(scenario(other, midway, "scenario.json"), manifest => Object.fromEntries(Object.entries(manifest).reverse()));
  const report = compare(source, midway, source, midway);
  assert.equal(report.ok, true);
  assert.equal(report.result, "identical");
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.identityChanges, []);
  assert.deepEqual({ ok: true, ...report.before }, e01(source, midway));
  assert.equal(JSON.stringify(compare(source, midway, other, midway)), JSON.stringify(report));
  assert.match(compare(source, midway, other, midway, { json: false }).stdout, /Identical resolved definitions/);
});

test("an unedited E02 draft changes the owned namespace and retains instance and type lineage", t => {
  const root = copyLibrary(t);
  edit(scenario(root, midway, "scenario.json"), manifest => {
    manifest.objectives.id = midway + ".custom-objectives";
    manifest.designNote = "Retain this text, including midway-1942.instance.yorktown-wildcat-1";
  });
  edit(scenario(root, midway, "objectives.json"), objectives => { objectives.id = midway + ".custom-objectives"; });
  invoke(creator, [root, midway, draftId], 0);
  const report = compare(root, midway, root, draftId);
  assert.equal(report.result, "identity-only");
  assert.deepEqual(report.changes, []);
  assert.notEqual(report.before.definition.sha256, report.after.definition.sha256);
  assert.equal(report.before.definition.sha256, e01(root, midway).definition.sha256);
  assert.equal(report.after.definition.sha256, e01(root, draftId).definition.sha256);
  assert.equal(report.identityChanges.length, 9);
  assert.deepEqual(report.identityChanges.find(change => change.path === "/objectives/id"), {
    path: "/objectives/id", before: midway + ".custom-objectives", after: draftId + ".custom-objectives"
  });
  assert.deepEqual(report.instances.find(entry => entry.instanceId === "yorktown-wildcat-1"), {
    instanceId: "yorktown-wildcat-1",
    before: { scenarioId: midway, typeId: "ww2-pacific.wildcat", qualifiedId: midway + ".instance.yorktown-wildcat-1",
      silhouetteKey: "wildcat" },
    after: { scenarioId: draftId, typeId: "ww2-pacific.wildcat", qualifiedId: draftId + ".instance.yorktown-wildcat-1",
      silhouetteKey: "wildcat" }
  });
  assert.match(compare(root, midway, root, draftId, { json: false }).stdout, /Only scenario namespace identifiers changed/);
});

test("an edited draft reports resolved roster, side, assignment, rules, balance, chart and objective changes", t => {
  const root = copyLibrary(t);
  invoke(creator, [root, midway, draftId], 0);
  edit(scenario(root, draftId, "scenario.json"), manifest => {
    manifest.modes = ["demo", "pvp"];
    manifest.version++;
    manifest.reviewNote = { "plan/~": "Review the opening positions" };
  });
  edit(scenario(root, draftId, "objectives.json"), objectives => { objectives.fullMinutes += 15; });
  edit(scenario(root, draftId, "deployment/balance.json"), balance => { balance.surface.initialHull += 5; });
  edit(scenario(root, draftId, "map.json"), map => { map.zones.us.axisDegrees += 1; });
  edit(scenario(root, draftId, "deployment/units.json"), deployment => {
    const yorktown = deployment.groups.find(group => group.id === "yorktown-wildcat-1");
    yorktown.base = "midway";
    yorktown.demoCount++;
    yorktown.historical.affiliation = "us-marine-air";
    deployment.groups.find(group => group.id === "yorktown-wildcat-2").typeId = "ww2-pacific.buffalo";
    deployment.groups.find(group => group.id === "enterprise-wildcat-1").base = "akagi";
    const removable = deployment.groups.findIndex(group => group.id === "enterprise-wildcat-2");
    deployment.groups[removable].id = "review-wildcat";
    deployment.groups.reverse();
    deployment.unitOverrides = { "ww2-pacific.wildcat": { speed: 144 } };
  });
  const report = compare(root, midway, root, draftId);
  assert.equal(report.ok, true);
  assert.equal(report.result, "changed");
  for (const [location, category, after] of [
    ["/definition/manifest/modes", "rules", ["demo", "pvp"]],
    ["/definition/manifest/version", "metadata", report.before.version + 1],
    ["/definition/manifest/reviewNote/plan~1~0", "unclassified", "Review the opening positions"],
    ["/definition/objectives/fullMinutes", "objectives", 435],
    ["/definition/balance/surface/initialHull", "balance", 105],
    ["/definition/map/zones/us/axisDegrees", "chart", 1],
    ["/definition/counters/yorktown-wildcat-1/affiliation", "affiliation-assignment", "us-marine-air"],
    ["/definition/units/ww2-pacific.wildcat/speed", "catalog", 144],
    ["/definition/deployment/groups/yorktown-wildcat-2/typeId", "catalog", "ww2-pacific.buffalo"],
    ["/initial/demo/us/flights/yorktown-wildcat-1/home", "affiliation-assignment", "midway"],
    ["/initial/demo/us/flights/yorktown-wildcat-1/count", "deployment", 14],
    ["/initial/pvp/jp/flights/enterprise-wildcat-1/side", "affiliation-assignment", "jp"]
  ]) {
    const change = changeAt(report, location);
    assert.ok(change, location);
    assert.equal(change.category, category, location);
    assert.deepEqual(change.after, after, location);
  }
  assert.equal(changeAt(report, "/deploymentOrder/groups").category, "deployment");
  assert.equal(report.instances.find(entry => entry.instanceId === "enterprise-wildcat-2").after, null);
  assert.equal(report.instances.find(entry => entry.instanceId === "review-wildcat").before, null);
  const retyped = report.instances.find(entry => entry.instanceId === "yorktown-wildcat-2");
  assert.equal(retyped.before.typeId, "ww2-pacific.wildcat");
  assert.equal(retyped.after.typeId, "ww2-pacific.buffalo");
  const text = compare(root, midway, root, draftId, { json: false }).stdout;
  assert.match(text, /unclassified \(1\)/);
  assert.ok(text.includes("plan~1~0"));
});

test("an unknown content difference or a rewritten asset suffix prevents equivalence", t => {
  const root = copyLibrary(t);
  invoke(creator, [root, midway, draftId], 0);
  edit(scenario(root, draftId, "scenario.json"), manifest => { manifest.reviewNote = null; });
  const unknown = compare(root, midway, root, draftId);
  assert.equal(unknown.result, "changed");
  assert.deepEqual(unknown.changes, [{ category: "unclassified", path: "/definition/manifest/reviewNote", after: null }]);

  edit(scenario(root, draftId, "scenario.json"), manifest => {
    delete manifest.reviewNote;
    manifest.objectives.id = draftId + ".reviewed-objectives";
  });
  edit(scenario(root, draftId, "objectives.json"), objectives => { objectives.id = draftId + ".reviewed-objectives"; });
  const renamed = compare(root, midway, root, draftId);
  assert.equal(renamed.result, "changed");
  assert.equal(renamed.identityChanges.length, 7);
  assert.equal(changeAt(renamed, "/definition/objectives/id").category, "references");
});

test("catalog silhouette and palette edits are visible under the same type and scenario IDs", t => {
  const source = copyLibrary(t);
  const after = copyLibrary(t);
  const art = "M0 0 L5 2 L1 3Z";
  fs.writeFileSync(path.join(after, "units/air/silhouettes/wildcat.svg"), `<svg><path d="${art}"/></svg>`);
  const profilesFile = path.join(after, "units/visual-profiles.json");
  if (fs.existsSync(profilesFile)) {
    if (JSON.parse(fs.readFileSync(profilesFile)).schemaVersion === 2) {
      edit(path.join(after, "units/air/wildcat.json"), unit => { unit.colors.face = "#123456"; });
    } else edit(profilesFile, profiles => { profiles.profiles["us-naval-air"].face = "#123456"; });
  }
  const report = compare(source, midway, after, midway);
  assert.equal(report.result, "changed");
  assert.notEqual(report.before.definition.sha256, report.after.definition.sha256);
  assert.deepEqual(report.identityChanges, []);
  assert.equal(changeAt(report, "/definition/artwork/wildcat").category, "representation");
  assert.equal(changeAt(report, "/definition/artwork/wildcat").after, art);
  if (fs.existsSync(profilesFile)) {
    const change = changeAt(report, "/definition/counters/yorktown-wildcat-1/profile/face");
    assert.equal(change.category, "representation");
    assert.equal(change.after, "#123456");
  }
  const entry = report.instances.find(entry => entry.instanceId === "yorktown-wildcat-1");
  assert.deepEqual(entry.before, entry.after);
  assert.equal(entry.after.silhouetteKey, "wildcat");
});

test("the same ID in pre-chart and M04 Library releases reports the resolved chart addition", {
  skip: !process.env.M04_LIBRARY_DIR && "Set LIBRARY_DIR to e908087 and M04_LIBRARY_DIR to M04"
}, () => {
  const report = compare(library, midway, m04, midway);
  assert.equal(report.result, "changed");
  assert.deepEqual(report.identityChanges, []);
  assert.equal(report.before.definition.sha256, earlierHash);
  assert.equal(report.after.definition.sha256, m04Hash);
  assert.deepEqual(report.changes.map(({ category, path }) => [category, path]), [["chart", "/definition/map/chart"]]);
  assert.equal(report.changes[0].after.projection, "spherical-azimuthal-equidistant");
  assert.equal(Object.hasOwn(report.changes[0], "before"), false);
});

test("invalid content is rejected with a named side, and invalid invocations use a different code", t => {
  const root = copyLibrary(t);
  invoke(creator, [root, midway, draftId], 0);
  edit(scenario(root, draftId, "deployment/units.json"), deployment => {
    deployment.groups[0].typeId = "test.missing-unit";
  });
  const report = compare(root, midway, root, draftId, { status: 1 });
  assert.equal(report.ok, false);
  assert.equal(Object.hasOwn(report, "changes"), false);
  assert.deepEqual(report.error, { side: "after", scenarioId: draftId, code: "invalid-content",
    message: "Unknown unit ID: test.missing-unit" });
  const text = compare(root, draftId, root, midway, { status: 1, json: false });
  assert.equal(text.stdout, "");
  assert.match(text.stderr, /before .*Unknown unit ID: test\.missing-unit/);
  const missing = compare(root, midway, root, "missing", { status: 1 });
  assert.equal(missing.error.code, "missing-file");
  assert.match(missing.error.file, /^scenarios\/missing(?:\/scenario\.json)?$/);
  const invalid = invoke(script, [root, midway, "--json"], 2);
  assert.equal(JSON.parse(invalid.stdout).error.code, "invalid-arguments");
  assert.match(invoke(script, ["--help"], 0).stdout, /BEFORE_LIBRARY BEFORE_ID AFTER_LIBRARY AFTER_ID/);
});

test("the production adapter rejects an invalid demo roster after the content reader accepts its references", t => {
  const root = copyLibrary(t);
  invoke(creator, [root, midway, draftId], 0);
  edit(scenario(root, draftId, "deployment/units.json"), deployment => {
    for (const group of deployment.groups) delete group.demoCount;
  });
  const report = compare(root, midway, root, draftId, { status: 1 });
  assert.equal(report.error.side, "after");
  assert.match(report.error.message, /Midway demo requires an aircraft group/);
});

test("the experimental circuit is rejected on the production comparison path", t => {
  const root = copyLibrary(t);
  const fixture = path.join(__dirname, "fixtures/t05a/scenarios/t05a-circuit");
  fs.cpSync(fixture, path.join(root, "scenarios/t05a-circuit"), { recursive: true });
  const report = compare(root, midway, root, "t05a-circuit", { status: 1 });
  assert.equal(report.ok, false);
  assert.equal(report.error.side, "after");
  assert.equal(report.error.code, "unsupported-rules");
});

const air = "battle-of-britain-1940";
const airHash = "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75";
const historical = { historical: true };
const airInput = { skip: !fs.existsSync(scenario(m04, air, "scenario.json")) && "Use a Library with the H01 pilot" };
const compareAir = (before, after, options) => compare(before, air, after, air, { ...historical, ...options });

test("the historical flag preserves Midway and rejects mixed families, the circuit and crossed identities", airInput, t => {
  const root = copyLibrary(t);
  const { load } = require("../scripts/scenario-comparison.cjs");
  assert.equal(load(root, air).error.code, "unsupported-rules");
  assert.equal(compare(root, air, root, air, { status: 1 }).error.code, "unsupported-rules");
  assert.deepEqual(compare(root, midway, root, midway, historical), compare(root, midway, root, midway));
  for (const [left, right] of [[air, midway], [midway, air]]) {
    const report = compare(root, left, root, right, { ...historical, status: 1 });
    assert.equal(report.error.code, "incompatible-rules");
    assert.equal(report.ok, false);
    assert.equal(Object.hasOwn(report, "changes"), false);
  }
  const circuit = "t05a-circuit";
  fs.cpSync(path.join(__dirname, "fixtures/t05a/scenarios", circuit), path.join(root, "scenarios", circuit),
    { recursive: true });
  assert.equal(compare(root, air, root, circuit, { ...historical, status: 1 }).error.code, "unsupported-rules");
  for (const [id, ruleset] of [[midway, "air.sector"], [air, "aeronaval.midway"]]) {
    edit(scenario(root, id, "scenario.json"), manifest => { manifest.ruleset = ruleset; });
    assert.equal(compare(root, id, root, id, { ...historical, status: 1 }).error.code, "unsupported-rules");
  }
});

test("air copies keep Core's fingerprint across JSON and SVG formatting and trace the resolved artwork", airInput, t => {
  const source = copyLibrary(t);
  const other = copyLibrary(t);
  const report = compareAir(source, other);
  assert.equal(report.result, "identical");
  assert.deepEqual(report.changes, []);
  assert.deepEqual(report.identityChanges, []);
  assert.equal(report.before.definition.sha256, airHash);
  assert.deepEqual(report.before, report.after);
  const entry = report.instances.find(item => item.instanceId === "raf-504");
  assert.deepEqual(entry.before, entry.after);
  assert.deepEqual(entry.before, { scenarioId: air, typeId: "ww2-europe.hurricane",
    qualifiedId: air + ".instance.raf-504", silhouetteKey: "ww2-europe.hurricane" });
  edit(scenario(other, air, "scenario.json"), data => Object.fromEntries(Object.entries(data).reverse()));
  const svg = path.join(other, "units/air/silhouettes/hurricane.svg");
  fs.writeFileSync(svg, fs.readFileSync(svg, "utf8").replace("<path ", "<title>Tile</title>\n<path ")
    .replace("M0 -15", "M0    -15"));
  assert.deepEqual(compareAir(source, other), report);
});

test("rounds and points change independently and show the effective score ceiling", airInput, t => {
  const source = copyLibrary(t);
  for (const [file, field, value, category, location, maximum] of [
    ["objectives.json", "rounds", 3, "objectives", "/definition/objectives/rounds", 3],
    ["deployment/balance.json", "pointsPerRound", 3, "scoring", "/definition/balance/pointsPerRound", 12]
  ]) {
    const other = copyLibrary(t);
    edit(scenario(other, air, file), data => { data[field] = value; });
    const report = compareAir(source, other);
    assert.equal(report.result, "changed");
    assert.notEqual(report.after.definition.sha256, airHash);
    assert.deepEqual(report.before.scoring, { rounds: 4, pointsPerRound: 1, maximumPoints: 4 });
    assert.equal(report.after.scoring.maximumPoints, maximum);
    assert.deepEqual(report.changes, [{ category, path: location, before: report.before.scoring[field], after: value }]);
    const text = compareAir(source, other, { json: false }).stdout;
    for (const detail of [airHash, report.after.definition.sha256, location, "Maximum points " + maximum]) {
      assert.ok(text.includes(detail), detail);
    }
  }
});

test("air lists separate order from changes to named locations, composition and assignments", airInput, t => {
  const source = copyLibrary(t);
  const other = copyLibrary(t);
  const map = scenario(other, air, "map.json");
  const deployment = scenario(other, air, "deployment/units.json");
  edit(map, data => { data.bases.reverse(); data.sectors.reverse(); });
  edit(deployment, data => { data.aircraft.reverse(); });
  const ordered = compareAir(source, other);
  assert.notEqual(ordered.before.definition.sha256, ordered.after.definition.sha256);
  assert.deepEqual(ordered.changes.map(change => [change.category, change.path]), [
    ["order", "/deploymentOrder/aircraft"], ["order", "/mapOrder/bases"], ["order", "/mapOrder/sectors"]
  ]);
  edit(map, data => {
    data.bases[1].lat = 51.62;
    data.sectors[0].label = "Review sector";
    data.bases.push({ ...data.bases[1], id: "reserve" });
  });
  edit(deployment, data => {
    data.aircraft[1].base = "reserve";
    data.aircraft[0].id = "review-group";
  });
  const report = compareAir(source, other);
  for (const [location, category, after] of [
    ["/definition/map/bases/hendon/lat", "bases", 51.62],
    ["/definition/map/sectors/kent/label", "sectors", "Review sector"],
    ["/definition/deployment/aircraft/review-group/id", "composition", "review-group"],
    ["/definition/deployment/aircraft/raf-504/base", "affiliation-assignment", "reserve"],
    ["/definition/counters/raf-504/origin", "affiliation-assignment", "reserve"]
  ]) {
    const change = changeAt(report, location);
    assert.equal(change.category, category);
    assert.equal(change.after, after);
  }
  assert.equal(report.instances.find(item => item.instanceId === "review-group").before, null);
  assert.equal(report.instances.find(item => item.instanceId === "lw-kg76").after, null);
});

test("retyping a group keeps its instance and resolves the new catalog and artwork keys", airInput, t => {
  const source = copyLibrary(t);
  const other = copyLibrary(t);
  const typeId = "test.review-tile";
  const directory = path.join(other, "units/air");
  const tile = JSON.parse(fs.readFileSync(path.join(directory, "hurricane.json")));
  fs.writeFileSync(path.join(directory, "tile.json"), JSON.stringify({ ...tile, id: typeId, key: "tile" }));
  edit(scenario(other, air, "deployment/units.json"), data => { data.aircraft[0].typeId = typeId; });
  const report = compareAir(source, other);
  const entry = report.instances.find(item => item.instanceId === "raf-504");
  assert.equal(entry.before.qualifiedId, entry.after.qualifiedId);
  assert.equal(entry.after.typeId, typeId);
  assert.equal(entry.after.silhouetteKey, typeId);
  assert.equal(changeAt(report, "/definition/deployment/aircraft/raf-504/typeId").category, "composition");
  assert.equal(changeAt(report, "/definition/artwork/test.review-tile/viewBox").category, "representation");
  assert.equal(changeAt(report, "/definition/units/test.review-tile/capabilities").category, "catalog");
  assert.ok(report.changes.every(change => !["order", "unclassified"].includes(change.category)));
});

test("air presentation uses resolved labels, profiles and geometry and retains unknown fields", airInput, t => {
  const source = copyLibrary(t);
  const other = copyLibrary(t);
  const svg = path.join(other, "units/air/silhouettes/hurricane.svg");
  const original = fs.readFileSync(svg, "utf8");
  fs.writeFileSync(svg, original.replace("0 -15 Z", "0 -14 Z"));
  assert.match(compareAir(source, other, { json: false }).stdout, /paths".*Use --json for full values/);
  fs.writeFileSync(svg, original);
  if (JSON.parse(fs.readFileSync(path.join(other, "units/visual-profiles.json"))).schemaVersion === 2) {
    edit(path.join(other, "units/air/hurricane.json"), unit => { unit.colors.ink = "#123456"; });
  } else edit(path.join(other, "units/visual-profiles.json"), data => { data.profiles["raf-blue"].ink = "#123456"; });
  assert.deepEqual(compareAir(source, other).changes, [{ category: "representation",
    path: "/definition/counters/raf-504/profile/ink", before: "#fff9e8", after: "#123456" }]);
  edit(path.join(other, "units/air/hurricane.json"), data => { data.label = "Review tile"; });
  edit(scenario(other, air, "deployment/units.json"), data => { data.aircraft[0].historical.designation = "Review"; });
  edit(scenario(other, air, "objectives.json"), data => { data.note = null; });
  fs.writeFileSync(svg, original.replace(/d="M[^"]+"/, 'd="M0 0 L1 2 Z"'));
  const report = compareAir(source, other);
  for (const [location, after] of [
    ["/definition/units/ww2-europe.hurricane/label", "Review tile"],
    ["/definition/counters/raf-504/designation", "Review"],
    ["/definition/artwork/ww2-europe.hurricane/paths", [{ d: "M0 0 L1 2 Z", rule: "nonzero" }]]
  ]) {
    const change = changeAt(report, location);
    assert.equal(change.category, "representation");
    assert.deepEqual(change.after, after);
  }
  assert.equal(changeAt(report, "/definition/objectives/note").category, "unclassified");
});

test("invalid air content fails on the affected side before reporting differences", airInput, t => {
  const source = copyLibrary(t);
  for (const [file, change, reason] of [
    ["objectives.json", data => { data.rounds = 101; }, /Invalid round count/],
    ["deployment/balance.json", data => { data.pointsPerRound = Number.MAX_SAFE_INTEGER; }, /Invalid scoring/],
    ["map.json", data => { data.sectors.push(data.sectors[0]); }, /Duplicate location/],
    ["deployment/units.json", data => { data.aircraft[0].base = "calais"; }, /Invalid group base/],
    ["deployment/units.json", data => { data.aircraft.pop(); }, /Missing group for seat/]
  ]) {
    const other = copyLibrary(t);
    edit(scenario(other, air, file), change);
    const report = compareAir(source, other, { status: 1 });
    assert.equal(report.ok, false);
    assert.equal(report.error.side, "after");
    assert.match(report.error.message, reason);
    assert.equal(Object.hasOwn(report, "result"), false);
  }
  const other = copyLibrary(t);
  fs.writeFileSync(path.join(other, "units/air/silhouettes/hurricane.svg"), "<svg/>");
  const invalid = compareAir(other, source, { status: 1, json: false });
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /before .*invalid-content.*static SVG/);
  fs.writeFileSync(scenario(other, air, "map.json"), "{");
  assert.equal(compareAir(source, other, { status: 1 }).error.code, "invalid-json");
});
