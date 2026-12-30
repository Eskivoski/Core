"use strict";

// M07-29 only. The inputs are Git objects, never the contents of a running site.
// Run from a trusted checkout with the historical tools in separate worktrees.
const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { inventory } = require("../../scripts/design-copy-files.cjs");

const core = path.resolve(__dirname, "../..");
const sibling = name => path.resolve(core, "..", name);
const release = sibling("Release220");
const prior = sibling("Prior");
const historical = sibling("E01");
const lab = process.env.M07_RELEASE_LAB;
assert.ok(lab && path.isAbsolute(lab), "Set M07_RELEASE_LAB to a fresh absolute scratch path outside Git");

// A new rehearsal takes externally reviewed pins. Never derive the expected
// hashes from the package under test, or pass newer pins to older tools.
const candidate = process.env.M07_RELEASE_V07_PINS;
if (candidate !== undefined) assert.match(candidate, /^[a-f0-9]{40}:[a-f0-9]{64}:[a-f0-9]{64}$/);
const [commit, sourceHash, runtimeHash] = candidate?.split(":") ?? [];
const current = candidate ? {
  core: commit,
  library: "f0d340a2036a383ceea1247df929df2099dfe68a",
  website: "1712df73520559ea8dcc2fa78551b3d43a6d06a9",
  source: sourceHash, runtime: runtimeHash
} : {
  core: "04a118cbdca6793ae6da2f886d401df335c7565d",
  library: "756fb4254fc48a981fe9a844769a2a8247d23631",
  website: "cdb67e4d90c20491d0d97bba1c306a83522e0d06",
  source: "ea536a2bed693e9471d180fa8d6f09c91c14d59a7e6d2d5765f03467384da249",
  runtime: "b6f663c133876a665d8e27b2267a62981dd01d3a614a32d4aa704b5c9e9face6"
};
const previous = {
  core: "a57cfce926f5d234c0738eec92c3f4ce4b5d02d3",
  library: "756fb4254fc48a981fe9a844769a2a8247d23631",
  website: "cdb67e4d90c20491d0d97bba1c306a83522e0d06",
  source: "ac712b9399bb542f5a48976bc4f6a0ee5cfab5bf5944429a73876e10491cbc91",
  runtime: "4ea77a5f0db738c3c6db885b35c6b854c4f0dd9276ec12cc9d9342af2d262335"
};
const original = {
  core: "e7e5e30e2dc72372918aae9e3db6d53ca84ecc41",
  library: "5947e22108dd25724a437157cfbabfe8da982425",
  website: "e1cbfe687b015c8551eced4cfb84e36603c8b890",
  source: "387158e280aee0bf1e0a3c580bf256aa6c3f59991831a565f6311d6da6ee193c",
  runtime: "89bcea937b903ba342266469c3ce982ef0cdfbde072c69f18c0d82b52d524eed"
};
const packages = { A: current, B: current, Prior: previous, Historical: original };
const dir = (name, stage = "installed") => path.join(lab, name, stage);
const tools = name => packages[name] === current ? release : prior;
const verify = (stage, root, hash) => [stage, "verify", "--dir", root, "--sha256", hash];
const install = (input, hash, output) =>
  ["midway-install", "--source", input, "--sha256", hash, "--out", output];

function run(checkout, [script, ...args], failure) {
  const cmd = path.join(checkout, "scripts", script + ".cjs");
  const result = spawnSync(process.execPath, [cmd, ...args], {
    windowsHide: true, encoding: "utf8", env: { ...process.env, NODE_OPTIONS: "", NODE_PATH: "",
      MIDWAY_V07_RULES: candidate && checkout === release ? "1" : "0" }
  });
  assert.ifError(result.error);
  assert.equal(result.status, failure ? 1 : 0, script + ": " + result.stderr);
  if (!failure) return JSON.parse(result.stdout);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, failure);
}

function checkTools() {
  // The test runner can contain later tests. Use only the exact clean
  // worktree for the release exporter, builder, installer and verifier.
  execFileSync("git", ["diff", "--exit-code", "--quiet", current.core, "--", "server", "engine",
    "scripts/midway-release.cjs", "scripts/midway-install.cjs", "scripts/validate-midway-v07-profiles.cjs",
    "scripts/midway-runtime-files.json", ...(candidate ? ["scripts/pilot-release.cjs"] : [])],
  { cwd: core, windowsHide: true });
  for (const [repo, pin] of [[release, current.core], [prior, previous.core], [historical, original.core]]) {
    const git = (...args) => execFileSync("git", args, { cwd: repo, windowsHide: true, encoding: "utf8" }).trim();
    assert.equal(git("rev-parse", "HEAD"), pin);
    assert.equal(git("status", "--porcelain"), "");
  }
}

function build(name, pin) {
  const source = dir(name, "source"), runtime = dir(name, "runtime");
  const tool = tools(name);
  fs.mkdirSync(path.join(lab, name), { mode: 0o700 });
  const result = run(tool, ["pilot-release", "export", "--out", source, "--core", core, "--core-sha", pin.core,
    "--library", sibling("Library"), "--library-sha", pin.library,
    "--website", sibling("Website"), "--website-sha", pin.website]);
  assert.equal(result.manifestSha256, pin.source);
  assert.deepEqual(run(tool, verify("pilot-release", source, pin.source)), result);
  const pkg = run(tool, ["midway-release", "build", "--source", source, "--sha256", pin.source, "--out", runtime]);
  assert.equal(pkg.manifestSha256, pin.runtime);
  assert.deepEqual(run(tool, verify("midway-release", runtime, pin.runtime)), pkg);
  assert.equal(run(tool, install(runtime, pin.runtime, dir(name))).manifestSha256, pin.runtime);
  console.log(name, result, pkg);
}

function verifyCopies() {
  checkTools();
  for (const [name, pin] of Object.entries(packages)) {
    run(tools(name), verify("pilot-release", dir(name, "source"), pin.source));
    const args = verify("midway-release", dir(name), pin.runtime);
    const receipt = run(tools(name), args);
    if (candidate && pin === current) {
      assert.equal(receipt.scenarioV07.definition.sha256, "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2");
    }
    if (pin === original) run(historical, args);
    assert.deepEqual(inventory(dir(name)), inventory(dir(name, "runtime")));
  }
  for (const stage of ["source", "runtime", "installed"]) {
    assert.deepEqual(inventory(dir("A", stage)), inventory(dir("B", stage)));
  }
}

function rejectCrosses(scratch) {
  let count = 0;
  function refused(tool, input, hash) {
    const out = path.join(scratch, "rejected-" + ++count);
    run(tool, install(input, hash, out), /verification failed during source preflight/);
    assert.ok(!fs.existsSync(out));
  }
  for (const [a, b] of [["A", "Prior"], ["Prior", "A"]]) {
    const tool = tools(a), other = packages[b];
    run(tool, verify("pilot-release", dir(a, "source"), other.source), /checksum mismatch/);
    const out = path.join(scratch, "rejected-build-" + a);
    run(tool, ["midway-release", "build", "--source", dir(a, "source"), "--out", out,
      "--sha256", other.source], /checksum mismatch/);
    assert.ok(!fs.existsSync(out));
    run(tool, verify("midway-release", dir(a), other.runtime), /checksum mismatch/);
    refused(tool, dir(a), other.runtime);
    run(tool, verify("midway-release", dir(b), other.runtime), /Unexpected runtime path/);
    refused(tool, dir(b), other.runtime);
  }
  const mixed = path.join(scratch, "mixed");
  fs.cpSync(dir("A"), mixed, { recursive: true });
  const server = "Core/server/server.cjs";
  fs.copyFileSync(path.join(dir("Prior"), server), path.join(mixed, server));
  run(release, verify("midway-release", mixed, current.runtime), /Content changed: Core\/server\/server.cjs/);
  refused(release, mixed, current.runtime);
  run(release, install(dir("A"), current.runtime, dir("B")), /Destination is occupied/);
  assert.deepEqual(fs.readdirSync(scratch), ["mixed"]);
}

if (require.main === module) {
  checkTools();
  fs.mkdirSync(lab, { mode: 0o700 });
  for (const [name, pin] of Object.entries(packages)) build(name, pin);
  verifyCopies();
}

module.exports = { dir, verifyCopies, rejectCrosses };
