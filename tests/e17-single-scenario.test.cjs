"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { hash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { inventory } = require("../scripts/design-copy-files.cjs");
const { library: defaultLibrary, midway, temporary } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const library = path.resolve(process.env.M04_LIBRARY_DIR || defaultLibrary);
const single = ["--single-scenario", midway];
const writer = "create-design-copy";
const prepare = "prepare-playtest";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = file => hash("sha256", fs.readFileSync(file));
const baseDefinitionSha256 = "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de";
const objectives = { fullMinutes: 400, demoMinutes: 300 };
const group = { id: "yorktown-wildcat-1", count: 11, demoCount: 10 };
const proposal = { schemaVersion: 2, scenarioId: midway, baseDefinitionSha256, objectives, groups: [group] };

function invoke(script, args, status = 0) {
  const result = spawnSync(process.execPath, [path.join(core, "scripts", script + ".cjs"), ...args],
    { encoding: "utf8", windowsHide: true, timeout: 30000, input: "" });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr + result.stdout);
  if (status) assert.equal(result.stdout, "");
  else assert.equal(result.stderr, "");
  return status ? result.stderr : result.stdout;
}

function fixture(t) {
  const root = temporary(t);
  const source = path.join(root, "Source Library");
  for (const dir of ["units", "scenarios/" + midway]) {
    fs.cpSync(path.join(library, dir), path.join(source, dir), { recursive: true });
  }
  const file = path.join(root, "proposal.json");
  fs.writeFileSync(file, JSON.stringify(proposal));
  const target = path.join(root, "New output");
  return { source, file, target, args: [source, file, target] };
}

test("E17 requires an explicit matching scope and never retries a failed default copy", t => {
  const { args, target, source } = fixture(t);
  const before = inventory(source);
  for (const script of [writer, prepare]) {
    assert.match(invoke(script, ["--help"]), /--single-scenario SCENARIO_ID/);
    assert.match(invoke(script, args, 1), /Missing design file: scenarios\/.+\/scenario\.json/);
    assert.match(invoke(script, [...args, "--single-scenario", "other"], 1), /scenarioId does not match/);
    for (const flags of [["--single-scenario"], ["--single-scenario", ""], [...single, "--play", source],
      ["--play", source, ...single], [...single, ...single]]) {
      invoke(script, [...args, ...flags], 2);
    }
    assert.ok(!fs.existsSync(target));
  }
  assert.deepEqual(inventory(source), before);
});

test("E17 skips unrelated trees before inventory but retains file checks on its dependencies", t => {
  const { source, file, target, args } = fixture(t);
  const other = path.join(source, "scenarios/unrelated");
  fs.mkdirSync(other);
  const sentinel = path.join(other, "scenario.json");
  fs.writeFileSync(sentinel, "unrelated");
  fs.linkSync(sentinel, path.join(other, "alias"));
  assert.match(invoke(writer, args, 1), /independent regular file/);
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, scenarioId: midway, baseDefinitionSha256, objectives }));
  invoke(prepare, [...args, ...single]);
  assert.deepEqual(fs.readdirSync(path.join(target, "Library/scenarios")), [midway]);
  const receipt = read(path.join(target, "receipt.json"));
  assert.equal(receipt.proposal.schemaVersion, 1);
  assert.equal(receipt.changed.after.definition.sha256, "52e5d6f36aa9ab0804afe853a6f6d95e7bbc47ac1d0cdc3f66459dc23f622234");
  fs.linkSync(sentinel, path.join(source, "scenarios", midway, "alias"));
  assert.match(invoke(writer, [source, file, target + "-linked", ...single], 1), /independent regular file/);
});

test("E17 rejects stale, misidentified and invalid inputs without replacing files", t => {
  const { args, file, source, target } = fixture(t);
  const original = inventory(source);
  for (const [changes, reason] of [
    [{ baseDefinitionSha256: "0".repeat(64) }, /Stale/],
    [{ scenarioId: "unregistered" }, /Unsupported scenarioId/],
    [{ groups: [{ ...group, id: "unknown" }] }, /Unknown Midway group/],
    [{ groups: [{ ...group, demoCount: 0 }] }, /positive safe integer/],
    [{ objectives: { fullMinutes: 5, demoMinutes: 6 } }, /must not exceed/],
    [{ groups: [group, group] }, /Duplicate groups ID/]
  ]) {
    const bytes = JSON.stringify({ ...proposal, ...changes });
    fs.writeFileSync(file, bytes);
    assert.match(invoke(prepare, [...args, ...single], 1), reason);
    assert.equal(fs.readFileSync(file, "utf8"), bytes);
    assert.ok(!fs.existsSync(target));
  }
  fs.writeFileSync(file, JSON.stringify(proposal));
  fs.mkdirSync(target);
  const sentinel = path.join(target, "receipt.json");
  fs.writeFileSync(sentinel, "keep");
  for (const script of [writer, prepare]) {
    assert.match(invoke(script, [...args, ...single], 1), /already exists/i);
    assert.match(invoke(script, [source, file, path.join(source, "nested"), ...single], 1), /non-overlapping/);
  }
  assert.equal(fs.readFileSync(sentinel, "utf8"), "keep");
  assert.deepEqual(inventory(source), original);
});

test("E17 checks the manifest identity, rules adapter and referenced data before writing", t => {
  const { source, target, args } = fixture(t);
  const manifest = path.join(source, "scenarios", midway, "scenario.json");
  const original = read(manifest);
  for (const [change, reason] of [
    [{ id: "wrong" }, /Expected scenario/],
    [{ rulesVersion: 99 }, /Unsupported ruleset or version/],
    [{ map: { ...original.map, file: "../other/map.json" } }, /Invalid map reference/]
  ]) {
    fs.writeFileSync(manifest, JSON.stringify({ ...original, ...change }));
    const before = inventory(source);
    assert.match(invoke(writer, [...args, ...single], 1), reason);
    assert.ok(!fs.existsSync(target));
    assert.deepEqual(inventory(source), before);
  }
});

function checkTrial(source, file, target) {
  const draft = path.join(target, "Library");
  assert.deepEqual(fs.readdirSync(path.join(draft, "scenarios")), [midway]);
  const receipt = read(path.join(target, "receipt.json"));
  const report = read(path.join(target, "comparison.json"));
  const current = createCatalog({ library: draft }).main.current;
  const revised = current.format.metadata.definition.sha256;
  assert.equal(revised, "9f41a5de010cccee154fcaa8680079f44c2769df4510c82a3409f41a45c7c0e1");
  const metadata = sha256 => ({ scenarioId: midway, version: 1, ruleset: "aeronaval.midway", rulesVersion: 1,
    definition: { schemaVersion: 1, sha256 } });
  assert.deepEqual(receipt, {
    schemaVersion: 2, scope: "single-scenario", proposal: { schemaVersion: 2, sha256: sha(file) },
    changed: { before: metadata(baseDefinitionSha256), after: metadata(revised) },
    artifacts: { "comparison.json": sha(path.join(target, "comparison.json")),
      "preview.html": sha(path.join(target, "preview.html")) }
  });
  assert.ok(fs.readFileSync(path.join(target, "preview.html"), "utf8").includes(revised));
  assert.equal(report.result, "changed");
  assert.deepEqual(report.identityChanges, []);
  assert.deepEqual(report.before, receipt.changed.before);
  assert.deepEqual(report.after, receipt.changed.after);
  assert.deepEqual(report, JSON.parse(invoke("compare-scenarios", [source, midway, draft, midway, "--json"])));
  const definitions = report.changes.filter(change => change.path.startsWith("/definition/"));
  assert.deepEqual(definitions.map(change => [change.path, change.before, change.after]), [
    ["/definition/deployment/groups/" + group.id + "/count", 13, 11],
    ["/definition/deployment/groups/" + group.id + "/demoCount", 13, 10],
    ["/definition/objectives/demoMinutes", 360, 300],
    ["/definition/objectives/fullMinutes", 420, 400]
  ]);
  for (const demo of [false, true]) {
    const { flights } = current.engine.create({ demo });
    assert.equal(flights[group.id].count, demo ? group.demoCount : group.count);
    assert.equal(flights["yorktown-wildcat-2"].count, 12);
  }
  return { draft, revised };
}

test("E17 independently reloads the same E15 and E16 draft and refuses to reuse its proposal", t => {
  const { source, file, target, args } = fixture(t);
  const before = inventory(source);
  const direct = target + " direct";
  const log = invoke(writer, [source, file, direct, ...single]);
  assert.doesNotMatch(log, /unchanged/);
  invoke(prepare, [...args, ...single]);
  const { draft, revised } = checkTrial(source, file, target);
  assert.ok(log.includes(baseDefinitionSha256) && log.includes(revised));
  assert.deepEqual(inventory(draft), inventory(direct));
  const retry = target + " again";
  assert.match(invoke(prepare, [draft, file, retry, ...single], 1), /Stale/);
  assert.ok(!fs.existsSync(retry));
  assert.deepEqual(inventory(source), before);
  assert.deepEqual(inventory(draft), inventory(direct));
});

function evidence(t) {
  if (!process.env.E17_OUTPUT) return temporary(t);
  const requested = path.resolve(process.env.E17_OUTPUT);
  const dir = path.join(fs.realpathSync.native(path.dirname(requested)), path.basename(requested));
  for (const root of [core, library]) {
    const relative = path.relative(fs.realpathSync.native(root), dir);
    assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
      "Choose an E17_OUTPUT outside Core and Library");
  }
  fs.mkdirSync(dir, { mode: 0o700 });
  return dir;
}

test("E17 prepares a real offline editor download and reopens the verified Library in Chrome",
  { skip: !process.env.CHROME_BIN && "Set CHROME_BIN and install Playwright to run the download check" }, async t => {
    const { chromium } = require("playwright");
    const dir = evidence(t);
    const source = () => inventory(library, true, midway);
    const before = source();
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ offline: true, acceptDownloads: true, viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const download = page.getByRole("button", { name: "Download proposal" });
    const first = page.locator('[data-group-id="yorktown-wildcat-1"]');
    const full = first.getByLabel(/Full quantity/);
    const demo = first.getByLabel(/Demo quantity/);
    const minutes = page.getByLabel("Full game (minutes)");
    const demoMinutes = page.getByLabel("Demo (minutes)");

    async function open(root, name, digest, values) {
      const file = path.join(dir, name + ".html");
      invoke("scenario-editor", [root, midway, file]);
      await page.goto(pathToFileURL(file).href);
      assert.equal(await page.locator("#editor-digest").innerText(), digest);
      assert.deepEqual(await Promise.all([full, demo, minutes, demoMinutes].map(field => field.inputValue())), values);
      for (const [mode, count, duration] of [["full", values[0], values[2]], ["demo", values[1], values[3]]]) {
        const panel = page.locator('[data-mode="' + mode + '"]');
        assert.ok((await panel.locator(":scope > summary").textContent()).includes(duration + " min"));
        const row = panel.locator('[data-feature="routes"] li').filter({ hasText: group.id });
        assert.ok((await row.locator("strong").textContent()).endsWith(" × " + count));
      }
      assert.ok(await download.isDisabled());
    }

    await open(library, "editor", baseDefinitionSha256, ["13", "13", "420", "360"]);
    await full.fill("11");
    await demo.fill("10");
    await demoMinutes.fill("300");
    await minutes.fill("400");
    const file = path.join(dir, midway + "-proposal.json");
    if (process.env.E17_OUTPUT) await page.locator("#editor-review").screenshot({ path: path.join(dir, "changes.png") });
    const [item] = await Promise.all([page.waitForEvent("download"), download.click()]);
    assert.equal(item.suggestedFilename(), path.basename(file));
    await item.saveAs(file);
    assert.deepEqual(read(file), proposal);
    const digest = sha(file);
    const target = path.join(dir, "trial");
    invoke(prepare, [library, file, target, ...single]);
    const { draft, revised } = checkTrial(library, file, target);
    await open(draft, "revised", revised, ["11", "10", "400", "300"]);
    assert.deepEqual(errors, []);
    assert.equal(sha(file), digest);
    assert.deepEqual(source(), before);
    t.diagnostic("Downloaded SHA-256 " + digest + " · Core SHA-256 " + revised);
  });
