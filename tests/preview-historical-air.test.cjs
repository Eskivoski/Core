"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { library } = require("./scenario-fixture.cjs");
const script = path.resolve(__dirname, "../scripts/preview-scenario.cjs");
const id = "battle-of-britain-1940";
const airLibrary = process.env.E08_LIBRARY_DIR === undefined ? library : path.resolve(process.env.E08_LIBRARY_DIR);
// An older, otherwise recognizable Library has no air pilot. An explicit E08
// input is always exercised so a wrong path or incomplete copy fails visibly.
const oldLibrary = process.env.E08_LIBRARY_DIR === undefined &&
  fs.existsSync(path.join(airLibrary, "scenarios", "midway-1942", "scenario.json")) &&
  !fs.existsSync(path.join(airLibrary, "scenarios", id));
const airOptions = { skip: oldLibrary && "Set E08_LIBRARY_DIR to a Library containing the historical air pilot" };
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
const edit = (file, fn) => { const data = JSON.parse(fs.readFileSync(file)); fn(data); fs.writeFileSync(file, JSON.stringify(data)); };
test("historical preview uses the validated draft, escapes text and protects its destination", airOptions, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e08-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "library");
  for (const dir of ["scenarios", "units"]) fs.cpSync(path.join(airLibrary, dir), path.join(source, dir), { recursive: true });
  const scenario = path.join(source, "scenarios", id);
  edit(path.join(scenario, "objectives.json"), d => { d.rounds = 3; });
  edit(path.join(scenario, "deployment/units.json"), d => { const unit = structuredClone(d.aircraft[0]); unit.id = "raf-extra"; d.aircraft.push(unit); });
  edit(path.join(scenario, "deployment/balance.json"), d => { d.pointsPerRound = 7; });
  edit(path.join(scenario, "map.json"), d => { d.bases[0].label = 'Long <base> & "name" 雪'; });
  const output = path.join(root, "preview.html");
  assert.equal(run(source, id, output).status, 1);
  assert.equal(run(source, id, output, "--historical-pilot").status, 0);
  const html = fs.readFileSync(output, "utf8");
  assert.match(html, /Rounds<\/dt><dd>3/); assert.match(html, /Points per round<\/dt><dd>7/);
  assert.match(html, /Maximum points<\/dt><dd>21/);
  assert.match(html, /2 groups<\/p>/); assert.match(html, /1 group<\/p>/);
  assert.match(html, /Long &lt;base&gt; &amp; &quot;name&quot; 雪/);
  assert.match(html, /schematic, not a geographic map/);
  assert.match(html, /battle-of-britain-1940\.instance\./);
  assert.match(html, /data:image\/svg\+xml;base64,/);
  assert.doesNotMatch(html, /<base>|<script|https?:\/\//);
  assert.equal(run(source, id, output, "--historical-pilot").status, 1);
  assert.equal(fs.readFileSync(output, "utf8"), html);
  assert.equal(run(source, id, path.join(source, "bad.html"), "--historical-pilot").status, 1);
  assert.equal(run(source, "t05a-circuit", path.join(root, "circuit.html"), "--historical-pilot").status, 1);
  edit(path.join(scenario, "objectives.json"), d => { d.rounds = 0; });
  assert.equal(run(source, id, path.join(root, "invalid.html"), "--historical-pilot").status, 1);
  assert.equal(fs.existsSync(path.join(root, "invalid.html")), false);
});

test("historical preview is usable offline with keyboard at desktop and mobile widths", { skip: airOptions.skip || (!process.env.CHROME_BIN && "Set CHROME_BIN for browser checks") }, async t => {
  const { chromium } = require("playwright");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e08-browser-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "library");
  for (const dir of ["scenarios", "units"]) fs.cpSync(path.join(airLibrary, dir), path.join(source, dir), { recursive: true });
  const scenario = path.join(source, "scenarios", id);
  edit(path.join(scenario, "map.json"), d => { d.bases[0].label = 'Long <base> & 雪 ' + 'extraordinary'.repeat(12); });
  edit(path.join(scenario, "objectives.json"), d => { d.rounds = 3; });
  const output = path.join(root, "preview.html");
  assert.equal(run(source, id, output, "--historical-pilot").status, 0);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  for (const width of [320, 390, 1440]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, offline: true });
    const page = await context.newPage();
    const requests = [], errors = [];
    page.on("request", request => requests.push(request.url()));
    page.on("pageerror", error => errors.push(error.message));
    const url = require("node:url").pathToFileURL(output).href;
    await page.goto(url);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.equal(await page.locator(".formation").count(), 2);
    assert.ok(await page.locator(".card img").count() > 0);
    assert.equal(await page.locator(".card img").evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0)), true);
    assert.equal(await page.locator(".formation > p").allTextContents().then(values => values.every(value => value === "1 group")), true);
    const card = page.locator(".card").first();
    const measure = () => card.locator(".counter").evaluate(el => {
      const box = el.getBoundingClientRect();
      const [top, image, bottom] = [...el.children].map(child => child.getBoundingClientRect());
      return { width: box.width, height: box.height, top: top.bottom - box.top, imageTop: image.top - box.top,
        imageBottom: image.bottom - box.top, bottom: bottom.top - box.top, imageWidth: image.width, imageHeight: image.height,
        radius: getComputedStyle(el).borderRadius };
    });
    const closed = await measure();
    assert.ok(Math.abs(closed.width - closed.height) < 1 && closed.imageWidth > 0 && closed.imageHeight > 0);
    assert.ok(closed.top <= closed.imageTop && closed.imageBottom <= closed.bottom);
    assert.notEqual(closed.radius, "0px");
    assert.ok((await card.locator("dd").nth(1).textContent()).includes('extraordinary'.repeat(12)));
    assert.ok((await card.locator(".counter span").textContent()).includes('extraordinary'.repeat(12)));
    const summary = page.locator("summary").first();
    await summary.focus(); await page.keyboard.press("Enter");
    assert.equal(await summary.locator("..").evaluate(el => el.open), true);
    assert.ok(await page.getByText(id + ".instance.", { exact: false }).first().isVisible());
    assert.deepEqual(await measure(), closed);
    await page.keyboard.press("Enter");
    assert.equal(await summary.locator("..").evaluate(el => el.open), false);
    assert.deepEqual(await measure(), closed);
    await page.keyboard.press("Enter");
    // Keep the actual CSP enabled above, especially for silhouette loading.
    // Inject axe in a separate context because the report forbids scripts.
    const auditContext = await browser.newContext({ viewport: { width, height: 900 }, offline: true, bypassCSP: true });
    const auditPage = await auditContext.newPage();
    await auditPage.goto(url);
    await auditPage.addScriptTag({ path: process.env.AXE_PATH || require.resolve("axe-core/axe.min.js") });
    const violations = await auditPage.evaluate(async () => (await axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } })).violations);
    await auditContext.close();
    assert.deepEqual(violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => n.target) })), []);
    assert.deepEqual(requests, [url]); assert.deepEqual(errors, []);
    if (process.env.E08_OUTPUT) {
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(process.env.E08_OUTPUT, `air-${width}.png`), fullPage: true });
    }
    await context.close();
  }
});


test("historical adapter rejects active silhouette markup without writing a report", airOptions, t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e08-art-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const source = path.join(root, "library");
  for (const dir of ["scenarios", "units"]) fs.cpSync(path.join(airLibrary, dir), path.join(source, dir), { recursive: true });
  const deployment = JSON.parse(fs.readFileSync(path.join(source, "scenarios", id, "deployment/units.json")));
  const typeId = deployment.aircraft[0].typeId;
  // Locate the selected SVG through the catalog contents without assuming its filename.
  const all = fs.readdirSync(path.join(source, "units/air"), { recursive: true, withFileTypes: true });
  const json = all.filter(e => e.isFile() && e.name.endsWith(".json")).map(e => path.join(e.parentPath, e.name));
  const type = json.map(file => JSON.parse(fs.readFileSync(file))).find(value => value.id === typeId);
  assert.ok(type && type.silhouette);
  const art = path.join(source, type.silhouette);
  fs.writeFileSync(art, fs.readFileSync(art, "utf8").replace("</svg>", '<script>alert(1)</script></svg>'));
  const output = path.join(root, "unsafe.html");
  assert.equal(run(source, id, output, "--historical-pilot").status, 1);
  assert.equal(fs.existsSync(output), false);
});
