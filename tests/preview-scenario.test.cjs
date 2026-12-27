"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const core = path.resolve(__dirname, "..");
const m04 = path.resolve(process.env.M04_LIBRARY_DIR || library);
const theme = path.join(m04, "scenarios/midway-1942/colors.json");
const { face, ink } = (fs.existsSync(theme) && require(theme).counterPalettes?.usAir) ||
  require(path.join(m04, "units/air/wildcat.json")).colors;
const cssRGB = hex => "rgb(" + hex.slice(1).match(/../g).map(pair => parseInt(pair, 16)).join(", ") + ")";
const wildcatColors = "--face:" + face + ";--ink:" + ink;
const draft = "design-midway-preview";
const focusUnit = "yorktown-wildcat-1";
const evidence = process.env.E04_OUTPUT;
const specialLabel = 'F4F <em>雪</em> & "quotes" \'marks\'';
const specialDesignation = 'VF <3> & "\'雪';

function invoke(command, args, expected, permissions = []) {
  const script = path.join(core, "scripts", command + ".cjs");
  const result = spawnSync(process.execPath, [...permissions, script, ...args], { encoding: "utf8", timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.output.join("\n"));
  return result;
}

function fixture(t) {
  const root = temporary(t);
  const source = path.join(root, "Library design copy");
  const output = path.join(root, "output");
  for (const dir of ["scenarios", "units"]) {
    fs.cpSync(path.join(m04, dir), path.join(source, dir), { recursive: true });
  }
  fs.mkdirSync(output);
  return { root, source, output };
}

function edit(file, change) {
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  change(data);
  fs.writeFileSync(file, JSON.stringify(data));
}

const deploymentFile = (source, id) => path.join(source, "scenarios", id, "deployment/units.json");
const read = file => fs.readFileSync(file, "utf8");
const inventory = root => fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => {
    const file = path.join(entry.parentPath, entry.name);
    return [path.relative(root, file), fs.readFileSync(file)];
  });

function preview(source, id, file, status = 0, permissions = []) {
  return invoke("preview-scenario", [source, id, file], status, permissions);
}

function comparison(source, status = 0) {
  return JSON.parse(invoke("compare-scenarios", [source, midway, source, draft, "--json"], status).stdout);
}

function saveEvidence(file, name = path.basename(file)) {
  if (evidence) fs.copyFileSync(file, path.join(evidence, name), fs.constants.COPYFILE_EXCL);
}

test("original, E02 draft and one reassignment follow the Core definition and E03 changes", t => {
  const { source, output } = fixture(t);
  invoke("create-scenario-draft", [source, midway, draft], 0);
  const permissions = ["--permission", "--allow-fs-read=" + core, "--allow-fs-read=" + source,
    "--allow-fs-read=" + output, "--allow-fs-write=" + output];
  const original = path.join(output, "midway-original.html");
  const copy = path.join(output, "midway-e02-draft.html");
  const before = inventory(source);

  preview(source, midway, original, 0, permissions);
  preview(source, draft, copy, 0, permissions);
  assert.deepEqual(inventory(source), before, "Library is byte-identical after preview generation");
  const originalHtml = read(original);
  const draftHtml = read(copy);
  const report = comparison(source);
  const e01 = JSON.parse(invoke("validate-scenario", [source, midway, "--json"], 0).stdout);

  assert.equal(report.result, "identity-only");
  assert.equal(report.identityChanges.length, 9);
  assert.equal(report.before.definition.sha256, e01.definition.sha256);
  assert.ok(originalHtml.includes(e01.definition.sha256));
  assert.ok(draftHtml.includes(report.after.definition.sha256));
  assert.match(originalHtml, /<h2>Demo<\/h2>/);
  assert.match(originalHtml, /<h2>AI \/ PvP<\/h2>/);
  assert.match(originalHtml, /420 minutes/);
  assert.match(originalHtml, /360 minutes/);
  assert.match(originalHtml, /Airfield victory target<\/dt><dd><code>midway<\/code>/);
  assert.equal(originalHtml.match(/<article /g).length, 28 + 67);
  assert.equal(draftHtml.match(/<article /g).length, 28 + 67);
  assert.ok(originalHtml.includes(midway + ".instance." + focusUnit));
  assert.ok(draftHtml.includes(draft + ".instance." + focusUnit));
  assert.ok(draftHtml.includes(draft + ".deployment"));
  assert.ok(draftHtml.includes("ww2-pacific.wildcat"));
  assert.ok(draftHtml.includes("us-navy-air"));
  assert.ok(draftHtml.includes(wildcatColors));
  assert.ok(!draftHtml.includes(source));

  edit(deploymentFile(source, draft), data => {
    data.groups.find(unit => unit.id === focusUnit).base = "midway";
  });
  const changedReport = comparison(source);
  assert.equal(changedReport.result, "changed");
  assert.equal(changedReport.before.definition.sha256, e01.definition.sha256);
  assert.notEqual(changedReport.after.definition.sha256, report.after.definition.sha256);
  const change = changedReport.changes.find(entry =>
    entry.path === "/initial/demo/us/flights/" + focusUnit + "/home");
  assert.deepEqual(change, {
    category: "affiliation-assignment", path: "/initial/demo/us/flights/" + focusUnit + "/home",
    before: "yorktown", after: "midway"
  });
  const changed = path.join(output, "midway-reassigned.html");
  const edited = inventory(source);
  preview(source, draft, changed, 0, permissions);
  assert.deepEqual(inventory(source), edited);
  assert.ok(read(changed).includes(changedReport.after.definition.sha256));
  const card = read(changed).split("<article ").find(part => part.includes(draft + ".instance." + focusUnit));
  assert.match(card, /Historical designation<\/dt><dd>VF-3/);
  assert.match(card, /Historical affiliation<\/dt><dd><code>us-navy-air/);
  assert.match(card, /Initial assignment<\/dt><dd>Midway \(<code>midway<\/code>\)/);
  assert.ok(card.includes(wildcatColors));

  for (const file of [original, copy, changed]) saveEvidence(file);
  if (evidence) {
    for (const [name, data] of [["comparison-e02.json", report], ["comparison-reassigned.json", changedReport]]) {
      fs.writeFileSync(path.join(evidence, name), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
    }
  }
});

test("a Core validation rejection emits no report", t => {
  const { source, output } = fixture(t);
  invoke("create-scenario-draft", [source, midway, draft], 0);
  edit(deploymentFile(source, draft), data => { data.groups[0].typeId = "review.missing-type"; });
  const before = inventory(source);
  const result = preview(source, draft, path.join(output, "rejected.html"), 1);
  assert.match(result.stderr, /Unknown unit ID: review\.missing-type/);
  assert.equal(comparison(source, 1).error.code, "invalid-content");
  assert.deepEqual(fs.readdirSync(output), []);
  assert.deepEqual(inventory(source), before);
});

test("exclusive output preserves existing destinations and rejects paths into Library", t => {
  const { root, source, output } = fixture(t);
  const destination = path.join(output, "existing.html");
  fs.writeFileSync(destination, "Keep this report");
  const alias = path.join(root, "alias");
  fs.symlinkSync(source, alias, process.platform === "win32" ? "junction" : "dir");
  const existing = preview(source, midway, destination, 1);
  assert.match(existing.stderr, /Destination already exists/);
  assert.equal(read(destination), "Keep this report");
  for (const [input, target] of [
    [source, path.join(source, "direct.html")],
    [source, path.join(alias, "alias.html")],
    [alias, path.join(source, "resolved.html")]
  ]) {
    assert.match(preview(input, midway, target, 1).stderr, /outside Library/);
    assert.ok(!fs.existsSync(target));
  }
  assert.match(preview(source, midway, path.join(output, "report.txt"), 1).stderr, /new \.html file/);
  assert.deepEqual(fs.readdirSync(output), ["existing.html"]);
});

function specialPreview(t) {
  const { source, output } = fixture(t);
  edit(path.join(source, "units/air/wildcat.json"), data => { data.label = specialLabel; });
  edit(deploymentFile(source, midway), data => {
    data.groups.find(unit => unit.id === focusUnit).historical.designation = specialDesignation;
  });
  const art = path.join(source, "units/air/silhouettes/wildcat.svg");
  const marker = '<image href="https://example.invalid/fixture-marker"/><foreignObject>extra fixture markup</foreignObject>';
  fs.writeFileSync(art, read(art).replace("</svg>", marker + "</svg>"));
  const file = path.join(output, "midway-special-labels.html");
  preview(source, midway, file);
  return file;
}

test("special labels are escaped and SVG is reconstructed from resolved geometry", t => {
  const file = specialPreview(t);
  const content = read(file);
  assert.match(content, /F4F &lt;em&gt;雪&lt;\/em&gt; &amp; &quot;quotes&quot; &#39;marks&#39;/);
  assert.match(content, /VF &lt;3&gt; &amp; &quot;&#39;雪/);
  assert.match(content, /<path fill="currentColor" d="M13\.0 -0\.3/);
  assert.doesNotMatch(content, /<em>|foreignObject|fixture-marker|<image/);
  saveEvidence(file);
});

test("the local preview supports offline unit lookup on desktop and a touch viewport",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium, devices } = require("playwright");
    const file = specialPreview(t);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());

    for (const [name, options] of [
      ["desktop", { viewport: { width: 1440, height: 1000 } }],
      ["mobile", { ...devices["iPhone 13"], defaultBrowserType: "chromium" }]
    ]) {
      const context = await browser.newContext({ ...options, offline: true });
      try {
        const page = await context.newPage();
        const errors = [];
        const requests = [];
        page.on("pageerror", error => errors.push(error.message));
        page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
        page.on("request", request => requests.push(request.url()));
        const url = pathToFileURL(file).href;
        await page.goto(url);
        assert.equal(await page.locator("[data-unit]").count(), 95);
        assert.equal(await page.getByText("Private designer preview").count(), 1);
        const search = page.getByRole("searchbox", { name: "Find a unit" });
        await search.fill("unknown review unit");
        assert.equal(await page.locator("[data-unit]:visible").count(), 0);
        await search.fill(focusUnit + " us-navy-air");
        assert.equal(await page.getByRole("status").textContent(), "2 matching roster entries");
        const visible = page.locator("[data-unit]:visible");
        assert.equal(await visible.count(), 2);
        const first = visible.first();
        assert.equal(await first.getByRole("heading").textContent(), specialLabel);
        assert.equal(await first.locator("em, image, foreignObject").count(), 0);
        assert.equal(await first.locator(".counter strong").textContent(), specialDesignation);
        assert.match(await first.locator(".facts").textContent(), /us-navy-air.*Yorktown \(yorktown\)/);
        const sample = await first.locator(".counter").evaluate(counter => {
          const css = getComputedStyle(counter);
          const box = counter.querySelector("path").getBBox();
          return { face: css.backgroundColor, ink: css.color, width: box.width, height: box.height };
        });
        assert.equal(sample.face, cssRGB(face));
        assert.equal(sample.ink, cssRGB(ink));
        assert.ok(sample.width > 0 && sample.height > 0);
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
        const trace = first.locator("summary");
        if (name === "mobile") await trace.tap();
        else {
          await trace.focus();
          await trace.press("Enter");
        }
        assert.ok(await first.getByText(midway + ".instance." + focusUnit, { exact: true }).isVisible());

        if (evidence) {
          if (name === "mobile") await page.locator("section[data-roster]:visible").first()
            .evaluate(element => element.scrollIntoView({ block: "start" }));
          else await page.evaluate(() => window.scrollTo(0, 0));
          fs.writeFileSync(path.join(evidence, name + "-offline.png"), await page.screenshot(), { flag: "wx" });
        }
        await search.fill("");
        assert.equal(await page.locator("[data-unit]:visible").count(), 95);
        assert.deepEqual(requests, [url]);
        assert.deepEqual(errors, []);
      } finally {
        await context.close();
      }
    }
  });
