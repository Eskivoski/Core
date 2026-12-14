"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pathToFileURL } = require("node:url");
const { air, midway, source, digests, fixture, edit, copyLibrary } = require("./e11-fixture.cjs");

const chrome = { skip: !process.env.CHROME_BIN, timeout: 180000 };
const roster = {
  [midway]: { groups: [{ id: "yorktown-wildcat-1", count: 12, demoCount: 12 }] },
  [air]: { aircraft: [{ id: "raf-504", base: "hendon" }, { id: "lw-kg76", base: "calais" },
    { id: "raf-trial", from: "raf-504", base: "hendon", designation: "Trial B" }] }
};
const goals = {
  [midway]: { objectives: { fullMinutes: 3, demoMinutes: 1 } },
  [air]: { objectives: { rounds: 3 }, balance: { pointsPerRound: 2 } }
};

function evidence(name, bytes) {
  if (!process.env.E11_OUTPUT) return;
  const dir = fs.realpathSync.native(process.env.E11_OUTPUT);
  for (const root of [source, path.join(__dirname, "..")]) {
    const rel = path.relative(fs.realpathSync.native(root), dir);
    assert.ok(path.isAbsolute(rel) || rel === ".." || rel.startsWith(".." + path.sep),
      "Choose an E11_OUTPUT directory outside Library and Core");
  }
  fs.writeFileSync(path.join(dir, name), bytes, { flag: "wx", mode: 0o600 });
}

async function inspect(page, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.E11_AXE) {
    await page.evaluate(require("axe-core").source);
    const issues = await page.evaluate(async () => (await axe.run()).violations.map(v => v.id));
    assert.deepEqual(issues, [], name);
  }
  if (process.env.E11_OUTPUT) evidence(name + ".png", await page.screenshot({ fullPage: true }));
}

async function session(t) {
  const { root, panels, invoke } = fixture(t);
  const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  async function open(id, width, library = source, tag = id) {
    const file = path.join(root, id + "-" + tag + "-" + width + ".html");
    invoke([library, id, file]);
    if (tag === id && width === 1440) evidence(id + ".html", fs.readFileSync(file));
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
    const button = name => page.getByRole("button", { name, exact: true });
    const download = button("Download proposal");
    const reset = button("Reset all");
    const composition = button("Change roster");
    const objectives = button("Change duration");
    const status = page.getByRole("status");
    assert.ok(await download.isDisabled());
    const act = control => width === 1440 ? control.press("Enter") : control.tap();
    let expectedDownloads = 0;
    async function save(changes, keep = false) {
      assert.ok(await download.isEnabled());
      const [item] = await Promise.all([page.waitForEvent("download"), act(download)]);
      assert.equal(item.suggestedFilename(), id + "-proposal.json");
      const bytes = fs.readFileSync(await item.path());
      const expected = { schemaVersion: 2, scenarioId: id, baseDefinitionSha256: digests[id], ...changes };
      assert.deepEqual(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)), expected);
      if (keep && width === 1440) evidence(item.suggestedFilename(), bytes);
      expectedDownloads++;
    }
    const emit = (key, update) => page.evaluate(([key, update]) => {
      window.probes[key].onChange({ valid: true, changes: {}, errors: [], summary: [], ...update });
    }, [key, update]);
    async function close() {
      assert.equal(downloads.length, expectedDownloads);
      assert.deepEqual(errors, []);
      assert.deepEqual(requests, [url]);
      await page.close();
    }
    return { page, download, reset, composition, objectives, status, act, emit, save, close };
  }
  return { open, root, panels };
}

test("E11 mounts two panels, reviews independent updates and downloads both v2 examples offline", chrome, async t => {
  const { open } = await session(t);
  for (const width of [1440, 390, 320]) {
    for (const id of [midway, air]) {
      const key = id === air ? "air" : "midway";
      const { page, download, reset, composition, objectives, status, act, emit, save, close } = await open(id, width);
      assert.deepEqual(await page.evaluate(() => Object.keys(window.EskivoskiEditorPanels)), [key, "objectives"]);
      assert.ok(await page.evaluate(key => {
        const { model } = window.probes[key];
        return model === window.probes.objectives.model && Object.isFrozen(model) &&
          Object.isFrozen(model.groups) && Object.isFrozen(model.groups[0]) &&
          Object.isFrozen(model.bases[0]) && Object.isFrozen(model.objectives) &&
          !Reflect.set(model.groups[0], "label", "mutated");
      }, key));
      assert.ok(await page.locator("img").evaluate(img => img.complete && img.naturalWidth > 0));
      if (width === 1440) {
        await page.keyboard.press("Tab");
        assert.ok(await page.getByRole("link", { name: "Composition", exact: true })
          .evaluate(a => a === document.activeElement && getComputedStyle(a).outlineStyle !== "none"));
        await page.keyboard.press("Enter");
        await page.keyboard.press("Tab");
        assert.ok(await composition.evaluate(button => button === document.activeElement));
      }
      await act(composition);
      await save(roster[id]);
      await act(objectives);
      assert.match(await status.textContent(), id === air ? /Trial B.*3 rounds/s : /yorktown.*3 min/s);
      await inspect(page, id + "-" + width);
      if (width === 1440) {
        await page.keyboard.press("Tab");
        assert.ok(await download.evaluate(button => button === document.activeElement));
      }
      await save({ ...roster[id], ...goals[id] }, true);
      await emit(key, { valid: false, errors: ["Check the roster before saving."] });
      assert.ok(await download.isDisabled());
      assert.match(await status.textContent(), /Check the roster before saving.*3 (min|rounds)/s);
      assert.doesNotMatch(await status.textContent(), /Trial B|yorktown/);
      if (width === 320) await inspect(page, id + "-error-320");
      await emit(key, {});
      await save(goals[id]);
      await act(composition);
      await emit("objectives", { valid: false, errors: ["Correct the duration."] });
      assert.ok(await download.isDisabled());
      assert.doesNotMatch(await status.textContent(), /3 rounds|3 min/);
      await emit("objectives", {});
      await save(roster[id]);
      await act(objectives);
      await act(reset);
      assert.ok(await download.isDisabled());
      assert.ok(await reset.evaluate(button => button === document.activeElement));
      assert.match(await status.textContent(), /Make a change/);
      assert.deepEqual(await page.evaluate(() => Object.values(window.probes).map(p => p.resets)), [1, 1]);
      assert.equal(await status.locator("li").count(), 0);
      await close();
    }
  }
});

test("E11 replaces complete states, keeps snapshots, and refuses invalid or foreign sections", chrome, async t => {
  const { open } = await session(t);
  for (const id of [midway, air]) {
    const key = id === air ? "air" : "midway";
    const { page, download, emit, save, close, act, composition } = await open(id, 390, source, "updates");
    await act(composition);
    for (const changes of [{ scenarioId: "other" }, goals[id], roster[id === air ? midway : air],
      { groups: [] }, { aircraft: [] }, { groups: [{ ...roster[midway].groups[0], path: "other" }] },
      { aircraft: roster[air].aircraft.slice(0, 2) }, { groups: [{ ...roster[midway].groups[0], count: 13, demoCount: 13 }] }]) {
      await emit(key, { changes });
      assert.ok(await download.isDisabled());
    }
    await act(composition);
    await emit("objectives", { valid: false, errors: ["Check the <b>duration</b>."] });
    assert.equal(await page.locator("#editor-errors b").count(), 0);
    assert.match(await page.locator("#editor-errors").textContent(), /<b>duration<\/b>/);
    for (const update of [{ valid: "true" }, { errors: ["invalid"] }, { summary: [123] },
      { changes: { objectives: { rounds: 0 } } }, { changes: { balance: { pointsPerRound: 2 ** 53 } } },
      { changes: { objectives: { fullMinutes: 1, demoMinutes: 2 } } }, { changes: { schemaVersion: 1 } }]) {
      await emit("objectives", update);
      assert.ok(await download.isDisabled());
    }
    await emit("objectives", {});
    assert.ok(await download.isEnabled());
    if (id === air) {
      const [raf, lw, trial] = roster[air].aircraft;
      for (const aircraft of [[raf], [raf, lw, raf], [lw, raf], [trial, lw],
        [raf, lw, { ...trial, base: "calais" }], [raf, lw, { ...trial, from: "unknown" }]]) {
        await emit(key, { changes: { aircraft } });
        assert.ok(await download.isDisabled());
      }
      const aircraft = [lw, { ...trial, designation: "試験 & B" }];
      await emit(key, { changes: { aircraft } });
      await save({ aircraft });
      await emit(key, {});
      await emit("objectives", { changes: goals[air] });
      await emit("objectives", { changes: { balance: goals[air].balance } });
      await save({ balance: goals[air].balance });
    } else {
      const groups = [{ id: "akagi-val-1", count: 8, demoCount: 12 }, { id: "akagi-val-2", count: 10 }];
      await emit(key, { changes: { groups } });
      await save({ groups });
      await emit(key, {});
    }
    const changes = { objectives: goals[id].objectives };
    await page.evaluate(changes => {
      window.probes.objectives.onChange({ valid: true, changes, errors: [], summary: ["<i>duration</i>"] });
      changes.objectives = { changedAfterUpdate: true };
    }, changes);
    assert.equal(await page.locator("#editor-changes").textContent(), "<i>duration</i>");
    await save(changes);
    await close();
  }
});

test("E11 keeps special labels inert and disables downloads on registration, mount or reset failures", chrome, async t => {
  const { root, open, panels } = await session(t);
  const dir = copyLibrary(root);
  const label = '</script><img src=x onerror="window.injected=true"> & 試'.repeat(5);
  edit(dir, "units/air/hurricane.json", unit => { unit.label = label; });
  const special = await open(air, 320, dir, "special");
  assert.ok((await special.page.locator("#editor-roster").textContent()).includes(label));
  assert.equal(await special.page.locator("img").count(), 1);
  assert.equal(await special.page.evaluate(() => window.injected), undefined);
  await inspect(special.page, "special-320");
  await special.close();
  const script = path.join(panels, "objectives.js");
  for (const [tag, code] of [
    ["registration", "// Missing registration"],
    ["mount", "window.EskivoskiEditorPanels.objectives = () => ({ reset() {} });"],
    ["reset", `window.EskivoskiEditorPanels.objectives = ({onChange}) => {
      onChange({ valid: true, changes: {}, errors: [], summary: [] });
      return { reset() { throw new Error(); } };
    };`]
  ]) {
    fs.writeFileSync(script, code);
    const { status, close, reset, download, composition, act } = await open(air, 390, source, tag);
    await act(composition);
    if (tag === "reset") {
      assert.ok(await download.isEnabled());
      await act(reset);
    }
    assert.ok(await download.isDisabled());
    assert.match(await status.textContent(), /Objectives.*Regenerate/s);
    await close();
  }
});
