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
  const result = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, result.stderr);
  if (failure) return assert.match(result.stderr, failure);
  return JSON.parse(result.stdout);
}

function build(root, pins, failure, core = source("Core")) {
  const inputs = Object.entries(pins).flatMap(([name, sha]) => {
    const option = "--" + name.toLowerCase();
    return [option, name === "Core" ? core : source(name), option + "-sha", sha];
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
  build(docs, { ...seven, Core: snapshot() }, null, repo);
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "contacts")).sort(),
    ["jp-390.png", "us-390.png"]);
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "controls")).sort(),
    ["desktop-measured.png", "desktop-overview.png", "mobile-overview.png", "mobile-unit.png"]);
  assert.deepEqual(fs.readdirSync(path.join(docs, "Core", shots, "deployment")).sort(),
    ["desktop-drag.png", "desktop-members.png", "mobile-setup.png", "mobile-stack.png"]);
  const reviewed = git(repo, "write-tree");
  for (const dir of ["contacts", "controls", "deployment"]) {
    const extra = shots + "/" + dir + "/extra.png";
    fs.writeFileSync(path.join(repo, extra), "unreviewed");
    git(repo, "add", "-f", extra);
    build(out, { ...seven, Core: snapshot() }, /Unreviewed source path/, repo);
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
  build(path.join(repo, "out"), seven, /Destination inside Git storage/, repo);
  build(out, { ...seven, Core: other }, /Unreviewed source path/, repo);
  assert.ok(!fs.existsSync(out));
  const nested = path.join(repo, "subdirectory");
  fs.mkdirSync(nested);
  const result = build(out, seven, null, nested);
  assert.equal(result.manifestSha256, "51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0");
  assert.ok(!fs.existsSync(path.join(out, "Core/.env")));
  assert.ok(!fs.existsSync(path.join(out, "Core/access.json")));
  assert.ok(!fs.existsSync(path.join(out, "Core/.git")));
});
