"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

// Stand-in for the L03 CLI in a disposable tools checkout only. It knows
// the fixture bytes and CLI contract, not the release selection policy.
function fixtureVerifier() {
  const fs = require("node:fs");
  const path = require("node:path");
  const assert = require("node:assert/strict");
  const hash = bytes => require("node:crypto").createHash("sha256").update(bytes).digest("hex");
  const [command, flag, root, option, digest] = process.argv.slice(2);
  assert.deepEqual([command, flag, option], ["verify", "--dir", "--sha256"]);
  assert.equal(process.cwd(), path.dirname(__dirname));
  const read = name => fs.readFileSync(path.join(root, name));
  const manifest = read("manifest.json");
  assert.equal(hash(manifest), digest);
  const { format, files } = JSON.parse(manifest);
  assert.equal(format, "eskivoski.midway.runtime.v1");
  for (const [file, expected] of Object.entries(files)) assert.equal(hash(read(file)), expected);
  const { LOG, FAULT, SOURCE, OUT } = process.env;
  fs.appendFileSync(LOG, root + "\n");
  if (root !== SOURCE && root !== OUT) {
    if (FAULT === "stage") fs.appendFileSync(path.join(root, "Website/index.html"), "changed");
    if (FAULT === "missing") fs.unlinkSync(path.join(root, "Website/index.html"));
    if (FAULT === "occupied") {
      fs.mkdirSync(OUT);
      fs.writeFileSync(path.join(OUT, "foreign"), "hold");
    }
  }
  if (root === OUT && FAULT === "final") process.exitCode = 1;
  if (root === SOURCE && FAULT === "recheck" && fs.readFileSync(LOG, "utf8").trim().split("\n").length > 1) {
    process.exitCode = 1;
  }
  if (root === OUT && FAULT === "late") fs.writeFileSync(path.join(OUT, "foreign"), "hold");
  console.log(FAULT === "invalid" ? "ok" : JSON.stringify({ manifestSha256: FAULT === "wrong" ? "bad" : digest }));
}

// Make the failure synchronous with a real write, without timing races
// or hooks in the production installer.
function interruptCopy() {
  const fs = require("node:fs");
  const path = require("node:path");
  const write = fs.writeFileSync;
  fs.writeFileSync = function (file, ...args) {
    write(file, ...args);
    if (typeof file !== "number" || args[0].toString() !== "Midway\r\n") return;
    if (process.env.FAULT === "disk") throw new Error("Injected write failure");
    const original = path.join(process.env.SOURCE, "Website/index.html");
    if (process.env.FAULT === "replace") {
      fs.renameSync(original, path.join(process.env.SOURCE, "../old"));
      write(original, args[0]);
    } else {
      write(original, "changed", { flag: "a" });
    }
  };
}

function fixture(t) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), "l06 case-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 }));
  const source = path.join(root, "package");
  const out = path.join(root, "target");
  const tools = path.join(root, "trusted/scripts");
  const installer = path.join(tools, "midway-install.cjs");
  const verifier = path.join(tools, "midway-release.cjs");
  const hook = path.join(root, "interrupt.cjs");
  const log = path.join(root, "verified");
  fs.mkdirSync(tools, { recursive: true });
  fs.copyFileSync(path.join(__dirname, "../scripts/midway-install.cjs"), installer);
  fs.writeFileSync(verifier, "(" + fixtureVerifier + ")()");
  fs.writeFileSync(hook, "(" + interruptCopy + ")()");
  const files = {
    "Core/server/midway-service.cjs": Buffer.from("throw Error('Never run package code');\r\n"),
    "Website/index.html": Buffer.from("Midway\r\n"),
    "Library/scenarios/midway-1942/map.json": Buffer.from("{}\n"),
    "Website/assets/sample.png": Buffer.from([0, 255, 13, 10, 128])
  };
  const manifest = {
    format: "eskivoski.midway.runtime.v1", sourceManifestSha256: "1".repeat(64),
    repositories: Object.fromEntries(["Core", "Website", "Library"].map(name =>
      [name, { commit: "a".repeat(40), tree: "b".repeat(40) }])),
    scenario: {
      scenario: { id: "midway-1942", version: 1, ruleset: "aeronaval.midway", rulesVersion: 1 },
      definition: { schemaVersion: 1, sha256: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de" },
      saveVersion: 1, historyVersion: 1
    },
    files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, sha256(bytes)]))
  };
  files["manifest.json"] = Buffer.from(JSON.stringify(manifest) + "\n");
  const digest = sha256(files["manifest.json"]);
  const protectedFiles = ["previous/Website/index.html", "private/config", "private/room.bin",
    "private/profiles-and-invitations.sqlite", ".midway-install-existing/keep"];
  for (const [name, bytes] of [...Object.entries(files).map(([key, value]) => [path.join(source, key), value]),
    ...protectedFiles.map(key => [path.join(root, key), key])]) {
    fs.mkdirSync(path.dirname(name), { recursive: true });
    fs.writeFileSync(name, bytes);
  }

  function run({ from = source, target = out, hash = digest, fault = "", extra = [], rules, error } = {}) {
    const preload = ["disk", "replace", "modify"].includes(fault) ? ["--require", hook] : [];
    const result = spawnSync(process.execPath, [...preload, installer, "--source", from, "--out", target,
      "--sha256", hash, ...extra], {
      cwd: source, encoding: "utf8", windowsHide: true,
      env: { ...process.env, SOURCE: source, OUT: target, LOG: log, FAULT: fault, MIDWAY_V07_RULES: rules }
    });
    assert.ifError(result.error);
    assert.equal(result.status, error ? 1 : 0, result.stderr);
    if (error) {
      assert.match(result.stderr, error);
      assert.equal(result.stdout, "");
    } else {
      assert.deepEqual(JSON.parse(result.stdout), { manifestSha256: digest });
    }
    for (const name of protectedFiles) assert.equal(fs.readFileSync(path.join(root, name), "utf8"), name);
    assert.deepEqual(fs.readdirSync(root).filter(name => name.startsWith(".midway-install-")), [".midway-install-existing"]);
  }
  return { run, root, out, source, files, tools, verifier, log };
}

test("two installations preserve bytes, verify four times each and share no files", t => {
  const { run, root, out, source, files, log } = fixture(t);
  const second = path.join(root, "empty");
  fs.mkdirSync(second);
  run();
  run({ target: second });
  const calls = fs.readFileSync(log, "utf8").trim().split("\n");
  assert.equal(calls.length, 8);
  for (const [i, dest] of [out, second].entries()) {
    const [first, staged, again, last] = calls.slice(4 * i, 4 * i + 4);
    assert.deepEqual([first, again, last], [source, source, dest]);
    assert.equal(path.dirname(path.dirname(staged)), root);
    assert.equal(fs.existsSync(staged), false);
    assert.deepEqual(fs.readdirSync(dest).sort(), ["Core", "Library", "Website", "manifest.json"]);
    for (const [name, expected] of Object.entries(files)) {
      const file = path.join(dest, name);
      assert.deepEqual(fs.readFileSync(file), expected);
      assert.equal(fs.statSync(file).nlink, 1);
    }
  }
  fs.appendFileSync(path.join(second, "manifest.json"), "change");
  for (const dir of [out, source]) assert.deepEqual(fs.readFileSync(path.join(dir, "manifest.json")), files["manifest.json"]);
  run({ error: /occupied/ });
});

test("rejects untrusted receipts, invalid arguments and damaged bytes before staging", t => {
  const { run, source, out } = fixture(t);
  run({ rules: "true", error: /Invalid MIDWAY_V07_RULES/ });
  run({ rules: "1", error: /Missing verified Midway 6\/5 definition during source preflight/ });
  run({ hash: "bad", error: /SHA-256/ });
  run({ hash: "0".repeat(64), error: /source preflight/ });
  run({ fault: "invalid", error: /source preflight/ });
  run({ fault: "wrong", error: /source preflight/ });
  run({ extra: ["--out", out], error: /exactly once/ });
  run({ extra: ["--verifier", "other"], error: /Unknown option/ });
  run({ target: "relative", error: /absolute/ });
  fs.appendFileSync(path.join(source, "Website/index.html"), "corrupt");
  run({ error: /source preflight/ });
  assert.equal(fs.existsSync(out), false);
});

test("never falls back to tools from the package or working directory", t => {
  const { run, source, root, verifier, out } = fixture(t);
  fs.unlinkSync(verifier);
  const trap = path.join(root, "executed");
  for (const relative of ["Core/scripts/midway-release.cjs", "midway-release.cjs"]) {
    const file = path.join(source, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, "require('node:fs').writeFileSync(" + JSON.stringify(trap) + ", 'ran')");
  }
  run({ error: /trusted Midway verifier/ });
  assert.equal(fs.existsSync(trap), false);
  assert.equal(fs.existsSync(out), false);
});

test("rejects overlap in either direction and protects tools and existing installations", t => {
  const { run, source, root, tools, out } = fixture(t);
  for (const target of [source, path.join(source, "new"), root, path.join(tools, "new")]) {
    run({ target, error: /disjoint/ });
  }
  for (const target of ["previous", "private"]) run({ target: path.join(root, target), error: /occupied/ });
  run({ target: path.join(root, "private/config"), error: /independent directory/ });
  run({ target: path.join(root, "missing/new"), error: /independent directory/ });
  assert.equal(fs.existsSync(out), false);
});

test("rejects linked ancestors, roots, inner directories and hard links", t => {
  const { run, source, root, verifier, out } = fixture(t);
  const type = process.platform === "win32" ? "junction" : "dir";
  const alias = path.join(root, "alias");
  fs.symlinkSync(source, alias, type);
  run({ from: alias, error: /independent directory/ });
  run({ target: alias, error: /independent directory/ });
  run({ target: path.join(alias, "child"), error: /independent directory/ });
  fs.symlinkSync(path.join(root, "private"), path.join(source, "extra"), type);
  run({ error: /Linked/ });
  fs.unlinkSync(path.join(source, "extra"));
  fs.linkSync(verifier, path.join(root, "linked-tool"));
  run({ error: /trusted Midway verifier/ });
  fs.linkSync(path.join(source, "manifest.json"), path.join(root, "linked-manifest"));
  run({ error: /Linked/ });
  assert.equal(fs.existsSync(out), false);
});

for (const [fault, error] of [
  ["disk", /Injected write failure/], ["modify", /changed during/], ["replace", /changed during/],
  ["stage", /changed during/], ["missing", /changed during/],
  ["recheck", /verification failed during source recheck/], ["final", /verification failed during destination/]
]) {
  test("cleans up after " + fault + " and restores an existing empty directory", t => {
    const { run, out } = fixture(t);
    fs.mkdirSync(out);
    const original = fs.statSync(out, { bigint: true }).ino;
    run({ fault, error });
    assert.deepEqual(fs.readdirSync(out), []);
    assert.equal(fs.statSync(out, { bigint: true }).ino, original);
  });
}

test("removes a failed new install but preserves a late occupant", t => {
  const { run, out } = fixture(t);
  run({ fault: "final", error: /verification failed during destination/ });
  assert.equal(fs.existsSync(out), false);
  run({ fault: "late", error: /Cleanup blocked/ });
  assert.deepEqual(fs.readdirSync(out), ["foreign"]);
  assert.equal(fs.readFileSync(path.join(out, "foreign"), "utf8"), "hold");
  fs.unlinkSync(path.join(out, "foreign"));
  fs.rmdirSync(out);
  run({ fault: "occupied", error: /occupied/ });
  assert.deepEqual(fs.readdirSync(out), ["foreign"]);
  assert.equal(fs.readFileSync(path.join(out, "foreign"), "utf8"), "hold");
});
