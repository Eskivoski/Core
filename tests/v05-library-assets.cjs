"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const tool = path.join(__dirname, "../scripts/pilot-release.cjs");
const core = "125dc5ac01ee017995cba18ae0ee7663130bd7ec";
const website = "13f1ee9958a258fe7ff40489847effd6a082f21e";
const previous = "6ab9810c555171619bfdcbc914edb0526456d0c6";
const current = "00ed36102d7815570edfbf25724b50d47bd74ef4";
const html = "scenarios/Battle of Britain v.2/Dia-del-Aguila-Jugable-v22.html";
const december = "scenarios/Battle of Britain v.2/Battle over Britain Dec 28 v.02.html";
const decemberLatest = december.replace("v.02", "v.12");
const map = "scenarios/desert-war/assets/La-Guerra-del-Desierto-mapa-v3-ETOPO1";
const assets = [html, map + ".png", map + ".svg"];
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

function scratch(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "v05-assets-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 }));
  return root;
}

function source(name) {
  const key = "V05_" + name + "_GIT";
  assert.ok(process.env[key], "Set " + key + " as documented in docs/v05-pilot-release.md");
  return path.resolve(process.env[key]);
}

function run(args, failure) {
  const result = spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, result.stderr);
  if (failure) return assert.match(result.stderr, failure);
  return JSON.parse(result.stdout);
}

function build(root, revision, repo = source("LIBRARY"), failure) {
  return run(["export", "--out", root, "--core", source("CORE"), "--core-sha", core,
    "--website", source("WEBSITE"), "--website-sha", website, "--library", repo, "--library-sha", revision], failure);
}

const verify = (root, digest, failure) => run(["verify", "--dir", root, "--sha256", digest], failure);
const manifest = root => JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));

test("all three Library assets reproduce as opaque bytes with unchanged pilot definitions", t => {
  const parent = scratch(t);
  const old = path.join(parent, "previous");
  const a = path.join(parent, "first");
  const b = path.join(parent, "second");
  assert.equal(build(old, previous).manifestSha256, "cef4ca166711288cc3c9b6e5e306c85b17b5cd0d391e4d4404f358cd4254efe9");
  const result = build(a, current);
  assert.deepEqual(build(b, current), result);
  const digest = "eb301daeffeea21aa1388308ee1638497bc44f7e66bcad40512bbea32d8d83a6";
  for (const dir of [a, b]) assert.deepEqual(verify(dir, digest), result);

  const before = manifest(old);
  const after = manifest(a);
  assert.deepEqual(after.scenarios, before.scenarios);
  assert.deepEqual(Object.keys(after.scenarios).sort(), ["battle-of-britain-1940", "midway-1942", "t05a-circuit"]);
  assert.equal(after.repositories.Library.commit, current);
  const expected = { ...before.files };
  for (const relative of assets) {
    const bytes = execFileSync("git", ["cat-file", "blob", current + ":" + relative],
      { cwd: source("LIBRARY"), maxBuffer: 4 * 1024 * 1024 });
    const key = "Library/" + relative;
    expected[key] = sha256(bytes);
    assert.equal(sha256(fs.readFileSync(path.join(a, key))), expected[key]);
  }
  assert.deepEqual(after.files, expected);
  fs.appendFileSync(path.join(a, "Library", html), " ");
  verify(a, digest, /Content changed: Library/);
  fs.unlinkSync(path.join(b, "Library", map + ".png"));
  verify(b, digest, /Missing file: Library/);
});

test("export and verification reject near misses while existing SVG paths remain valid", t => {
  const parent = scratch(t);
  const repo = path.join(parent, "fixture");
  const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();
  fs.mkdirSync(repo);
  git("init", "-q", "--object-format=sha1");
  const objects = git("-C", source("LIBRARY"), "rev-parse", "--path-format=absolute", "--git-path", "objects");
  fs.writeFileSync(path.join(repo, ".git/objects/info/alternates"), objects + "\n");
  const blob = git("rev-parse", previous + ":README.md");
  function withFile(relative, mode = "100644") {
    git("read-tree", previous);
    git("update-index", "--add", "--cacheinfo", mode, blob, relative);
    return git("-c", "user.name=Test", "-c", "user.email=test@example.test",
      "commit-tree", git("write-tree"), "-m", "Exercise Library path policy");
  }

  const root = path.join(parent, "existing");
  const sibling = "scenarios/desert-war/assets/another.svg";
  const { manifestSha256 } = build(root, withFile(sibling), repo);
  verify(root, manifestSha256);
  const original = manifest(root);
  assert.ok(original.files["Library/" + sibling]);
  for (const relative of [html.replace("v22", "v23"), html.replace(" v.2", " v.3"), html + ".js",
    december.replace("v.02", "v.03"), december.replace("Dec", "dec"), december + ".js",
    december.replace(" v.2/", " v.3/"),
    decemberLatest.replace("v.12", "v.09"), decemberLatest.replace("v.12", "v.13"),
    decemberLatest.replace("v.12", "v.15"),
    decemberLatest.replace("Dec", "dec"), decemberLatest + ".js", decemberLatest.replace(" v.2/", " v.3/"),
    map + "-copy.png", map + ".jpg", map.replace("assets", "other") + ".png"]) {
    const out = path.join(parent, "rejected");
    const rejection = /Unsafe source path in Library|Unreviewed source path: Library/;
    build(out, withFile(relative), repo, rejection);
    assert.equal(fs.existsSync(out), false);
    // Supply a matching digest so verification must enforce the path policy itself.
    const files = { ...original.files, ["Library/" + relative]: sha256("") };
    const bytes = JSON.stringify({ ...original, files });
    fs.writeFileSync(path.join(root, "manifest.json"), bytes);
    verify(root, sha256(bytes), rejection);
  }
  for (const [file, mode] of [[december, "100755"], [december, "120000"],
    [decemberLatest, "100755"], [decemberLatest, "120000"]]) {
    const out = path.join(parent, "rejected");
    build(out, withFile(file, mode), repo, /Expected regular non-executable files in Library/);
    assert.ok(!fs.existsSync(out));
  }
});
