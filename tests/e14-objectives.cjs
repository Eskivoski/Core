"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const library = fs.realpathSync(process.env.E14_LIBRARY_DIR || process.env.LIBRARY_DIR || "../Library");
const axeSource = process.env.E14_AXE ? require("axe-core").source : "";
const assets = path.join(__dirname, "../scripts/scenario-editor");
// HTML parsing normalizes line endings before checking CSP hashes.
const resource = name => fs.readFileSync(path.join(assets, name), "utf8").replace(/\r\n?/g, "\n");
const panelScript = resource("objectives.js");
const panelStyle = resource("objectives.css");
const max = Number.MAX_SAFE_INTEGER;
const midway = "midway-1942";
const air = "battle-of-britain-1940";
const clean = { valid: true, changes: {}, errors: [], summary: [] };
let browser;

before(async () => { browser = await chromium.launch({ executablePath: process.env.CHROME_BIN }); });
after(async () => { await browser?.close(); });

function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e14-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function selectedModel(dir, scenarioId) {
  const isAir = scenarioId === air;
  const { adapter, scenario } = loadScenarioWithAdapter(dir, scenarioId,
    identity => selectAdapter(identity, { enableHistoricalPilot: isAir }));
  adapter.createSimulation(scenario);
  const { fullMinutes, demoMinutes, airfieldVictoryTarget, rounds } = scenario.objectives;
  return {
    scenarioId,
    baseDefinitionSha256: definitionFor(scenario).sha256,
    family: isAir ? "air" : "midway",
    objectives: isAir ? { rounds } : { fullMinutes, demoMinutes, airfieldVictoryTarget },
    ...(isAir ? { balance: { pointsPerRound: scenario.balance.pointsPerRound } } : {}),
    bases: [],
    groups: []
  };
}

function evidence(name, content) {
  if (!process.env.E14_OUTPUT) return;
  const out = fs.realpathSync(process.env.E14_OUTPUT);
  for (const dir of [library, path.join(__dirname, "..")]) {
    const relative = path.relative(dir, out);
    assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
      "Keep E14_OUTPUT outside the source and checkout");
  }
  fs.writeFileSync(path.join(out, name), content, { flag: "wx" });
}

function example(name, model, state) {
  const { scenarioId, baseDefinitionSha256 } = model;
  const proposal = { schemaVersion: 2, scenarioId, baseDefinitionSha256, ...state.changes };
  evidence(name, JSON.stringify(proposal, null, 2) + "\n");
}

function html(model) {
  const hash = data => "'sha256-" + createHash("sha256").update(data).digest("base64") + "'";
  const style = "body { max-width: 62rem; margin: auto; padding: 1rem; background: #f3f1e9; color: #172f39; }" +
    "h1 { font: bold 1.8rem Georgia, serif; }";
  const setup = "window.EskivoskiEditorPanels = { other: () => 'preserved' };";
  const mount = `
const model = ${JSON.stringify(model)};
Object.freeze(model.objectives);
Object.freeze(model.balance);
Object.freeze(model);
window.emissions = [];
const panel = window.EskivoskiEditorPanels.objectives({
  root: document.querySelector('[data-panel="objectives"]'),
  model,
  onChange: state => window.emissions.push(structuredClone(state))
});
document.querySelector('#reset-all').addEventListener('click', () => panel.reset());
`;
  const policy = `default-src 'none'; script-src ${[setup, panelScript, mount].map(hash).join(" ")}; style-src ${hash(style)} ${hash(panelStyle)}; base-uri 'none'; form-action 'none'`;
  const title = model.family === "air" ? "Battle of Britain, 1940" : "Midway, 1942";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${policy}"><title>${title}</title>
<style>${style}</style><style>${panelStyle}</style>
</head><body><main><h1>${title}</h1>
<button id="reset-all" type="button">Reset all</button>
<div data-panel="objectives"></div></main>
<script>${setup}</script><script>${panelScript}</script><script>${mount}</script></body></html>`;
}

async function open(t, model, width = 1440) {
  const file = path.join(scratch(t), model.scenarioId + ".html");
  fs.writeFileSync(file, html(model));
  const mobile = width < 500;
  const context = await browser.newContext({
    offline: true, hasTouch: mobile, isMobile: mobile, viewport: { width, height: 900 }
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const requests = [];
  const errors = [];
  page.on("request", item => requests.push(item.url()));
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  t.after(async () => {
    await context.close();
    assert.deepEqual(requests, [pathToFileURL(file).href], "Only the local test document should load");
    assert.deepEqual(errors, [], "The panel should run under the test CSP");
  });
  await page.goto(pathToFileURL(file).href);
  assert.equal(await page.evaluate(() => window.EskivoskiEditorPanels.other()), "preserved");
  assert.deepEqual(await page.evaluate(() => window.emissions), [clean], "Mount must emit synchronously");
  return page;
}

function lastState(page) {
  return page.evaluate(() => window.emissions.at(-1));
}

async function change(field, value) {
  return field.evaluate((input, value) => {
    const previous = window.emissions.length;
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return window.emissions.slice(previous);
  }, String(value)).then(states => {
    assert.equal(states.length, 1, "Each edit must emit synchronously");
    return states[0];
  });
}

async function checkError(field, value, message) {
  const state = await change(field, value);
  assert.equal(state.valid, false);
  assert.deepEqual(state.changes, {});
  assert.deepEqual(state.summary, []);
  assert.ok(state.errors.some(error => message.test(error)), JSON.stringify(state));
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  assert.match(await field.evaluate(input => {
    const ids = input.getAttribute("aria-describedby").split(" ");
    const issue = document.getElementById(ids.at(-1));
    if (issue.getAttribute("aria-live") !== "polite") throw new Error("Missing live field error");
    return issue.textContent;
  }), message);
}

async function inspect(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (axeSource) {
    await page.evaluate(axeSource);
    const violations = await page.evaluate(async () => (await axe.run()).violations.map(issue => issue.id));
    assert.deepEqual(violations, [], name);
  }
  if (process.env.E14_OUTPUT) evidence(name + ".png", await page.screenshot({ fullPage: true }));
}

test("E14 shows Midway victory conditions and emits both minutes when either value changes", async t => {
  const model = selectedModel(library, midway);
  const { fullMinutes, demoMinutes } = model.objectives;
  const page = await open(t, model);
  assert.match(await page.getByRole("heading", { name: "Victory conditions" }).textContent(), /Victory conditions/);
  assert.ok(await page.getByText("Sink all Japanese carriers.", { exact: true }).isVisible());
  assert.ok(await page.getByText("Sink all United States carriers and destroy Midway Airfield.", { exact: true }).isVisible());
  assert.equal(await page.getByRole("textbox").count(), 2);

  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  const reset = page.getByRole("button", { name: "Reset objectives" });
  assert.ok(await reset.evaluate(element => element.matches(":focus-visible")));
  await page.keyboard.press("Tab");
  const full = page.getByLabel("Full game (minutes)");
  assert.ok(await full.evaluate(element => element.matches(":focus-visible")));
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(String(fullMinutes + 1));
  const state = await lastState(page);
  assert.deepEqual(state.changes, { objectives: { fullMinutes: fullMinutes + 1, demoMinutes } });
  assert.deepEqual(state.summary, [`Full game (minutes) changed from ${fullMinutes} to ${fullMinutes + 1}.`]);
  assert.deepEqual(state.errors, []);
  assert.equal(state.valid, true);
  await inspect(page, "midway-1440");
  example("propuesta-midway.json", model, state);

  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  assert.deepEqual(await lastState(page), clean);
  assert.equal(await full.inputValue(), String(fullMinutes));
  assert.ok(await full.evaluate(element => element.matches(":focus")));
});

test("E14 rejects ambiguous minutes and fits details and errors at narrow widths", async t => {
  const model = selectedModel(library, midway);
  const { fullMinutes, demoMinutes } = model.objectives;
  for (const width of [320, 390]) {
    const page = await open(t, model, width);
    const full = page.getByLabel("Full game (minutes)");
    const demo = page.getByLabel("Demo (minutes)");
    if (width === 320) {
      for (const invalid of ["", "0", "03", "3.", "3.0", "3e2", "0x10", "+3", "-3",
        " 3", "3 ", "3 0", "3,000", "٣", "NaN", "Infinity", max + 1, "9".repeat(400)]) {
        await checkError(full, invalid, /Full game \(minutes\) must be a whole number/);
      }
      const pasted = await full.evaluate(input => {
        input.select();
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "1\n2");
        return input.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData }));
      });
      assert.equal(pasted, false);
      assert.equal(await full.inputValue(), "1 2");
      assert.equal((await lastState(page)).valid, false);
      assert.deepEqual((await change(full, max)).changes, { objectives: { fullMinutes: max, demoMinutes } });
      assert.deepEqual((await change(demo, max)).changes, { objectives: { fullMinutes: max, demoMinutes: max } });
      await inspect(page, "midway-limite-320");
    }

    await change(full, fullMinutes);
    await checkError(demo, fullMinutes + 1, /Demo minutes must be at most/);
    await inspect(page, "midway-error-" + width);
    await page.getByRole("button", { name: "Reset objectives" }).tap();
    assert.equal(await demo.inputValue(), String(demoMinutes));
    assert.equal(await demo.getAttribute("aria-invalid"), "false");
    assert.deepEqual(await lastState(page), clean);
  }
});

test("E14 emits only edited air sections and updates the maximum and differences", async t => {
  const model = selectedModel(library, air);
  const page = await open(t, model);
  const rounds = page.getByLabel("Rounds", { exact: true });
  const points = page.getByLabel("Points per round");
  const maximum = page.locator("output");
  assert.equal(await page.getByRole("textbox").count(), 2);
  assert.equal(await page.getByRole("heading", { name: "Victory conditions" }).count(), 0);
  const count = model.objectives.rounds;
  const rate = model.balance.pointsPerRound;
  const nextCount = count > 1 ? count - 1 : 2;
  const nextRate = rate + 1;
  assert.equal(await maximum.locator(".objectives-maximum").textContent(), String(count * rate));
  assert.deepEqual((await change(points, nextRate)).changes, { balance: { pointsPerRound: nextRate } });
  assert.deepEqual((await change(rounds, nextCount)).changes,
    { objectives: { rounds: nextCount }, balance: { pointsPerRound: nextRate } });
  assert.equal(await maximum.locator(".objectives-maximum").textContent(), String(nextCount * nextRate));
  assert.match(await maximum.textContent(), /Change [+−]/);
  const original = count * rate;
  const state = await lastState(page);
  assert.deepEqual(state.summary, [
    `Rounds changed from ${count} to ${nextCount}.`,
    `Points per round changed from ${rate} to ${nextRate}.`,
    `Maximum points changed from ${original} to ${nextCount * nextRate}.`
  ]);
  await inspect(page, "batalla-de-inglaterra-1440");
  example("propuesta-batalla-de-inglaterra.json", model, state);
  assert.deepEqual((await change(points, rate)).changes, { objectives: { rounds: nextCount } });
  assert.deepEqual(await change(rounds, count), clean);
});

test("E14 accepts exact safe scoring boundaries and suppresses unsafe products", async t => {
  const model = selectedModel(library, air);
  for (const width of [320, 390]) {
    const page = await open(t, model, width);
    const rounds = page.getByLabel("Rounds", { exact: true });
    const points = page.getByLabel("Points per round");
    const maximum = page.locator(".objectives-maximum");
    for (const invalid of ["", "1.5", "1e2", "010", 0, 101, max + 1]) {
      await checkError(rounds, invalid, /Rounds must be a whole number from 1 to 100/);
    }
    assert.equal(await maximum.textContent(), "Unavailable");
    await checkError(points, "2.0", /Points per round must be a whole number/);
    assert.equal((await lastState(page)).errors.length, 2);
    await change(points, 1);
    assert.equal((await change(rounds, 100)).valid, true);
    const limit = Math.floor(max / 100);
    assert.equal((await change(points, limit)).valid, true);
    assert.equal(await maximum.textContent(), (limit * 100).toLocaleString("en-US"));
    await checkError(points, limit + 1, /Use at most 90,071,992,547,409 points per round/);
    assert.equal(await maximum.textContent(), "Unavailable");
    await inspect(page, "batalla-de-inglaterra-error-" + width);
    await change(rounds, 1);
    assert.deepEqual((await change(points, max)).changes,
      { objectives: { rounds: 1 }, balance: { pointsPerRound: max } });
    assert.equal(await maximum.textContent(), "9,007,199,254,740,991");
    const fitsOnOneLine = await maximum.evaluate(node =>
      node.getBoundingClientRect().height <= Math.ceil(parseFloat(getComputedStyle(node).lineHeight)));
    assert.ok(fitsOnOneLine, "Keep the maximum score on one line");
    await inspect(page, "batalla-de-inglaterra-limite-" + width);
    await checkError(points, max + 1, /Points per round must be a whole number/);
    await page.getByRole("button", { name: "Reset objectives" }).tap();
    assert.deepEqual(await lastState(page), clean);
  }
});

test("E14 restores the selected revision through the shell reset without moving focus", async t => {
  const dir = scratch(t);
  for (const name of ["scenarios", "units"]) {
    fs.cpSync(path.join(library, name), path.join(dir, name), { recursive: true });
  }
  const revisions = [
    [midway, "objectives.json", { fullMinutes: 81, demoMinutes: 15 }],
    [air, "objectives.json", { rounds: 6 }],
    [air, "deployment/balance.json", { pointsPerRound: 7 }]
  ];
  for (const [id, name, data] of revisions) {
    const file = path.join(dir, "scenarios", id, name);
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), ...data }));
  }
  for (const id of [midway, air]) {
    const model = selectedModel(dir, id);
    assert.notEqual(model.baseDefinitionSha256, selectedModel(library, id).baseDefinitionSha256);
    const page = await open(t, model, 390);
    const [first, second] = await page.getByRole("textbox").all();
    if (id === air) {
      await change(first, 7);
      const state = await change(second, 6);
      assert.deepEqual(state.changes, { objectives: { rounds: 7 }, balance: { pointsPerRound: 6 } });
      assert.equal(state.summary.length, 2);
      assert.equal(await page.locator("output").textContent(), "42");
    }
    await change(first, 9);
    await change(second, "");
    const resetAll = page.getByRole("button", { name: "Reset all" });
    const reset = await resetAll.evaluate(button => {
      button.focus();
      const previous = window.emissions.length;
      button.click();
      return { states: window.emissions.slice(previous), focused: document.activeElement === button };
    });
    assert.deepEqual(reset, { states: [clean], focused: true });
    assert.deepEqual([await first.inputValue(), await second.inputValue()], id === air ? ["6", "7"] : ["81", "15"]);
    assert.equal(await second.getAttribute("aria-invalid"), "false");
    if (id === air) assert.equal(await page.locator(".objectives-maximum").textContent(), "42");
    await inspect(page, id === air ? "batalla-de-inglaterra-revision" : "midway-revision");
  }
});
