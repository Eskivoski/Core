"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { chromium } = require("playwright");
const axe = require("axe-core");
const { air, midway, source, digests, read } = require("./e11-fixture.cjs");
const { temporary } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const wildcat = "yorktown-wildcat-1";
const roster = {
  [midway]: { groups: [{ id: wildcat, count: 12, demoCount: 1 }] },
  [air]: { aircraft: [{ id: "raf-504", base: "hendon" }, { id: "lw-kg76", base: "calais" },
    { id: "raf-trial", from: "raf-504", base: "hendon", designation: "Trial B" }] }
};
const goals = {
  [midway]: { objectives: { fullMinutes: 3, demoMinutes: 1 } },
  [air]: { objectives: { rounds: 3 }, balance: { pointsPerRound: 2 } }
};

function command(name, ...args) {
  execFileSync(process.execPath, [path.join(core, "scripts", name + ".cjs"), ...args],
    { timeout: 35000, windowsHide: true });
}

function keep(name, bytes) {
  if (!process.env.C01_OUTPUT) return;
  const dir = fs.realpathSync.native(process.env.C01_OUTPUT);
  for (const root of [core, source]) {
    const rel = path.relative(fs.realpathSync.native(root), dir);
    assert.ok(path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep),
      "Choose a C01_OUTPUT directory outside Core and Library");
  }
  fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx", mode: 0o600 });
}

async function open(browser, file, width) {
  const page = await browser.newPage({ offline: true, acceptDownloads: true,
    viewport: { width, height: 900 }, hasTouch: width < 500, isMobile: width < 500 });
  page.setDefaultTimeout(6000);
  const errors = [], requests = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", event => { if (event.type() === "error") errors.push(event.text()); });
  page.on("request", request => requests.push(request.url()));
  const url = pathToFileURL(file).href;
  await page.goto(url);
  const section = page.getByRole("region", { name: "Scenario capabilities" });
  assert.ok(await section.isVisible());
  assert.equal(await section.locator("button, input, select, textarea").count(), 0);
  assert.equal(await page.locator("[data-panel]").count(), 2);
  assert.ok(await page.locator("#editor-download").isDisabled());
  async function close() {
    assert.deepEqual(errors, []);
    assert.deepEqual(requests, [url]);
    await page.close();
  }
  return { page, section, close };
}

async function inspect(browser, file, id, width) {
  const { page, section, close } = await open(browser, file, width);
  const touch = width < 500;
  const toggle = item => touch ? item.tap() : item.click();
  const first = section.locator(".editor-mode > summary").first();
  const fit = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  assert.ok(await fit());
  if (process.env.C01_OUTPUT) keep(`${id}-${width}.png`, await page.screenshot());
  if (touch) {
    await page.getByRole("link", { name: "Capabilities" }).tap();
    await toggle(first);
  } else {
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    assert.ok(await section.evaluate(el => document.activeElement === el));
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    assert.ok(await first.evaluate(el => document.activeElement === el && getComputedStyle(el).outlineStyle !== "none"));
    await page.keyboard.press("Space");
  }
  if (id === midway) {
    const demo = section.locator('[data-mode="demo"]');
    await toggle(demo.locator(":scope > summary"));
    await toggle(demo.locator('[data-feature="organization"] summary'));
    assert.equal(await demo.locator('[data-feature="organization"] li:visible').count(), 6);
    assert.match(await demo.innerText(), /Experimental.*Local pilot/);
    assert.match(await demo.innerText(), /yorktown-wildcat-1/);
    assert.doesNotMatch(await demo.textContent(), /soryu-d4y-1/);
    assert.match(await section.locator('[data-mode="full"]').textContent(), /soryu-d4y-1/);
  } else {
    await toggle(first);
    const local = section.locator('[data-mode="local"]');
    assert.equal(await local.locator("li:visible").count(), 2);
    assert.ok(Math.abs((await local.boundingBox()).width - (await section.locator(".editor-modes").boundingBox()).width) < 1);
    assert.doesNotMatch(await page.locator("body").innerText(), /naval|carrier|cruiser|ships|decks|demo/i);
    assert.match(await local.innerText(), /raf-504[\s\S]*lw-kg76/);
  }
  assert.ok(await fit());
  if (process.env.C01_OUTPUT) keep(`${id}-details-${width}.png`, await section.screenshot());
  await page.evaluate(axe.source);
  const issues = await page.evaluate(async () => (await axe.run()).violations.map(v => [v.id, v.nodes[0].target]));
  assert.deepEqual(issues, []);
  if (touch) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
    assert.equal(await page.evaluate(() => visualViewport.scale), 2);
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
  }
  await toggle(section.getByRole("link"));
  assert.equal(await page.locator("#editor-digest").innerText(), digests[id]);
  assert.ok(await page.locator("#editor-digest").evaluate(el => document.activeElement === el));
  assert.ok(await page.locator("#editor-download").isDisabled());
  await close();
}

async function editRoster(page, id) {
  if (id === midway) {
    const group = page.locator(`[data-group-id="${wildcat}"]`);
    await group.getByLabel(/Full quantity/).fill("12");
    await group.getByLabel(/Demo quantity/).fill("1");
  } else {
    await page.getByRole("button", { name: /Add trial group.*raf-504/ }).click();
    await page.getByLabel(/Group ID/).fill("raf-trial");
    await page.getByLabel(/Trial designation/).fill("Trial B");
  }
}

async function proposals(browser, file, id, root) {
  const { page, section, close } = await open(browser, file, 1440);
  const original = await section.innerHTML();
  async function download(tag, changes) {
    const prefix = id + "-" + tag;
    const proposal = path.join(root, prefix + ".json");
    const [item] = await Promise.all([page.waitForEvent("download"), page.locator("#editor-download").click()]);
    await item.saveAs(proposal);
    assert.deepEqual(JSON.parse(read(proposal)), { schemaVersion: 2, scenarioId: id,
      baseDefinitionSha256: digests[id], ...changes });
    assert.equal(await section.innerHTML(), original);
    keep(prefix + ".json", fs.readFileSync(proposal));

    const copy = path.join(root, prefix + "-copy");
    const prepared = path.join(root, prefix + "-prepared");
    command("create-design-copy", source, proposal, copy);
    command("prepare-playtest", source, proposal, prepared);
    const receipt = JSON.parse(read(path.join(prepared, "receipt.json")));
    assert.equal(receipt.proposal.sha256, createHash("sha256").update(fs.readFileSync(proposal)).digest("hex"));
    assert.equal(receipt.changed.before.definition.sha256, digests[id]);
    assert.equal(receipt.unchanged.definition.sha256, digests[id === air ? midway : air]);
    keep(prefix + "-receipt.json", JSON.stringify(receipt, null, 2));

    const revised = path.join(root, prefix + ".html");
    command("scenario-editor", copy, id, revised);
    const refreshed = await open(browser, revised, 1440);
    const hash = receipt.changed.after.definition.sha256;
    assert.notEqual(hash, digests[id]);
    assert.equal(await refreshed.page.locator("#editor-digest").innerText(), hash);
    assert.ok((await refreshed.section.innerText()).includes(hash.slice(0, 12)));
    const detail = await refreshed.section.textContent();
    if (id === air) {
      assert.equal(detail.includes("raf-trial"), !!changes.aircraft);
      assert.equal(detail.includes("Trial B"), !!changes.aircraft);
      assert.ok(detail.includes(changes.objectives ? "3 rounds · 2 points" : "4 rounds · 1 point"));
    } else {
      const org = mode => refreshed.section.locator(`[data-mode="${mode}"] [data-feature="organization"] code`).allTextContents();
      assert.ok((await org("full")).includes(wildcat));
      assert.equal((await org("demo")).includes(wildcat), !changes.groups);
      assert.ok(detail.includes(changes.objectives ? "3 min" : "420 min"));
    }
    if (tag === "combined") keep(prefix + ".html", fs.readFileSync(revised));
    await refreshed.close();
  }

  await editRoster(page, id);
  await download("composition", roster[id]);
  await page.locator("#editor-reset").click();
  await page.getByLabel(id === air ? "Rounds" : "Full game (minutes)", { exact: true }).fill("3");
  await page.getByLabel(id === air ? "Points per round" : "Demo (minutes)", { exact: true }).fill(id === air ? "2" : "1");
  await download("objectives", goals[id]);
  await editRoster(page, id);
  await download("combined", { ...roster[id], ...goals[id] });
  await close();
}

for (const id of [midway, air]) {
  test("C01 inspects and regenerates the production editor through E15 and E16 for " + id, { timeout: 180000 }, async t => {
    const root = temporary(t);
    const file = path.join(root, id + ".html");
    command("scenario-editor", source, id, file);
    keep(id + ".html", fs.readFileSync(file));
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    for (const width of [1440, 390, 320]) await inspect(browser, file, id, width);
    await proposals(browser, file, id, root);
  });
}
