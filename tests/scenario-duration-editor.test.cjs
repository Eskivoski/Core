"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const script = path.join(core, "scripts/scenario-duration-editor.cjs");
const source = path.resolve(process.env.E09_LIBRARY_DIR || process.env.M04_LIBRARY_DIR || library);
const air = "battle-of-britain-1940";
const digests = {
  [midway]: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  [air]: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75"
};
const read = file => fs.readFileSync(file, "utf8");

function invoke(args, expected = 0, permissions = []) {
  const result = spawnSync(process.execPath, [...permissions, script, ...args], { encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.output.join("\n"));
  return result;
}

function copy(t) {
  const root = temporary(t);
  const dir = path.join(root, "Private Library");
  for (const name of ["scenarios", "units"]) {
    fs.cpSync(path.join(source, name), path.join(dir, name), { recursive: true });
  }
  return { root, dir };
}

function edit(dir, id, name, data) {
  const file = path.join(dir, "scenarios", id, name + ".json");
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(read(file)), ...data }));
}

test("E09 reads only its source and writes a standalone editor with the reviewed Core digest", t => {
  const out = temporary(t);
  const permissions = ["--permission", "--allow-fs-read=" + core, "--allow-fs-read=" + source,
    "--allow-fs-read=" + out, "--allow-fs-write=" + out];
  for (const id of [midway, air]) {
    const file = path.join(out, id + ".html");
    invoke([source, id, file], 0, permissions);
    const html = read(file);
    assert.ok(html.includes(digests[id]));
    for (const dir of [source, core, out]) {
      assert.ok(!html.includes(dir) && !html.includes(dir.replaceAll("\\", "/")));
    }
    assert.doesNotMatch(html, /(?:file|https?):\/\/|<script[^>]+src=/i);
  }
});

test("E09 rejects unknown identities, unsupported rules, unsafe source values and invalid compositions", t => {
  const { dir, root } = copy(t);
  const out = path.join(root, "invalid.html");
  assert.match(invoke(["--help"]).stdout, /LIBRARY_DIR SCENARIO_ID OUTPUT.html/);
  invoke([dir, air], 2);
  invoke([dir, air, out, "--historical-pilot"], 2);
  for (const id of ["t05a-circuit", "design-midway", "../midway-1942"]) {
    assert.match(invoke([dir, id, out], 1).stderr, /Choose midway-1942/);
  }
  edit(dir, air, "scenario", { ruleset: "aeronaval.midway" });
  assert.match(invoke([dir, air, out], 1).stderr, /Unsupported ruleset/);
  edit(dir, midway, "objectives", { fullMinutes: 2 ** 53 });
  assert.match(invoke([dir, midway, out], 1).stderr, /safe integers/);
  edit(dir, midway, "objectives", { fullMinutes: 420 });
  edit(dir, midway, "deployment/units", { groups: [] });
  invoke([dir, midway, out], 1);
  assert.ok(!fs.existsSync(out));
});

test("E09 preserves existing files and refuses both direct and aliased Library destinations", t => {
  const { root, dir } = copy(t);
  const alias = path.join(root, "alias");
  fs.symlinkSync(dir, alias, process.platform === "win32" ? "junction" : "dir");
  for (const [input, target] of [[dir, dir], [dir, alias], [alias, dir]]) {
    const file = path.join(target, "editor.html");
    assert.match(invoke([input, air, file], 1).stderr, /outside Library/);
    assert.ok(!fs.existsSync(file));
  }
  const file = path.join(root, "taken.html");
  fs.writeFileSync(file, "previous editor");
  assert.match(invoke([dir, midway, file], 1).stderr, /already exists/);
  assert.equal(read(file), "previous editor");
  assert.match(invoke([dir, air, file + ".json"], 1).stderr, /new \.html/);
});

function evidence(name, bytes) {
  if (!process.env.E09_OUTPUT) return;
  const out = fs.realpathSync.native(process.env.E09_OUTPUT);
  const relative = path.relative(fs.realpathSync.native(source), out);
  assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
    "Keep E09_OUTPUT outside Library");
  fs.writeFileSync(path.join(out, name), bytes, { flag: "wx", mode: 0o600 });
}

async function inspect(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.E09_AXE) {
    await page.evaluate(require("axe-core").source);
    const issues = await page.evaluate(async () => (await axe.run()).violations.map(v => v.id));
    assert.deepEqual(issues, [], name);
  }
  if (process.env.E09_OUTPUT) evidence(name + ".png", await page.screenshot({ fullPage: true }));
}

async function openEditor(t, browser, dir, id, width) {
  const file = path.join(temporary(t), id + ".html");
  invoke([dir, id, file]);
  if (dir === source && width === 1440) evidence(path.basename(file), fs.readFileSync(file));
  const page = await browser.newPage({ offline: true, acceptDownloads: true, hasTouch: width < 500,
    isMobile: width < 500, viewport: { width, height: 900 } });
  page.setDefaultTimeout(5000);
  const errors = [], requests = [], downloads = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  page.on("request", request => requests.push(request.url()));
  page.on("download", item => downloads.push(item));
  const url = pathToFileURL(file).href;
  await page.goto(url);
  const submit = page.getByRole("button", { name: "Download proposal" });
  const reset = page.getByRole("button", { name: "Reset" });
  const status = page.getByRole("status");
  assert.ok(await submit.isDisabled());
  await page.locator("form").evaluate(form => form.requestSubmit());

  async function checkError(input, value) {
    await input.fill(value);
    assert.equal(await input.getAttribute("aria-invalid"), "true");
    const error = await input.getAttribute("id") + "-error";
    assert.ok((await input.getAttribute("aria-describedby")).split(" ").includes(error));
    assert.ok(await page.locator("#" + error).isVisible());
    assert.ok(await submit.isDisabled());
    await input.press("Enter");
  }

  async function save(objectives, sha256 = digests[id]) {
    assert.ok(await submit.isEnabled());
    if (width === 1440) {
      await page.keyboard.press("Tab");
      await page.keyboard.press("Tab");
      assert.ok(await submit.evaluate(button => button === document.activeElement));
    }
    const [download] = await Promise.all([page.waitForEvent("download"),
      width === 1440 ? page.keyboard.press("Enter") : submit.tap()]);
    assert.equal(download.suggestedFilename(), id + "-duration.json");
    const bytes = fs.readFileSync(await download.path());
    const expected = { schemaVersion: 1, scenarioId: id, baseDefinitionSha256: sha256, objectives };
    assert.deepEqual(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), expected);
    if (dir === source && width === 1440) evidence(download.suggestedFilename(), bytes);
    await reset.click();
    assert.ok(await submit.isDisabled());
    assert.match(await status.textContent(), /Change at least one/);
    assert.equal(downloads.length, 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [url]);
    await page.close();
  }
  return { page, submit, reset, status, checkError, save };
}

test("E09 edits, resets and downloads both exact proposals offline by keyboard and touch",
  { skip: !process.env.CHROME_BIN, timeout: 90000 }, async t => {
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    for (const width of [1440, 390, 320]) {
      for (const id of [midway, air]) {
        const { page, reset, submit, status, checkError, save } = await openEditor(t, browser, source, id, width);
        const first = page.getByRole("textbox", { name: id === midway ? "Full game" : "Rounds" });
        const original = id === midway ? "420" : "4";
        assert.equal(await first.inputValue(), original);
        await page.keyboard.press("Tab");
        assert.ok(await reset.evaluate(button => button === document.activeElement));
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
        assert.equal(await first.inputValue(), String(Number(original) - 1));
        await reset.press("Enter");
        assert.equal(await first.inputValue(), original);
        assert.ok(await submit.isDisabled());
        assert.match(await status.textContent(), /unchanged/);
        assert.ok(await first.evaluate(input => input === document.activeElement));
        await first.fill("0" + original);
        assert.ok(await submit.isDisabled());
        for (const value of ["", "0", "-1", "1.5", "1e2", " 3", "9007199254740992"]) await checkError(first, value);
        if (id === midway) {
          const demo = page.getByRole("textbox", { name: "Demo" });
          await first.fill("9007199254740991");
          assert.ok(await submit.isEnabled());
          await first.fill("360");
          assert.ok(await submit.isEnabled());
          await checkError(demo, "361");
          await inspect(page, id + "-error-" + width);
          await reset.click();
          assert.equal(await demo.inputValue(), "360");
          assert.equal(await demo.getAttribute("aria-invalid"), "false");
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.type("400");
          await page.keyboard.press("Tab");
          await page.keyboard.press("Tab");
          await page.keyboard.press("Tab");
          assert.ok(await demo.evaluate(input => input === document.activeElement));
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.type("300");
          assert.match(await status.textContent(), /2 changes.*420 → 400.*360 → 300/s);
          await inspect(page, id + "-" + width);
          await save({ fullMinutes: 400, demoMinutes: 300 });
        } else {
          assert.equal(await page.locator("#points").textContent(), "1");
          assert.equal(await page.getByRole("textbox").count(), 1);
          await first.fill("100");
          assert.ok(await submit.isEnabled());
          await checkError(first, "101");
          await inspect(page, id + "-error-" + width);
          if (width < 500) {
            await reset.tap();
            await page.getByRole("button", { name: "Decrease rounds" }).tap();
          } else {
            await page.keyboard.press("ControlOrMeta+a");
            await page.keyboard.type("3");
          }
          assert.match(await status.textContent(), /4 → 3.*Maximum score3/s);
          await inspect(page, id + "-" + width);
          await save({ rounds: 3 });
        }
      }
    }
  });

test("E09 follows edited definitions, excludes untrusted text and prevents unsafe score products",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { dir } = copy(t);
    const pointsPerRound = 4000000000000000;
    edit(dir, air, "objectives", { rounds: 1, note: "</script><img src=private-note>" });
    edit(dir, air, "deployment/balance", { pointsPerRound });
    const { sha256 } = createCatalog({ library: dir, singleId: air },
      { enableHistoricalPilot: true }).main.current.format.metadata.definition;
    assert.notEqual(sha256, digests[air]);
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const { page, checkError, save } = await openEditor(t, browser, dir, air, 320);
    assert.ok(!(await page.content()).includes("private-note"));
    assert.equal(await page.locator("#points").textContent(), String(pointsPerRound));
    const input = page.getByRole("textbox", { name: "Rounds" });
    assert.equal(await input.inputValue(), "1");
    await checkError(input, "3");
    assert.match(await page.locator(".error").textContent(), /at most 2 rounds/);
    await input.fill("2");
    await inspect(page, "scoring-limit");
    await save({ rounds: 2 }, sha256);

    edit(dir, midway, "objectives", { fullMinutes: 480, demoMinutes: 200 });
    const revision = createCatalog({ library: dir }).main.current.format.metadata.definition.sha256;
    assert.notEqual(revision, digests[midway]);
    const naval = await openEditor(t, browser, dir, midway, 320);
    const full = naval.page.getByRole("textbox", { name: "Full game" });
    assert.equal(await full.inputValue(), "480");
    await full.fill("200");
    assert.match(await naval.status.textContent(), /1 change to review.*200 \(unchanged\)/s);
    await naval.save({ fullMinutes: 200, demoMinutes: 200 }, revision);
  });
