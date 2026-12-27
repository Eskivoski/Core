"use strict";
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const library = process.env.E12_LIBRARY_DIR;
const chrome = process.env.CHROME_BIN;
const output = process.env.E12_OUTPUT;
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

test("E12 edits verified Midway groups independently and preserves hidden errors", { skip: !library || !chrome }, async t => {
  const { chromium } = require("playwright");
  assert.equal(definitionFor(loadScenario(library, "midway-1942")).sha256, "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de");
  const deployment = read(path.join(library, "scenarios/midway-1942/deployment/units.json"));
  const profiles = read(path.join(library, "units/visual-profiles.json"));
  const bases = deployment.surface.map(b => ({ id: b.id, side: b.side, label: b.historical.designation }));
  const groups = deployment.groups.map(g => {
    const type = read(path.join(library, "units/air", g.typeId.split(".").pop() + ".json"));
    const { face, ink } = type.colors ?? profiles.profiles[profiles.defaults[g.historical.affiliation]];
    const svg = fs.readFileSync(path.join(library, type.silhouette));
    return { id: g.id, typeId: g.typeId, side: bases.find(b => b.id === g.base).side,
      base: g.base, label: type.label, designation: g.historical.designation,
      affiliation: g.historical.affiliation, face, ink, silhouette: "data:image/svg+xml;base64," + svg.toString("base64"),
      count: g.count, ...(Object.hasOwn(g, "demoCount") ? { demoCount: g.demoCount } : {}) };
  });
  if (output) {
    const model = JSON.stringify({ family: "midway", bases, groups }).replaceAll("<", "\\u003c");
    const css = fs.readFileSync(path.join(__dirname, "../scripts/scenario-editor/midway.css"), "utf8");
    const js = fs.readFileSync(path.join(__dirname, "../scripts/scenario-editor/midway.js"), "utf8");
    fs.writeFileSync(path.join(output, "e12-container.html"), `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Midway panel test</title><style>${css}</style><main data-panel="midway"></main><script>${js}\nwindow.EskivoskiEditorPanels.midway({root:document.querySelector('main'),model:${model},onChange:state=>{window.panelState=state}});</script></html>`);
  }
  const browser = await chromium.launch({ executablePath: chrome, headless: true });
  t.after(() => browser.close());
  for (const width of [320, 390, 1440]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, hasTouch: width !== 1440 });
    const external = [];
    page.on("request", request => { if (!request.url().startsWith("data:")) external.push(request.url()); });
    await page.setContent('<!doctype html><html lang="en"><head><title>Midway panel test</title><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><main data-panel="midway"></main></body></html>');
    await page.addStyleTag({ path: path.join(__dirname, "../scripts/scenario-editor/midway.css") });
    await page.addScriptTag({ path: path.join(__dirname, "../scripts/scenario-editor/midway.js") });
    await page.evaluate(model => { window.states = []; window.panel = window.EskivoskiEditorPanels.midway({ root: document.querySelector("main"), model, onChange: s => window.states.push(s) }); }, { family: "midway", bases, groups });
    const state = () => page.evaluate(() => window.states.at(-1));
    const card = id => page.locator(`[data-group-id="${id}"]`);
    assert.deepEqual((await state()).changes, {});
    const expectedFull = groups.reduce((sum, group) => sum + group.count, 0);
    const expectedDemo = groups.reduce((sum, group) => sum + (group.demoCount || 0), 0);
    const totals = await page.locator(".midway-totals").innerText();
    const sumLines = [...totals.matchAll(/Side \w+: full (\d+); demo (\d+)/g)];
    assert.equal(sumLines.reduce((sum, match) => sum + Number(match[1]), 0), expectedFull);
    assert.equal(sumLines.reduce((sum, match) => sum + Number(match[2]), 0), expectedDemo);
    assert.equal(await card("yorktown-wildcat-1").getByText("Historical reference: VF-3; us-navy-air").count(), 1);
    assert.equal(await card("yorktown-wildcat-2").getByText("Historical reference: VF-3; us-navy-air").count(), 1);
    await card("yorktown-wildcat-1").getByLabel("Full quantity (original 13)").fill("15");
    await card("yorktown-wildcat-2").getByLabel("Demo quantity (original 12)").fill("14");
    await card("akagi-val-1").getByLabel("Full quantity (original 9)").fill("8");
    assert.deepEqual((await state()).changes.groups, [{ id: "akagi-val-1", count: 8, demoCount: 12 }, { id: "yorktown-wildcat-1", count: 15, demoCount: 13 }, { id: "yorktown-wildcat-2", count: 12, demoCount: 14 }]);
    await card("akagi-val-1").getByLabel("Full quantity (original 9)").fill("1e2");
    await page.getByLabel("Find a group").fill("VF-3");
    assert.equal(await page.locator(".midway-group:visible").count(), 2);
    assert.equal(await card("akagi-val-1").isVisible(), false);
    assert.equal((await state()).valid, false);
    assert.deepEqual((await state()).changes, {});
    assert.match((await state()).errors.join(" "), /akagi-val-1/);
    await page.getByLabel("Find a group").fill("akagi-val-1");
    for (const invalid of ["", "0", "-1", "1.5", "01", "9007199254740992"]) {
      await card("akagi-val-1").getByLabel("Full quantity (original 9)").fill(invalid);
      assert.equal((await state()).valid, false, invalid);
    }
    await card("akagi-val-1").getByLabel("Full quantity (original 9)").fill("9007199254740991");
    assert.equal((await state()).valid, true);
    await card("akagi-val-1").getByRole("button", { name: /Reset group/ }).click();
    assert.equal((await state()).changes.groups.length, 2);
    await page.getByLabel("Find a group").fill("yorktown-wildcat-1");
    await page.getByLabel("Find a group").focus();
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() => document.activeElement.tagName), "INPUT");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    if (width === 390) {
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const accessibility = await page.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa"] } })).violations);
      assert.deepEqual(accessibility, []);
      await card("yorktown-wildcat-1").getByRole("button", { name: /Reset group/ }).tap();
      assert.equal((await state()).changes.groups.length, 1);
    }
    if (output) await page.screenshot({ path: path.join(output, `e12-${width}.png`), fullPage: true });
    await page.evaluate(() => window.panel.reset());
    assert.deepEqual((await state()).changes, {});
    assert.equal((await state()).valid, true);
    if (width === 1440) {
      await page.evaluate(model => {
        model.groups[0].label = '<img src=x onerror="window.injected=true"> & long historical name';
        window.EskivoskiEditorPanels.midway({ root: document.querySelector("main"), model, onChange: () => {} });
      }, { bases, groups: [groups[0]] });
      assert.equal(await page.evaluate(() => window.injected), undefined);
      assert.equal(await page.locator(".midway-details img").count(), 0);
      assert.match(await page.locator("h3").last().innerText(), /<img src=x/);
    }
    assert.deepEqual(external, []);
    await page.close();
  }
});
