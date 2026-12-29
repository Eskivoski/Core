"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test, before, after } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");

const audited = "cd1b81a16393e604f0dad7e36dbfeccf36c34881f377c7401de5b17aafcc62b7";
const midway = "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de";
const inventory = "scripts/midway-runtime-files.json";
const core = "Core/" + inventory;
const site = "Website/" + inventory;
const service = "Core/server/midway-service.cjs";
const settings = "Website/midway-settings.js";
const installed = "Website/pilot-settings.js";
const navalPriorities = "Library/units/naval-visual-priorities.json";
const representation = "Library/scenarios/midway-1942/map-representation.json";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const bytes = (root, key) => fs.readFileSync(path.join(root, key));
const read = (root, key = "manifest.json") => JSON.parse(bytes(root, key));
const encode = value => JSON.stringify(value, null, 2) + "\n";
const reference = process.env.L03_SOURCE;

function run(script, args, failure) {
  const result = spawnSync(process.execPath, [path.join(__dirname, "../scripts/" + script + ".cjs"), ...args],
    { encoding: "utf8", windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, args[0] + " " + result.stderr);
  if (!failure) return JSON.parse(result.stdout);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, failure);
}

const verify = (root, digest, failure, tool = "midway-release") =>
  run(tool, ["verify", "--dir", root, "--sha256", digest], failure);

function build(source, digest, out, failure) {
  const result = run("midway-release", ["build", "--source", source, "--sha256", digest, "--out", out], failure);
  if (failure) assert.equal(fs.existsSync(out), false);
  return result;
}

// Re-pin disposable copies to exercise validation beyond the external digest.
// These fixtures are synthetic V05 manifests, never reviewed Git exports.
function edit(root, changes, changeManifest = () => {}) {
  const manifest = read(root);
  for (const [key, data] of Object.entries(changes)) {
    const file = path.join(root, key);
    if (data === null) {
      fs.unlinkSync(file);
      delete manifest.files[key];
    } else {
      const content = typeof data === "string" || Buffer.isBuffer(data) ? data : encode(data);
      fs.writeFileSync(file, content);
      manifest.files[key] = hash(content);
    }
  }
  changeManifest(manifest);
  manifest.files = Object.fromEntries(Object.keys(manifest.files).sort().map(key => [key, manifest.files[key]]));
  const content = encode(manifest);
  fs.writeFileSync(path.join(root, "manifest.json"), content);
  return hash(content);
}

let parent, source, pin;
const local = name => path.join(parent, name);
function copy(root, name) {
  const target = local(name);
  fs.cpSync(root, target, { recursive: true, errorOnExist: true, force: false });
  return target;
}

before(() => {
  assert.ok(reference && path.isAbsolute(reference), "Set L03_SOURCE to the audited wave 13 V05 directory");
  assert.equal(verify(reference, audited, null, "pilot-release").fileCount, 468);
  parent = fs.mkdtempSync(path.join(os.tmpdir(), "l03-"));
  source = copy(reference, "mock source");
  const keys = Object.keys(read(source).files);
  const component = (name, keep) => keys.filter(key => key.startsWith(name + "/"))
    .map(key => key.slice(name.length + 1)).filter(keep);
  // Retain the audited scenario and replace only the disposable client inputs.
  const board = require("../scripts/midway-runtime-files.json").filter(file =>
    file.startsWith("interface/web/") || file === "server/midway-board.cjs" || file === "server/midway-v07-assets.cjs");
  fs.mkdirSync(path.join(source, "Core/interface/web/v07"), { recursive: true });
  const server = component("Core", key => /^engine\/modules\/aeronaval\//.test(key) ||
    /^server\/(adapters\/midway-1942\/|authorization\/|rooms\/midway-organization\.cjs)/.test(key) ||
    /^server\/(map-chart|room-format|scenario-adapters|scenario-catalog|scenario-content|server)\.cjs$/.test(key));
  const web = component("Website", key => (/^[\w-]+\.(js|css|html)$/.test(key) && key !== "pilot-settings.js") ||
    /^assets\/(fonts|branding|artwork\/cards)\//.test(key) ||
    /^assets\/artwork\/(access-pack-binoculars.png|homepage-hero-pacific.png|welcome-pack-generals-map-table-wide.jpg)$/.test(key));
  pin = edit(source, {
    ...Object.fromEntries(board.map(file => ["Core/" + file, bytes(path.join(__dirname, ".."), file)])),
    [core]: [...server, ...board, "server/midway-service.cjs"].sort(),
    [site]: [...web, "midway-settings.js"].sort(),
    [settings]: "export const publicMidwayOrigin = location.origin;\n",
    [service]: "throw new Error('Synthetic service must never run');\n",
    "Core/server/scenario-catalog.cjs": "throw new Error('Use the trusted catalog');\n"
  });
  verify(source, pin, null, "pilot-release");
});

after(() => {
  if (parent) fs.rmSync(parent, { recursive: true, force: true, maxRetries: 3 });
});

test("two independent paths reproduce the same runtime and canonical Midway bytes", t => {
  const a = local("one");
  const b = local("second runtime");
  const result = build(source, pin, a);
  const second = copy(source, "second source");
  fs.utimesSync(path.join(second, service), 100, 100);
  assert.deepEqual(build(second, pin, b), result);
  const { manifestSha256 } = result;
  t.diagnostic("Synthetic V05 " + pin + ", runtime " + manifestSha256 + ", files " + result.fileCount);
  assert.equal(manifestSha256, hash(bytes(a, "manifest.json")));
  assert.deepEqual(bytes(b, "manifest.json"), bytes(a, "manifest.json"));
  for (const root of [a, b]) assert.deepEqual(verify(root, manifestSha256), result);
  const input = read(source);
  const output = read(a);
  assert.deepEqual(fs.readdirSync(a).sort(), ["Core", "Library", "Website", "manifest.json"]);
  assert.deepEqual(Object.keys(output), ["format", "sourceManifestSha256", "repositories", "scenario", "files"]);
  assert.equal(output.format, "eskivoski.midway.runtime.v1");
  assert.equal(output.sourceManifestSha256, pin);
  assert.deepEqual(output.repositories, input.repositories);
  assert.deepEqual(output.scenario, input.scenarios["midway-1942"]);
  assert.equal(output.scenario.definition.sha256, midway);
  assert.deepEqual(createCatalog({ library: path.join(a, "Library") }).main.current.format.metadata, output.scenario);
  const keys = Object.keys(output.files);
  assert.deepEqual(keys, keys.slice().sort());
  assert.equal(keys.length, result.fileCount);
  const library = keys.filter(key => key.startsWith("Library/"));
  assert.equal(library.length, 59);
  assert.equal(library.filter(key => key.endsWith(".svg")).length, 27);
  assert.ok(library.includes("Library/units/visual-profiles.json"));
  assert.ok(!library.includes(navalPriorities));
  assert.ok(library.includes("Library/units/land/silhouettes/island.svg"));
  assert.ok(library.includes("Library/units/naval/silhouettes/carrier.svg"));
  assert.ok(keys.includes(installed));
  assert.ok(keys.includes("Website/assets/fonts/librebaskerville-OFL.txt"));
  assert.notEqual(output.files[installed], input.files[installed]);
  for (const key of keys) {
    assert.doesNotMatch(key, /manifest\.json|cartography|desert-war\/|battle-of-britain-1940|circuit|hurricane|do17|pilot\.cjs|tests\/|scripts\/|\.md$|mockup/);
    const origin = key === installed ? settings : key;
    assert.equal(output.files[key], input.files[origin]);
    assert.deepEqual(bytes(a, key), bytes(source, origin));
    assert.deepEqual(bytes(a, key), bytes(b, key));
  }
  verify(source, pin, null, "pilot-release");
});

test("V05 accepts only the two exact inventory paths and build requires the external source digest", () => {
  const out = local("rejected");
  build(reference, audited, out, /Missing reviewed file: Core\/scripts/);
  build(source, audited, out, /Manifest checksum mismatch/);
  build(source, pin.slice(1), out, /trusted manifest SHA-256/);
  const dir = copy(source, "changed");
  fs.appendFileSync(path.join(dir, "Core/README.md"), " ");
  build(dir, pin, out, /Content changed: Core\/README/);
  fs.copyFileSync(path.join(source, "Core/README.md"), path.join(dir, "Core/README.md"));
  for (const key of ["Core/scripts/midway-runtime.json", "Website/scripts/Midway-runtime-files.json",
    "Library/units/midway-runtime-files.json.bak", "Core/tests/midway-runtime-files.json"]) {
    verify(dir, edit(dir, { [key]: [] }), /Unreviewed source path/, "pilot-release");
    edit(dir, { [key]: null });
  }
  const collision = "Core/server/Server.cjs";
  const digest = edit(dir, {}, m => { m.files[collision] = m.files["Core/server/server.cjs"]; });
  build(dir, digest, out, /Path collision/);
});

test("L03 packages reviewed map representation, roles and naval priorities while excluding source-only data", () => {
  const dir = copy(source, "map representation");
  const data = { schemaVersion: 1, scenarioId: "midway-1942",
    families: { naval: [{ from: 1, through: 9, mode: "counter" }] } };
  const catalogRoles = "Library/units/roles.json";
  const scenarioRoles = "Library/scenarios/midway-1942/deployment/roles.json";
  const overrides = { schemaVersion: 1, scenarioId: "midway-1942",
    instanceOverrides: { "akagi-katescout-1": { primaryRole: "reconnaissance" } } };
  const sourceOnly = [
    ...[24, 28, 29, 30, 31].map(version =>
      "Library/scenarios/Battle of Britain v.2/La-Batalla-de-Inglaterra-v." + version + ".html"),
    "Library/scenarios/Battle of Britain v.2/Battle-over-Britain-test-3.html"
  ];
  const digest = edit(dir, {
    ...Object.fromEntries(sourceOnly.map(key => [key, "<!doctype html>"])),
    [navalPriorities]: { schemaVersion: 1, order: ["carrier", "heavy-cruiser"],
      models: { "ww2-pacific.tone": "heavy-cruiser" } },
    [representation]: data,
    [catalogRoles]: { schemaVersion: 1, families: { air: ["torpedo-bomber", "reconnaissance"] },
      models: { "ww2-pacific.kate": { family: "air", roles: ["torpedo-bomber", "reconnaissance"],
        primaryRole: "torpedo-bomber" } },
      modelAliases: { "ww2-pacific.kate-scout": "ww2-pacific.kate" } },
    [scenarioRoles]: overrides
  });
  verify(dir, digest, null, "pilot-release");
  const out = local("runtime map representation");
  const result = build(dir, digest, out);
  assert.deepEqual(verify(out, result.manifestSha256), result);
  for (const key of [representation, catalogRoles, scenarioRoles, navalPriorities]) {
    assert.equal(read(out).files[key], read(dir).files[key]);
    assert.deepEqual(bytes(out, key), bytes(dir, key));
  }
  const { scenario } = createCatalog({ library: path.join(out, "Library") }).main.current;
  assert.deepEqual(scenario.mapRepresentation.naval, Array(9).fill("counter"));
  assert.deepEqual(scenario.navalVisuals.get("enterprise"), { priority: 0, key: "enterprise" });
  assert.deepEqual(scenario.navalVisuals.get("tone"), { priority: 1, key: "tone" });
  assert.equal(scenario.roles.get("akagi-kate-1").classification.primaryRole, "torpedo-bomber");
  assert.equal(scenario.roles.get("akagi-katescout-1").classification.primaryRole, "reconnaissance");
  assert.equal(read(out).scenario.definition.sha256, midway);
  for (const key of sourceOnly) assert.equal(fs.existsSync(path.join(out, key)), false);

  const unreviewed = sourceOnly[0].replace("24.html", "25.html");
  verify(dir, edit(dir, { [unreviewed]: "<!doctype html>" }), /Unsafe source path in Library/, "pilot-release");
  edit(dir, { [unreviewed]: null });
  const invalid = edit(dir, { [representation]: { ...data, scenarioId: "other" } });
  build(dir, invalid, local("invalid map representation"), /Map representation scenario ID/);
  const invalidRoles = edit(dir, { [representation]: data, [scenarioRoles]: { ...overrides,
    instanceOverrides: { "akagi-katescout-1": { primaryRole: "carrier" } } } });
  build(dir, invalidRoles, local("invalid role override"), /Invalid roles or primary role/);
});

test("inventories reject instructions, missing files, collisions, previews and valid development material", () => {
  const dir = copy(source, "untrusted inventories");
  const out = local("invalid");
  const files = read(dir, core);
  for (const [list, failure] of [
    ["throw new Error('Do not execute')", /Invalid JSON/], [{ files }, /nonempty inventory/],
    [[], /nonempty inventory/], [files.slice().reverse(), /sorted unique/], [[files[0], ...files], /sorted unique/],
    [files.filter(file => file !== "server/midway-service.cjs"), /Missing runtime entry/],
    [files.filter(file => file !== "interface/web/v07/session.js"), /Missing runtime entry/]
  ]) build(dir, edit(dir, { [core]: list }), out, failure);
  for (const entry of [null, {}, 3, "*.js", "server", "server\\server.cjs", "./server/server.cjs",
    "../Website/index.html", "/server/server.cjs", "C:/file.js", "server/Server.cjs", "server/secret.cjs",
    "server/rooms/local-pilot.cjs", "server/rooms/circuit-pilot.cjs", "server/rooms/historical-pilot.cjs",
    "server/adapters/historical-air/content.cjs", "interface/circuit/index.html", "interface/historical-air/chart.js",
    "interface/web/game.js", "interface/web/index.html", "interface/web/interface.js",
    "tests/t07-browser.cjs", "scripts/pilot-release.cjs", "README.md", inventory]) {
    build(dir, edit(dir, { [core]: [entry] }), out, /Unapproved Core inventory/);
  }
  edit(dir, { [core]: files });
  const web = read(dir, site);
  build(dir, edit(dir, { [site]: web.filter(entry => entry !== "midway-settings.js") }), out, /Missing runtime settings/);
  for (const entry of ["pilot-settings.js", "assets/homepage-mockup.png", "assets/artwork/scenario-midway.png",
    "scripts/stage-family-pilot.cjs", "fixtures/login.html", "index.js", "site.js:stream", inventory]) {
    build(dir, edit(dir, { [site]: [...web, entry].sort() }), out, /Unapproved Website inventory/);
  }
  build(dir, edit(dir, { [site]: web, [settings]: bytes(dir, installed) }), out, /Laboratory settings/);
  build(dir, edit(dir, { [settings]: null }), out, /Missing reviewed file: Website\/midway-settings/);
});

test("a failed write removes only the newly created output and leaves the source verified", () => {
  const out = local("partial");
  const hook = local("short-write.cjs");
  fs.writeFileSync(hook, [
    'const fs = require("node:fs");',
    'const write = fs.writeFileSync;',
    'fs.writeFileSync = function (file, data, options) {',
    '  if (file === ' + JSON.stringify(path.join(out, "manifest.json")) + ') {',
    '    write(file, data.slice(0, 10), options);',
    '    throw new Error("Injected short write");',
    '  }',
    '  write(file, data, options);',
    '};'
  ].join("\n"));
  const result = spawnSync(process.execPath, ["--require", hook, path.join(__dirname, "../scripts/midway-release.cjs"),
    "build", "--source", source, "--sha256", pin, "--out", out], { encoding: "utf8", windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Injected short write/);
  assert.equal(fs.existsSync(out), false);
  verify(source, pin, null, "pilot-release");
});

test("re-pinned data still needs the actual Midway references, room format and canonical definition", () => {
  const dir = copy(source, "library");
  const out = local("altered");
  const base = "Library/scenarios/midway-1942/";
  const unit = "Library/units/air/kate.json";
  const art = "Library/units/air/silhouettes/kate.svg";
  const profiles = "Library/units/visual-profiles.json";
  const objectives = base + "objectives.json";
  const wrong = { ...read(dir, objectives), fullMinutes: read(dir, objectives).fullMinutes + 1 };
  const modelColors = read(dir, profiles).schemaVersion === 2;
  const colorSource = modelColors ? unit : profiles;
  const altered = read(dir, colorSource);
  if (modelColors) altered.colors.face = "#abcdef";
  else altered.profiles["us-surface"].face = "#abcdef";
  for (const [file, value, failure] of [
    [art, null, /Missing Midway resource/],
    [profiles, null, /Missing Midway resource/],
    [unit, null, /Unknown unit ID/],
    [unit, { ...read(dir, unit), silhouette: "units/air/silhouettes/../silhouettes/kate.svg" }, /Unexpected Midway unit/],
    [base + "scenario.json", { ...read(dir, base + "scenario.json"), map: { file: "../map.json" } }, /Unexpected Midway reference/],
    [colorSource, altered, /Unexpected Midway definition/],
    [objectives, wrong, /Unexpected Midway definition/]
  ]) {
    build(dir, edit(dir, { [file]: value }), out, failure);
    edit(dir, { [file]: bytes(source, file) });
  }
  const header = m => m.scenarios["midway-1942"];
  build(dir, edit(dir, {}, m => { header(m).saveVersion++; }), out, /Unexpected Midway definition or format/);
  const library = path.join(dir, "Library");
  edit(dir, { [objectives]: wrong });
  const alternate = createCatalog({ library }).main.current.format.metadata;
  assert.notEqual(alternate.definition.sha256, midway);
  build(dir, edit(dir, {}, m => { m.scenarios["midway-1942"] = alternate; }), out, /Unexpected Midway definition/);
});

test("L03 keeps both historical inset files and rejects incomplete content", () => {
  const dir = copy(source, "historical inset");
  const base = "Library/scenarios/midway-1942/historical-inset";
  const config = base + ".json", image = base + ".svg";
  const picture = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 2"><circle cx="1" cy="1" r="1"/></svg>';
  const metadata = { schemaVersion: 1, scenarioId: "midway-1942", chartNumber: "4188",
    chartYear: 1943, battleYear: 1942, boundaryYear: 1959, sourceUrl: "https://example.test/chart" };
  const digest = edit(dir, { [config]: metadata, [image]: picture });
  verify(dir, digest, null, "pilot-release");
  const out = local("runtime historical inset");
  const result = build(dir, digest, out);
  assert.deepEqual(verify(out, result.manifestSha256), result);
  for (const key of [config, image]) assert.deepEqual(bytes(out, key), bytes(dir, key));
  assert.equal(read(out).scenario.definition.sha256, midway);
  const { scenario } = createCatalog({ library: path.join(out, "Library") }).main.current;
  assert.equal(scenario.historicalInset.image, "data:image/svg+xml;base64," + Buffer.from(picture).toString("base64"));
  build(dir, edit(dir, { [config]: { ...metadata, sourceUrl: "javascript:alert(1)" } }),
    local("invalid inset"), /Invalid historical inset source URL/);
  build(dir, edit(dir, { [config]: metadata, [image]: null }), local("incomplete inset"), /Missing reviewed file/);
});

test("Draft v17 accepts the reviewed missions and rejects a re-pinned balance change", {
  skip: !process.env.L03_V17_SOURCE && !process.env.L03_V17_SHA256
}, () => {
  const { L03_V17_SOURCE: root, L03_V17_SHA256: digest } = process.env;
  assert.ok(root && path.isAbsolute(root));
  assert.match(digest, /^[a-f0-9]{64}$/);
  const out = local("v17 runtime");
  const result = build(root, digest, out);
  assert.deepEqual(verify(out, result.manifestSha256), result);
  const output = read(out);
  const expected = read(root).scenarios["midway-1942"];
  assert.deepEqual(output.scenario, expected);
  assert.equal(expected.scenario.version, 4);
  assert.equal(expected.scenario.rulesVersion, 3);
  assert.equal(expected.definition.sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");

  // Both headers and file digests agree with this unreviewed simulation.
  // Only the trusted release policy should prevent its distribution.
  const dir = copy(root, "modified v17");
  const balance = "Library/scenarios/midway-1942/deployment/balance.json";
  const data = read(dir, balance);
  data.airCombat.fighterAmmoMinutes++;
  const index = "Library/scenarios/midway-1942/content-inventory.json";
  const inventory = read(dir, index);
  inventory.files[balance.slice("Library/".length)].sha256 = hash(encode(data));
  edit(dir, { [balance]: data, [index]: inventory });
  const other = createCatalog({ library: path.join(dir, "Library") }).main.current.format.metadata;
  assert.notEqual(other.definition.sha256, expected.definition.sha256);
  const changed = edit(dir, {}, m => { m.scenarios["midway-1942"] = other; });
  build(dir, changed, local("unreviewed missions"), /Unexpected Midway definition or format/);
  const altered = edit(out, { [balance]: data }, m => { m.scenario = other; });
  verify(out, altered, /Unexpected Midway definition or format/);
});

test("verification detects altered, missing, additional and re-pinned unrelated files", () => {
  const root = local("verify");
  const { manifestSha256: digest } = build(source, pin, root);
  const file = path.join(root, service);
  const data = bytes(root, service);
  fs.writeFileSync(file, Buffer.alloc(data.length));
  verify(root, digest, /Content changed/);
  fs.unlinkSync(file);
  verify(root, digest, /Missing file/);
  fs.writeFileSync(file, data);
  const extra = path.join(root, "Core", "extra");
  fs.writeFileSync(extra, "local");
  verify(root, digest, /Unexpected entry/);
  fs.unlinkSync(extra);
  fs.mkdirSync(extra);
  verify(root, digest, /Unexpected entry/);
  fs.rmdirSync(extra);
  const manifest = path.join(root, "manifest.json");
  const original = bytes(root, "manifest.json");
  fs.appendFileSync(manifest, "\n");
  verify(root, digest, /Manifest checksum mismatch/);
  fs.writeFileSync(manifest, original);
  verify(root, digest);
  for (const [key, failure] of [
    ["Library/units/air/hurricane.json", /Unexpected runtime inventory/],
    ["Library/units/air/silhouettes/do17.svg", /Unexpected runtime inventory/],
    ["Core/server/rooms/local-pilot.cjs", /Unexpected runtime path/],
    ["Website/assets/homepage-mockup.webp", /Unexpected runtime path/],
    [settings, /Unexpected runtime path/]
  ]) {
    verify(root, edit(root, { [key]: bytes(source, key) }), failure);
    assert.equal(edit(root, { [key]: null }), digest);
  }
  verify(root, edit(root, {}, m => { m.repositories.Core.local = "private"; }), /Unexpected repository metadata/);
});

test("hard links, junctions, nested outputs and occupied destinations leave the original intact", () => {
  const dir = copy(source, "protected");
  const root = local("occupied");
  const { manifestSha256: digest } = build(dir, pin, root);
  const out = local("linked");
  const junction = process.platform === "win32" ? "junction" : "dir";
  const link = local("alias");
  fs.symlinkSync(dir, link, junction);
  build(link, pin, out, /unlinked directory/);
  build(dir, pin, path.join(link, "extra"), /unlinked directory/);
  fs.unlinkSync(link);
  for (const [folder, reject] of [[dir, () => build(dir, pin, out, /independent regular file|Expected directory/)],
    [root, () => verify(root, digest, /independent regular file|Expected directory/)]]) {
    const file = path.join(folder, service);
    fs.linkSync(file, link);
    reject();
    fs.unlinkSync(link);
    const target = path.join(folder, "Website");
    fs.renameSync(target, link);
    fs.symlinkSync(link, target, junction);
    reject();
    fs.unlinkSync(target);
    fs.renameSync(link, target);
  }
  build(dir, pin, path.join(dir, "Core", "nested"), /overlaps/);
  for (const destination of [root, dir]) {
    run("midway-release", ["build", "--source", dir, "--sha256", pin, "--out", destination], /EEXIST|overlaps/);
  }
  verify(root, digest);
  verify(dir, pin, null, "pilot-release");
});
