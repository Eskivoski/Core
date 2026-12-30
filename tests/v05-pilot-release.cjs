"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const tool = path.join(__dirname, "../scripts/pilot-release.cjs");
const six = {
  Core: "7b11a51d0d1d8b005d289b8fa7fd3721c43ef9a9",
  Website: "4abb15cff5705537bfc53bd14e5bd922f83cec33",
  Library: "86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88"
};
const seven = {
  Core: "1e32482190e807b40f20a97e59e6e9efd043c59e",
  Website: "efa1728231949df006fd959ad082a982ca4023a8",
  Library: "6ab9810c555171619bfdcbc914edb0526456d0c6"
};

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "v05-test-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

function source(name) {
  const key = "V05_" + name.toUpperCase() + "_GIT";
  assert.ok(process.env[key], "Set " + key + " to a Git store containing both reviewed revisions");
  return path.resolve(process.env[key]);
}

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

function run(args, failure) {
  return invoke(tool, args, failure);
}

function invoke(script, args, failure, env = process.env) {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, result.stderr);
  if (failure) return assert.match(result.stderr, failure);
  return JSON.parse(result.stdout);
}

function build(root, pins, failure, stores = {}) {
  const inputs = Object.entries(pins).flatMap(([name, sha]) => {
    const option = "--" + name.toLowerCase();
    return [option, stores[name] ?? source(name), option + "-sha", sha];
  });
  return run(["export", ...inputs, "--out", root], failure);
}

const check = (root, digest, failure) => run(["verify", "--dir", root, "--sha256", digest], failure);

test("both pinned pilots reproduce every source blob, tree and room format", t => {
  const parent = scratch(t);
  const shared = {};
  for (const [label, pins, expected] of [
    ["six", six, "cd6c175b7095b0ea0b9a21337ab46b2441b195135eb30ce152a3fbefccf28df5"],
    ["seven", seven, "51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0"]
  ]) {
    const root = path.join(parent, label);
    const copy = path.join(parent, label + " copy");
    const result = build(root, pins);
    assert.equal(result.manifestSha256, expected);
    assert.deepEqual(build(copy, pins), result);
    assert.deepEqual(check(copy, expected), result);
    const { schema, repositories, scenarios, files } = JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
    assert.equal(schema, 1);
    let count = 0;
    for (const [name, commit] of Object.entries(pins)) {
      const tree = git(source(name), "rev-parse", commit + "^{tree}");
      assert.deepEqual(repositories[name], { commit, tree });
      for (const line of git(source(name), "ls-tree", "-r", commit).split("\n")) {
        const [, oid, relative] = /^100644 blob (\w+)\t(.+)$/.exec(line);
        const key = name + "/" + relative;
        const bytes = fs.readFileSync(path.join(root, key));
        assert.equal(createHash("sha1").update("blob " + bytes.length + "\0").update(bytes).digest("hex"), oid);
        assert.equal(createHash("sha256").update(bytes).digest("hex"), files[key]);
        count++;
      }
    }
    assert.equal(count, result.fileCount);
    const rules = { "midway-1942": "aeronaval.midway", "t05a-circuit": "test.air-navigation" };
    if (pins === seven) rules["battle-of-britain-1940"] = "air.sector";
    assert.deepEqual(Object.keys(scenarios), Object.keys(rules));
    for (const [id, ruleset] of Object.entries(rules)) {
      const metadata = scenarios[id];
      assert.deepEqual(metadata.scenario, { id, version: 1, ruleset, rulesVersion: 1 });
      assert.equal(metadata.definition.schemaVersion, 1);
      assert.match(metadata.definition.sha256, /^[0-9a-f]{64}$/);
      assert.equal(metadata.saveVersion, 1);
      assert.equal(metadata.historyVersion, 1);
      if (pins === six) shared[id] = metadata;
      else if (shared[id]) assert.deepEqual(metadata, shared[id]);
    }
  }
});

test("verification detects changes, omissions, unexpected paths, links and manifest replacement", t => {
  const parent = scratch(t);
  const root = path.join(parent, "candidate");
  const { manifestSha256: digest } = build(root, seven);
  const file = path.join(root, "Website/index.html");
  const original = fs.readFileSync(file);
  fs.writeFileSync(file, Buffer.alloc(original.length));
  check(root, digest, /Content changed: Website\/index.html/);
  fs.unlinkSync(file);
  check(root, digest, /Missing file: Website\/index.html/);
  const external = path.join(parent, "external");
  fs.writeFileSync(external, original);
  fs.linkSync(external, file);
  check(root, digest, /independent regular file/);
  fs.unlinkSync(file);
  fs.writeFileSync(file, original);
  const extra = path.join(root, "Core/.env");
  fs.writeFileSync(extra, "local only");
  check(root, digest, /Unexpected entry/);
  fs.unlinkSync(extra);
  fs.mkdirSync(extra);
  check(root, digest, /Unexpected entry/);
  fs.rmdirSync(extra);
  check(root, digest);
  const manifest = path.join(root, "manifest.json");
  fs.writeFileSync(manifest, fs.readFileSync(manifest, "utf8").replace(seven.Core, six.Core));
  check(root, digest, /Manifest checksum mismatch/);
  const invalid = JSON.parse(fs.readFileSync(manifest));
  delete invalid.scenarios["midway-1942"].historyVersion;
  const bytes = JSON.stringify(invalid);
  fs.writeFileSync(manifest, bytes);
  check(root, createHash("sha256").update(bytes).digest("hex"), /Invalid room metadata/);
});

test("rejects aliases, tree IDs, mixed generations and occupied destinations", t => {
  const parent = scratch(t);
  const out = path.join(parent, "out");
  for (const Core of ["HEAD", seven.Core.slice(0, 8), seven.Core + "^"]) {
    build(out, { ...seven, Core }, /full commit SHA/);
  }
  build(out, { ...seven, Core: git(source("Core"), "rev-parse", seven.Core + "^{tree}") }, /Expected a commit/);
  for (const name of Object.keys(six)) {
    build(out, { ...seven, [name]: six[name] }, /Incomplete historical pilot/);
    assert.ok(!fs.existsSync(out));
  }
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(out, "keep"), "original");
  build(out, seven, /EEXIST/);
  assert.equal(fs.readFileSync(path.join(out, "keep"), "utf8"), "original");
});

test("only reviewed Git blobs enter the export, even with local changes and a replacement ref", t => {
  const parent = scratch(t);
  const out = path.join(parent, "out");
  const repo = path.join(parent, "local");
  git(parent, "init", "-q", "--object-format=sha1", repo);
  const objects = git(source("Core"), "rev-parse", "--path-format=absolute", "--git-path", "objects");
  fs.writeFileSync(path.join(repo, ".git/objects/info/alternates"), objects + "\n");
  git(repo, "read-tree", seven.Core);
  const shots = "docs/master/images";
  fs.mkdirSync(path.join(repo, shots), { recursive: true });
  fs.cpSync(path.join(__dirname, "..", shots), path.join(repo, shots), { recursive: true });
  git(repo, "add", "-f", shots);
  const snapshot = () => git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.test",
    "commit-tree", git(repo, "write-tree"), "-m", "Master screenshots");
  const docs = path.join(parent, "docs-export");
  build(docs, { ...seven, Core: snapshot() }, null, { Core: repo });
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "contacts")).sort(),
    ["jp-390.png", "us-390.png"]);
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "controls")).sort(),
    ["desktop-measured.png", "desktop-overview.png", "mobile-overview.png", "mobile-unit.png"]);
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "deployment")).sort(),
    ["desktop-drag.png", "desktop-members.png", "mobile-setup.png", "mobile-stack.png"]);
  const reviewed = git(repo, "write-tree");
  for (const sibling of ["contacts/extra.png", "controls/extra.png", "deployment/extra.png",
    "waves/extra.html"]) {
    const extra = shots + "/" + sibling;
    fs.mkdirSync(path.dirname(path.join(repo, extra)), { recursive: true });
    fs.writeFileSync(path.join(repo, extra), "unreviewed");
    git(repo, "add", "-f", extra);
    build(out, { ...seven, Core: snapshot() }, /Unreviewed source path/, { Core: repo });
    git(repo, "read-tree", reviewed);
  }
  git(repo, "read-tree", seven.Core);
  fs.writeFileSync(path.join(repo, "README.md"), "local edit");
  fs.writeFileSync(path.join(repo, ".env"), "local only");
  fs.writeFileSync(path.join(repo, "access.json"), "{}");
  git(repo, "add", "-f", "access.json");
  const tree = git(repo, "write-tree");
  const other = git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.test",
    "commit-tree", tree, "-m", "Unapproved runtime file");
  git(repo, "replace", seven.Core, other);
  build(path.join(repo, "out"), seven, /Destination inside Git storage/, { Core: repo });
  build(out, { ...seven, Core: other }, /Unreviewed source path/, { Core: repo });
  assert.ok(!fs.existsSync(out));
  const nested = path.join(repo, "subdirectory");
  fs.mkdirSync(nested);
  const result = build(out, seven, null, { Core: nested });
  assert.equal(result.manifestSha256, "51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0");
  assert.ok(!fs.existsSync(path.join(out, "Core/.env")));
  assert.ok(!fs.existsSync(path.join(out, "Core/access.json")));
  assert.ok(!fs.existsSync(path.join(out, "Core/.git")));
});

test("candidate checkouts produce separate reproducible source and Midway runtime packages",
  { skip: !process.env.V05_CHECK_CANDIDATE }, t => {
    const parent = scratch(t);
    const pins = Object.fromEntries(Object.keys(seven).map(name => [name, git(source(name), "rev-parse", "HEAD")]));
    const manifest = root => JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
    const candidate = path.join(parent, "candidate");
    const second = path.join(parent, "second candidate");
    const runtime = path.join(parent, "runtime");
    const runtimeCopy = path.join(parent, "second runtime");
    const release = path.join(__dirname, "../scripts/midway-release.cjs");
    const input = build(candidate, pins);
    assert.deepEqual(build(second, pins), input);
    for (const root of [candidate, second]) assert.deepEqual(check(root, input.manifestSha256), input);
    const sources = manifest(candidate);
    assert.deepEqual(manifest(second), sources);

    const result = invoke(release, ["build", "--source", candidate, "--sha256", input.manifestSha256, "--out", runtime]);
    assert.deepEqual(invoke(release, ["build", "--source", second, "--sha256", input.manifestSha256, "--out", runtimeCopy]), result);
    for (const root of [runtime, runtimeCopy]) {
      assert.deepEqual(invoke(release, ["verify", "--dir", root, "--sha256", result.manifestSha256]), result);
    }
    const packaged = manifest(runtime);
    assert.deepEqual(packaged, manifest(runtimeCopy));
    const midway = "Library/scenarios/midway-1942/";
    const v07 = new Set(["v07/scenario.json", "v07/map.json", "v07/deployment/units.json",
      "deployment/balance-v07-profiles.json"].map(file => midway + file));
    const validator = "Core/scripts/validate-midway-v07-profiles.cjs";
    assert.ok(packaged.files[validator]);
    for (const key of v07) assert.ok(packaged.files[key], key);
    const { files: inventory } = JSON.parse(fs.readFileSync(path.join(candidate, midway, "content-inventory.json")));
    for (const [file, { use, sha256 }] of Object.entries(inventory)) {
      const key = "Library/" + file;
      assert.equal(sources.files[key], sha256, key);
      if (v07.has(key)) assert.equal(use, "source-only");
      assert.equal(packaged.files[key], use === "midway-runtime" || v07.has(key) ? sha256 : undefined, key);
    }
    for (const [key, sha256] of Object.entries(packaged.files)) {
      const origin = key === "Website/pilot-settings.js" ? "Website/midway-settings.js" : key;
      assert.equal(sources.files[origin], sha256, key);
      if (key !== validator) assert.doesNotMatch(key, /(^|\/)(docs|scripts|tests|cartography)\/|\.md$/);
    }
    for (const key of [midway + "Midway Dec 27 v.06.html", midway + "cartography/index.html",
      midway + "cartography/geo.js", "Core/docs/master/images/waves/us.png",
      "Library/scenarios/Battle of Britain v.2/Battle over Britan v.01.html",
      "Library/scenarios/battle-of-britain-1940/scenario.json"]) {
      assert.ok(sources.files[key], key);
      assert.ok(!packaged.files[key], key);
    }
    for (const version of ["02", "06", "08", "10", "11", "12", "14"]) {
      const archive = "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v." + version + ".html";
      if (git(source("Library"), "ls-tree", "-r", pins.Library, "--", archive)) {
        const bytes = execFileSync("git", ["cat-file", "blob", pins.Library + ":" + archive],
          { cwd: source("Library"), maxBuffer: 8 * 1024 * 1024 });
        assert.equal(sources.files["Library/" + archive], createHash("sha256").update(bytes).digest("hex"));
        assert.deepEqual(fs.readFileSync(path.join(candidate, "Library", archive)), bytes);
      }
      assert.ok(!Object.hasOwn(packaged.files, "Library/" + archive));
      assert.ok(!fs.existsSync(path.join(runtime, "Library", archive)));
    }
    assert.equal(packaged.files[midway + "colors.json"], sources.files[midway + "colors.json"]);
    assert.deepEqual(Object.keys(sources.scenarios), ["midway-1942", "t05a-circuit", "battle-of-britain-1940"]);
    assert.deepEqual(packaged.scenario, sources.scenarios["midway-1942"]);
    assert.equal(packaged.scenario.scenario.version, 4);
    assert.equal(packaged.scenario.scenario.rulesVersion, 3);
    assert.equal(packaged.scenario.definition.sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
    const { createCatalog } = require(path.join(runtime, "Core/server/scenario-catalog.cjs"));
    assert.deepEqual(createCatalog({ library: path.join(runtime, "Library") }).main.current.format.metadata, packaged.scenario);
    assert.deepEqual(packaged.scenarioV07, sources.scenarioV07);
    assert.deepEqual(packaged.scenarioV07, {
      scenario: { id: "midway-1942", version: 6, ruleset: "aeronaval.midway", rulesVersion: 5 },
      definition: { schemaVersion: 1, sha256: "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2" },
      saveVersion: 1, historyVersion: 1
    });
    const { createMapPreview } = require(path.join(runtime, "Core/server/adapters/midway-1942/simulation.cjs"));
    const { createRoomFormat } = require(path.join(runtime, "Core/server/room-format.cjs"));
    const rules = createMapPreview(path.join(runtime, "Library"));
    assert.deepEqual(createRoomFormat(rules.scenario).metadata, packaged.scenarioV07);
    const install = path.join(__dirname, "../scripts/midway-install.cjs");
    const installed = path.join(parent, "installed");
    const active = { ...process.env, MIDWAY_V07_RULES: "1" };
    assert.deepEqual(invoke(install, ["--source", runtime, "--sha256", result.manifestSha256, "--out", installed], null, active),
      { manifestSha256: result.manifestSha256 });
    assert.deepEqual(invoke(release, ["verify", "--dir", installed, "--sha256", result.manifestSha256]), result);
    checkRulesRejections({ second, runtimeCopy, release, install, active, parent });
    t.diagnostic("Source " + input.manifestSha256 + " (" + input.fileCount + " files), runtime " +
      result.manifestSha256 + " (" + result.fileCount + " files)");

    const repo = path.join(parent, "unreviewed");
    git(parent, "init", "-q", "--object-format=sha1", repo);
    const objects = git(source("Library"), "rev-parse", "--path-format=absolute", "--git-path", "objects");
    fs.writeFileSync(path.join(repo, ".git/objects/info/alternates"), objects + "\n");
    const out = path.join(parent, "rejected");
    for (const [file, failure] of [
      ["scenarios/midway-1942/cartography/extra.html", /Unreviewed source path: .*extra\.html/],
      ["units/air/new-type.json", /Unreviewed source path: .*new-type\.json/],
      ["scenarios/midway-1942/colors.json", /Invalid Library inventory entry: .*colors\.json/]
    ]) {
      git(repo, "read-tree", pins.Library);
      const changed = path.join(repo, file);
      fs.mkdirSync(path.dirname(changed), { recursive: true });
      fs.writeFileSync(changed, "{}\n");
      git(repo, "add", "-f", file);
      const Library = git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.test",
        "commit-tree", git(repo, "write-tree"), "-m", "Unreviewed source change");
      build(out, { ...pins, Library }, failure, { Library: repo });
      assert.ok(!fs.existsSync(out));
    }
  });

// Re-pin independent copies. A caller who supplies a new manifest cannot
// authorize an extra script, change a rule input or substitute an edition.
function checkRulesRejections({ second, runtimeCopy, release, install, active, parent }) {
  const digest = bytes => createHash("sha256").update(bytes).digest("hex");
  function reject(root, change, error) {
    const source = root === second;
    const file = path.join(root, "manifest.json");
    const bytes = fs.readFileSync(file);
    const manifest = JSON.parse(bytes);
    const original = new Map();
    function replace(key, content) {
      const target = path.join(root, key);
      original.set(target, fs.existsSync(target) ? fs.readFileSync(target) : null);
      if (content === null) {
        delete manifest.files[key];
        fs.unlinkSync(target);
        // Keep the synthetic tree consistent with its re-pinned file map.
        const directory = path.dirname(target);
        if (!fs.readdirSync(directory).length) fs.rmdirSync(directory);
        return;
      }
      fs.writeFileSync(target, content);
      manifest.files[key] = digest(content);
    }
    change(manifest, replace);
    const updated = JSON.stringify(manifest, null, 2) + "\n";
    fs.writeFileSync(file, updated);
    const hash = digest(updated);
    invoke(source ? tool : release, ["verify", "--dir", root, "--sha256", hash], error);
    if (!source) {
      const out = path.join(parent, "bad-install");
      invoke(install, ["--source", root, "--sha256", hash, "--out", out], /source preflight/, active);
      assert.equal(fs.existsSync(out), false);
    }
    for (const [file, content] of original) {
      if (content === null) fs.unlinkSync(file);
      else {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, content);
      }
    }
    fs.writeFileSync(file, bytes);
  }
  const base = "Library/scenarios/midway-1942/";
  const index = base + "content-inventory.json";
  const input = base + "deployment/balance-v07-profiles.json";
  for (const root of [second, runtimeCopy]) {
    reject(root, manifest => { manifest.scenarioV07.historyVersion++; }, /Unexpected Midway 6\/5 metadata/);
    reject(root, manifest => { delete manifest.scenarioV07; }, /Midway 6\/5 metadata/);
    reject(root, ({ files }, replace) => {
      replace(input, Buffer.concat([fs.readFileSync(path.join(root, input)), Buffer.from("\n")]));
      if (root === second) {
        const inventory = JSON.parse(fs.readFileSync(path.join(root, index)));
        inventory.files[input.slice("Library/".length)].sha256 = files[input];
        replace(index, JSON.stringify(inventory));
      }
    }, /Unexpected Midway 6\/5 input/);
  }
  reject(second, manifest => { manifest.scenarios["midway-1942"] = manifest.scenarioV07; },
    /Unexpected Midway definition or format/);
  reject(second, (_, replace) => {
    const inventory = JSON.parse(fs.readFileSync(path.join(second, index)));
    inventory.files[input.slice("Library/".length)].use = "midway-runtime";
    replace(index, JSON.stringify(inventory));
  }, /Unexpected Midway 6\/5 input/);
  reject(runtimeCopy, (_, replace) => replace("Core/scripts/validate-midway-v07-profiles.cjs", null),
    /Missing runtime entry: Core\/scripts\/validate-midway-v07-profiles/);
  reject(runtimeCopy, (_, replace) => replace(base + "v07/scenario.json", null), /Unexpected Midway 6\/5 input/);
  reject(runtimeCopy, (_, replace) => replace("Core/scripts/extra.cjs", ""), /Unexpected runtime path/);
}
