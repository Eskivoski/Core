"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { loadAir } = require("../scripts/preview-historical-air.cjs");
const { library, temporary } = require("./scenario-fixture.cjs");

const source = path.resolve(process.env.E13_LIBRARY_DIR || process.env.M04_LIBRARY_DIR || library);
const scenarioId = "battle-of-britain-1940";
const digest = "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75";
const original = [{ id: "raf-504", base: "hendon" }, { id: "lw-kg76", base: "calais" }];
const trial = { id: "raf-trial", from: "raf-504", base: "hendon", designation: "Trial B" };
const clean = { valid: true, changes: {}, errors: [], summary: [] };
const longBase = 'Test <img src="https://invalid.example/"> & "North" 雪 ' + "W".repeat(55);

function resolved(dir) {
  const { scenario, views, fingerprint, error } = loadAir(dir, scenarioId);
  assert.equal(error, undefined);
  const units = new Map(views.flatMap(view => view.units.map(unit => [unit.id, unit])));
  return {
    scenarioId, baseDefinitionSha256: fingerprint, family: "air",
    objectives: { rounds: scenario.objectives.rounds },
    balance: { pointsPerRound: scenario.balance.pointsPerRound },
    bases: views.flatMap(view => view.bases.map(({ id, side, label }) => ({ id, side, label }))),
    groups: scenario.deployment.aircraft.map(({ id }) => ({
      ...units.get(id), affiliation: scenario.counters.get(id).affiliation
    }))
  };
}

function copy(t) {
  const dir = temporary(t);
  for (const name of ["units", "scenarios"]) {
    fs.cpSync(path.join(source, name), path.join(dir, name), { recursive: true, dereference: true });
  }
  return dir;
}

function multipleBases(t) {
  const dir = copy(t);
  const file = path.join(dir, "scenarios", scenarioId, "map.json");
  const map = JSON.parse(fs.readFileSync(file));
  for (const { side, lat, lon } of [...map.bases]) {
    map.bases.push({ id: side + "-test", side, label: side === "raf" ? longBase : "Test South", lat: lat + .1, lon });
  }
  fs.writeFileSync(file, JSON.stringify(map));
  return resolved(dir);
}

// Only the test container owns the model, event log and CSP. No dependency on the editor shell.
function host(model) {
  const resource = ext => fs.readFileSync(path.join(__dirname, "../scripts/scenario-editor/air." + ext),
    "utf8").replace(/\r\n?/g, "\n");
  const css = `body { margin: 0; background: #f3f1e9; }
    main { width: min(94%, 62rem); margin: 1rem auto; }
    h1 { font: bold 2rem Georgia, serif; color: #143443; }
    ${resource("css")}`;
  const script = `${model.baseDefinitionSha256 === digest ? "window.EskivoskiEditorPanels = { other: true };" : ""}
    ${resource("js")}
    function freeze(value) {
      if (value && typeof value === "object") Object.values(Object.freeze(value)).forEach(freeze);
      return value;
    }
    const model = freeze(${JSON.stringify(model).replaceAll("<", "\\u003c")});
    window.log = [];
    window.panel = window.EskivoskiEditorPanels.air({
      root: document.querySelector("main > div"), model, onChange: state => log.push(freeze(state))
    });`;
  const hash = data => "'sha256-" + createHash("sha256").update(data).digest("base64") + "'";
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${hash(script)}; style-src ${hash(css)}; img-src data:; base-uri 'none'; form-action 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Air panel test</title><style>${css}</style></head>
    <body><main><h1>Battle of Britain, 1940</h1><div data-panel="air"></div></main>
    <script>${script}</script></body></html>`;
}

function save(name, bytes) {
  const out = fs.realpathSync(process.env.E13_OUTPUT);
  const relative = path.relative(fs.realpathSync(source), out);
  assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep));
  fs.writeFileSync(path.join(out, name), bytes, { flag: "wx", mode: 0o600 });
}

async function inspect(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.E13_AXE) {
    await page.evaluate(require("axe-core").source);
    const issues = await page.evaluate(async () => (await axe.run()).violations.map(v => v.id));
    assert.deepEqual(issues, [], name);
  }
  if (process.env.E13_OUTPUT) save(name + ".png", await page.screenshot({ fullPage: true }));
}

const chrome = { skip: !process.env.CHROME_BIN, timeout: 90000 };
const state = page => page.evaluate(() => log.at(-1));
const focused = control => control.evaluate(node => document.activeElement === node);
const button = (page, name) => page.getByRole("button", { name });

async function browserFor(t) {
  const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  return browser;
}

async function open(t, browser, model, width) {
  const page = await browser.newPage({ offline: true, hasTouch: width < 500, isMobile: width < 500,
    viewport: { width, height: 900 } });
  page.setDefaultTimeout(4000);
  const errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  page.on("request", request => requests.push(request.url()));
  const file = path.join(temporary(t), "panel.html");
  fs.writeFileSync(file, host(model));
  const url = pathToFileURL(file).href;
  await page.goto(url);
  assert.deepEqual(errors, []);
  assert.deepEqual(await page.evaluate(() => log), [clean]);
  if (model.baseDefinitionSha256 === digest) assert.ok(await page.evaluate(() => EskivoskiEditorPanels.other));
  assert.equal(await page.locator("button:not([type=button])").count(), 0);
  async function finish() {
    assert.deepEqual(await page.evaluate(() => {
      const previous = log.length;
      panel.reset();
      return log.slice(previous);
    }), [clean]);
    assert.equal(await page.locator("article").count(), model.groups.length);
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [url]);
    await page.close();
  }
  return { page, finish };
}

async function checkInvalid(page, input) {
  const result = await state(page);
  assert.equal(result.valid, false);
  assert.deepEqual(result.changes, {});
  assert.deepEqual(result.summary, []);
  assert.equal(await input.getAttribute("aria-invalid"), "true");
  const error = page.locator("#" + await input.getAttribute("aria-describedby"));
  assert.ok(await error.isVisible());
  const message = await error.textContent();
  assert.ok(message && result.errors.some(text => text.includes(message)));
}

async function checkTile(card, source, designation, label) {
  const tile = card.locator(".air-counter");
  const image = tile.locator("img");
  await image.evaluate(node => node.decode());
  assert.equal(await image.getAttribute("src"), source.silhouette);
  assert.equal(await tile.locator("strong").textContent(), designation);
  assert.equal(await tile.locator("span").textContent(), label);
  assert.ok(await tile.evaluate((node, source) => {
    const { width, height } = node.getBoundingClientRect();
    const image = node.querySelector("img").getBoundingClientRect();
    const rgb = hex => "rgb(" + hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(", ") + ")";
    return Math.abs(width - height) < 1 && image.height > 25 &&
      getComputedStyle(node).backgroundColor === rgb(source.face) && getComputedStyle(node).color === rgb(source.ink);
  }, source));
  const text = await card.innerText();
  for (const value of [source.affiliation, source.label, designation, label]) assert.ok(text.includes(value));
}

test("E13 renders both projections and edits the exact roster offline by keyboard and touch", chrome, async t => {
  const model = resolved(source);
  assert.equal(model.baseDefinitionSha256, digest);
  const browser = await browserFor(t);
  for (const width of [1440, 390, 320]) {
    const { page, finish } = await open(t, browser, model, width);
    const add = button(page, /Add trial group · raf-504/);
    const remove = button(page, /Remove · raf-504/);
    const restore = button(page, /Restore · raf-504/);
    const id = page.getByLabel(/^Group ID/);
    const title = page.getByLabel(/^Trial designation/);
    const activate = async control => {
      if (width < 500) return control.tap();
      assert.ok(await focused(control));
      await page.keyboard.press("Enter");
    };
    assert.equal(await page.locator("select, input").count(), 0);
    assert.ok(await remove.isDisabled() && await button(page, /Remove · lw-kg76/).isDisabled());
    for (const [index, unit] of model.groups.entries()) {
      const card = page.locator("article").nth(index);
      await checkTile(card, unit, unit.designation, model.bases.find(b => b.id === unit.base).label);
    }
    await inspect(page, "source-" + width);
    if (width === 1440) {
      await page.keyboard.press("Tab");
      await page.keyboard.press("Space");
      const details = page.locator("details").first();
      assert.match(await details.innerText(), /ww2-europe\.hurricane/);
      assert.match(await details.innerText(), /battle-of-britain-1940\.instance\.raf-504/);
      await page.keyboard.press("Tab");
    }
    await activate(add);
    assert.ok(await focused(id));
    await checkInvalid(page, id);
    if (width === 1440) {
      await page.keyboard.type(trial.id);
      await page.keyboard.press("Tab");
      assert.ok(await focused(title));
      await page.keyboard.type(trial.designation);
    } else {
      await id.fill(trial.id);
      await title.tap();
      await title.fill(trial.designation);
    }
    const result = await state(page);
    assert.deepEqual(result.changes, { aircraft: [...original, trial] });
    assert.ok(result.valid && !result.errors.length && result.summary.length === 1);
    const card = page.locator(".air-trial");
    await checkTile(card, model.groups[0], trial.designation, "Hendon");
    await inspect(page, "trial-" + width);
    if (width === 1440) {
      if (process.env.E13_OUTPUT) save("aircraft.json", JSON.stringify({ schemaVersion: 2, scenarioId,
        baseDefinitionSha256: digest, ...result.changes }, null, 2));
      for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+Tab");
    }
    await activate(remove);
    assert.ok(await focused(restore));
    assert.deepEqual((await state(page)).changes, { aircraft: [original[1], trial] });
    assert.ok(await button(page, /Remove · Trial/).isDisabled());
    await activate(restore);
    assert.ok(await focused(remove));
    assert.deepEqual(await state(page), result);
    await button(page, /Remove · Trial/).click();
    assert.deepEqual(await state(page), clean);
    assert.ok(await focused(button(page, /Restore · Trial/)));
    await button(page, /Restore · Trial/).click();
    assert.deepEqual(await state(page), result);
    await finish();
  }
});

test("E13 blocks invalid or reserved IDs and applies the Core designation limits", chrome, async t => {
  const { page, finish } = await open(t, await browserFor(t), resolved(source), 390);
  const add = button(page, /Add trial group · raf-504/);
  await add.tap();
  const id = page.getByLabel(/^Group ID/).first();
  const title = page.getByLabel(/^Trial designation/).first();
  await button(page, /Remove · Trial/).tap();
  assert.deepEqual(await state(page), clean);
  assert.equal(await page.locator("input:invalid").count(), 0);
  await button(page, /Restore · Trial/).tap();
  await checkInvalid(page, id);
  await title.fill("A");
  for (const bad of ["RAF", "a..b", "a.-b", "a-", " a", ".1", "x/y", "a_b", "lw-kg76", "raf-504", ""]) {
    await id.fill(bad);
    await checkInvalid(page, id);
  }
  await id.fill("raf.1-test");
  assert.ok((await state(page)).valid);
  for (const bad of [" X", "X ", "a\u200bb", "a\u0001b", "X".repeat(25), ""]) {
    await title.fill(bad);
    await checkInvalid(page, title);
  }
  const exact = "🛩".repeat(24);
  await title.fill(exact);
  assert.equal((await state(page)).changes.aircraft[2].designation, exact);
  await button(page, /Remove · raf-504/).tap();
  await id.fill("raf-504");
  await checkInvalid(page, id);
  await id.fill("raf.1-test");
  await add.tap(); // A removed source remains available as a template.
  const second = page.getByLabel(/^Group ID/).last();
  await second.fill("raf.1-test");
  await page.getByLabel(/^Trial designation/).last().fill("<svg onload=alert(1)>");
  assert.equal(await page.locator("svg").count(), 0);
  await checkInvalid(page, id);
  await checkInvalid(page, second);
  await inspect(page, "duplicate-390");
  await second.fill("2");
  assert.deepEqual((await state(page)).changes.aircraft, [original[1],
    { ...trial, id: "raf.1-test", designation: exact },
    { ...trial, id: "2", designation: "<svg onload=alert(1)>" }]);
  await finish();
});

test("E13 limits reassignment to projected bases and preserves source and trial order", chrome, async t => {
  const model = multipleBases(t);
  assert.notEqual(model.baseDefinitionSha256, digest);
  const { page, finish } = await open(t, await browserFor(t), model, 320);
  const raf = page.getByLabel(/^Assigned base · raf-504/);
  const lw = page.getByLabel(/^Assigned base · lw-kg76/);
  const options = select => select.locator("option").evaluateAll(nodes => nodes.map(node => node.value));
  assert.deepEqual(await options(raf), ["hendon", "raf-test"]);
  assert.deepEqual(await options(lw), ["calais", "lw-test"]);
  await raf.selectOption("raf-test");
  const moved = { ...original[0], base: "raf-test" };
  assert.deepEqual((await state(page)).changes, { aircraft: [moved, original[1]] });
  await checkTile(page.locator("article").first(), model.groups[0], "504 Sqn", longBase);
  await raf.selectOption("hendon");
  assert.deepEqual(await state(page), clean);
  await raf.selectOption("raf-test");
  await button(page, /Add trial group · lw-kg76/).tap();
  await page.getByLabel(/^Group ID/).fill("lw-b");
  await page.getByLabel(/^Trial designation/).fill("Trial South");
  const south = page.getByLabel(/^Assigned base · Trial 1/);
  assert.deepEqual(await options(south), ["calais", "lw-test"]);
  await south.selectOption("lw-test");
  await button(page, /Add trial group · raf-504/).tap();
  const north = page.getByLabel(/^Assigned base · Trial 2/);
  assert.equal(await north.inputValue(), "hendon");
  await page.getByLabel(/^Group ID · Trial 2/).fill(trial.id);
  await page.getByLabel(/^Trial designation · Trial 2/).fill(trial.designation);
  const expected = { aircraft: [moved, original[1],
    { id: "lw-b", from: "lw-kg76", base: "lw-test", designation: "Trial South" }, trial] };
  assert.deepEqual((await state(page)).changes, expected);
  await page.locator("summary").first().tap();
  assert.equal(await page.locator("details[open] dd").last().innerText(), longBase + " · raf-test");
  await inspect(page, "multiple-320");
  for (const forbidden of ["calais", "unknown"]) {
    await north.evaluate((select, id) => {
      select.add(new Option(id, id));
      select.value = id;
      select.dispatchEvent(new Event("change"));
    }, forbidden);
    await checkInvalid(page, north);
  }
  await north.selectOption("hendon");
  assert.deepEqual((await state(page)).changes, expected);
  await finish();
  assert.equal(resolved(source).baseDefinitionSha256, digest);
});

test("E13 removes one of two matching source counters without changing the other", chrome, async t => {
  const dir = copy(t);
  const file = path.join(dir, "scenarios", scenarioId, "deployment/units.json");
  const deployment = JSON.parse(fs.readFileSync(file));
  deployment.aircraft.push({ ...deployment.aircraft[0], id: "raf-extra" });
  fs.writeFileSync(file, JSON.stringify(deployment));
  const { page, finish } = await open(t, await browserFor(t), resolved(dir), 1440);
  const extra = { ...original[0], id: "raf-extra" };
  await button(page, /Remove · raf-504/).click();
  assert.deepEqual((await state(page)).changes, { aircraft: [original[1], extra] });
  assert.ok(await button(page, /Remove · raf-extra/).isDisabled());
  await button(page, /Restore · raf-504/).click();
  assert.deepEqual(await state(page), clean);
  await button(page, /Add trial group · raf-extra/).click();
  await page.getByLabel(/^Group ID/).fill(trial.id);
  await page.getByLabel(/^Trial designation/).fill(trial.designation);
  assert.deepEqual((await state(page)).changes, { aircraft: [...original, extra, { ...trial, from: extra.id }] });
  await finish();
});
