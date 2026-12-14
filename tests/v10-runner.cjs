"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");

const runner = path.join(__dirname, "../scripts/v10-cross-repository.cjs");
const navigation = "Website Play and My Games use current rooms and permissions from published Core";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "v10-runner-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 }));
  const write = (file, value = "") => {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  };
  write("core/server/scenario-content.cjs", "exports.loadScenario = () => ({});");
  write("core/server/room-format.cjs", `exports.definitionFor = () => ({
    sha256: "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd"
  });`);
  write("website/scripts/stage-historical-pilot.cjs");
  write("library/source", "current");
  write("historical/source", "historical");
  write("IC004/server.cjs");
  write("modules/playwright/package.json", '{"version":"fixture"}');
  const scratch = path.join(root, "scratch");
  fs.mkdirSync(scratch);
  function run(overrides) {
    const options = { core: "core", website: "website", library: "library",
      "historical-library": "historical", "legacy-server": "IC004/server.cjs", "node-modules": "modules",
      chrome: process.execPath, scratch, "timeout-ms": "10000", ...overrides };
    const args = Object.entries(options).flatMap(([key, value]) => ["--" + key, value]);
    const { status, signal, error, stdout, stderr } = spawnSync(process.execPath, [runner, ...args], {
      cwd: root, encoding: "utf8", timeout: 20000, windowsHide: true
    });
    assert.ifError(error);
    assert.equal(signal, null);
    assert.equal(status, 1, stdout + stderr);
    assert.deepEqual(fs.readdirSync(scratch), []);
    const entries = (stdout + stderr).trim().split(/\r?\n/).map(line => JSON.parse(line));
    assert.equal(entries.at(-1).success, false);
    return entries;
  }
  return { write, run };
}

test("missing and indistinguishable inputs fail preflight", t => {
  const { run } = fixture(t);
  assert.match(run({ "legacy-server": "missing" })[0].problem, /--legacy-server/);
  assert.match(run({ "historical-library": "library" })[0].problem, /same files/);
});

test("missing entry points and empty suites cannot satisfy required cases", t => {
  const { write, run } = fixture(t);
  write("website/tests/play-core-browser.cjs", "require('node:test')('unrelated case', () => {});");
  const [, core, website, h06, t07] = run();
  assert.match(core.problem, /Missing test entry point: tests\/scenario-website\.cjs/);
  assert.deepEqual(website.missing, [navigation]);
  assert.equal(website.success, false);
  assert.match(h06.problem, /tests\/h06-browser\.cjs/);
  assert.match(t07.problem, /tests\/t07-browser\.cjs/);
});

test("skips, pending tests and failed assertions produce only safe diagnostics", t => {
  const { write, run } = fixture(t);
  write("website/tests/play-core-browser.cjs", `
    const { test } = require("node:test");
    test(${JSON.stringify(navigation)}, { skip: "private skip reason" }, () => {});
    test("private pending name", { todo: "private pending reason" }, () => {});
    test("private failed name", () => { throw new Error("private assertion payload"); });
    console.log("private browser diagnostic");
  `);
  const entries = run();
  const website = entries[2];
  assert.deepEqual(website.cases.map(item => item.status), ["skipped", "todo", "failed"]);
  assert.equal(website.cases[0].name, navigation);
  assert.equal(website.counts.skipped, 1);
  assert.equal(website.counts.todo, 1);
  assert.equal(website.counts.failed, 1);
  assert.doesNotMatch(JSON.stringify(entries), /private/);
});

test("a hung suite times out and leaves its scratch directory empty", t => {
  const { write, run } = fixture(t);
  write("website/tests/play-core-browser.cjs", "setInterval(() => {}, 100);");
  const [, , website, h06] = run({ "timeout-ms": "1500" });
  assert.equal(website.problem, "Suite timed out after 1500 ms");
  assert.match(h06.problem, /tests\/h06-browser\.cjs/);
});
