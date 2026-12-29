"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { copyMidwayContent, temporary } = require("./scenario-fixture.cjs");
const { createLab, host } = require("./fixtures/t06g/server.cjs");

const output = process.env.T06G_OUTPUT;
const id = unit => unit.ref.instanceId;
const family = (units, entry) => units.filter(u => u.counter.entryId === entry);
const fraction = c => c.part ? c.part.index + "/" + c.part.total : "";
const sorted = elements => [...elements].sort();

async function visit(t, browser, link, width, evidence) {
  const touch = width < 600;
  const context = await browser.newContext({
    viewport: { width, height: touch ? 844 : 900 }, isMobile: touch, hasTouch: touch,
    deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block"
  });
  t.after(() => context.close());
  context.setDefaultTimeout(12000);
  const errors = [];
  context.on("weberror", e => errors.push(e.error().message));
  await context.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== new URL(link).origin) {
      errors.push("External request");
      return route.abort();
    }
    return route.continue();
  });
  const page = await context.newPage();
  const el = selector => page.locator(selector);
  const row = value => el('#roster [data-id="' + value + '"]');
  const activate = locator => touch ? locator.tap() : locator.press("Enter");
  async function ready() {
    assert.deepEqual(errors, [], "Midway startup must complete before the roster loads");
    await el("#roster button").first().waitFor();
    assert.deepEqual(errors, []);
    assert.ok(await el("#error").isHidden());
  }
  await page.goto(link);
  await ready();

  // Exercise the HTTP boundary from the actual origin, including attempts
  // a well-behaved menu would never offer.
  async function api(data, status = 200) {
    const result = await page.evaluate(async data => {
      const r = await fetch(data ? "/orders" : "/view", {
        method: data ? "POST" : "GET",
        headers: { Authorization: "Bearer " + location.hash.slice(1), "Content-Type": "application/json" },
        body: JSON.stringify(data)
      });
      return { status: r.status, body: await r.json() };
    }, data);
    assert.equal(result.status, status);
    return result.body;
  }

  async function submit(kind, elements = []) {
    if (touch) await el("#action").selectOption(kind);
    else {
      await el("#action").press("Home");
      const index = await el("#action").evaluate((select, kind) => [...select.options].findIndex(o => o.value === kind), kind);
      assert.ok(index >= 0);
      for (let i = 0; i < index; i++) await el("#action").press("ArrowDown");
    }
    assert.equal(await el("#action").inputValue(), kind);
    if (elements.length) assert.ok(await el("#send").isDisabled());
    for (const element of elements) {
      const input = el('input[value="' + element + '"]');
      if (touch) await input.tap();
      else await input.press("Space");
      assert.ok(await input.isChecked());
    }
    assert.ok(await el("#send").isEnabled());
    const response = page.waitForResponse(r => r.url().endsWith("/orders"));
    await activate(el("#send"));
    const r = await response;
    const { admitted, view } = await r.json();
    assert.equal(admitted, true);
    await page.waitForFunction(() => !document.querySelector("main").inert);
    const request = r.request().postDataJSON();
    assert.equal(request.order.kind, kind);
    if (elements.length) assert.deepEqual(sorted(request.order.elements), sorted(elements));
    return { view, request };
  }

  async function capture(label, view, index = null) {
    const units = index === null ? view.units : view.frames[index].units;
    const painted = await page.evaluate(() => ({
      width: document.documentElement.scrollWidth,
      rows: [...document.querySelectorAll("#roster button")].map(b => ({
        id: b.dataset.id, label: b.ariaLabel, selected: b.ariaPressed === "true"
      }))
    }));
    assert.deepEqual(errors, []);
    assert.ok(painted.width <= width, "Page overflows horizontally");
    assert.equal(await el("#frame option").count(), view.frames.length + 1);
    assert.equal(await el("#frame").inputValue(), index === null ? "" : String(index));
    assert.equal(await el("form").isHidden(), index !== null || Boolean(view.pending));
    assert.deepEqual(painted.rows.map(r => r.id), units.map(id));
    const base = key => view.bases.find(b => b.id === key).name;
    for (const unit of units) {
      const c = unit.counter, part = fraction(c), home = base(c.assignmentId);
      const item = painted.rows.find(r => r.id === id(unit));
      assert.ok(item.label.startsWith(c.designation + (part ? "  " + part : "") + " · "));
      assert.ok(item.label.includes("Assignment: " + home));
      if (item.selected) {
        assert.equal(await el("#origin").innerText(), base(c.originId));
        assert.equal(await el("#assignment").innerText(), home);
        assert.ok((await el("#identity").textContent()).includes(id(unit)));
      }
    }
    if (output) {
      const file = width + "-" + view.player + "-" + label;
      await page.screenshot({ fullPage: true, scale: "css", path: path.join(output, file + ".png") });
      evidence.push({ file, index, units, ...painted });
    }
    return painted;
  }

  async function history(view, index) {
    await el("#frame").selectOption(index === null ? "" : String(index));
    const label = index === null ? "live" : "frame-" + (index + 1);
    await capture(label, view, index);
  }

  return { page, el, api, submit, capture, history, activate, row,
    select: value => activate(row(value)),
    reload: async () => { await page.reload(); await ready(); } };
}

async function exercise(t, browser, width, entry, numbers, evidence) {
  // Hold the private timer callbacks until the browser has inspected each
  // pending state, even on slow machines. No confirmation route exists.
  const confirmations = [];
  const directory = temporary(t);
  const content = copyMidwayContent(path.join(directory, "legacy-presentation"), process.env.M04_LIBRARY_DIR || undefined);
  const saves = path.join(directory, "saves");
  fs.mkdirSync(saves);
  const { server, links } = createLab(saves, callback => { confirmations.push(callback); }, content);
  server.listen(0, host);
  await once(server, "listening");
  t.after(() => server.close());
  const ada = await visit(t, browser, links().ada, width, evidence);
  const bea = await visit(t, browser, links().bea, width, evidence);
  const opening = await ada.api(), other = await bea.api();
  const source = opening.units.find(u => id(u) === entry);
  const independent = opening.units.filter(u => u !== source);
  const moving = numbers.map(n => source.elements[n - 1]);
  if (width < 600) await ada.select(entry);
  else {
    const tabOrder = ["#frame", "#roster button:first-child", "#roster button:nth-child(2)"];
    for (const selector of tabOrder) {
      await ada.page.keyboard.press("Tab");
      assert.ok(await ada.el(selector).evaluate(node => document.activeElement === node), selector);
    }
    await ada.page.keyboard.press("Enter");
    assert.equal(await ada.el("#entry").textContent(), id(opening.units[1]));
    await ada.page.keyboard.press("Shift+Tab");
    await ada.page.keyboard.press("Enter");
    assert.equal(await ada.el("#entry").textContent(), entry);
  }
  await ada.capture("opening", opening);
  const { view: split, request } = await ada.submit("split", moving);
  const [parent, child] = family(split.units, entry);
  assert.deepEqual(parent.ref, source.ref);
  assert.equal(child.parentId, entry);
  assert.notEqual(id(child), entry);
  assert.deepEqual(child.elements, moving);
  assert.deepEqual(parent.elements, source.elements.filter(e => !moving.includes(e)));
  assert.deepEqual([fraction(parent.counter), fraction(child.counter)], ["1/2", "2/2"]);
  const selected = await ada.capture("split", split);
  assert.equal(selected.rows.find(r => r.selected).id, id(child));
  assert.deepEqual(await bea.api(), other);
  await bea.api(request, 422);
  assert.deepEqual(await ada.api(request), { admitted: false, view: split });
  await ada.api({ ...request, order: { ...request.order, elements: [parent.elements[0]] } }, 409);
  assert.deepEqual(await ada.api(), split);

  const rival = other.units[0];
  const { view: japanese } = await bea.submit("split", rival.elements.slice(1, 4));
  assert.equal(japanese.frames.length, 2);
  assert.deepEqual(await ada.api(), split);
  await bea.capture("split", japanese);
  await ada.api({ ...request, requestId: "foreign", revision: 1,
    order: { kind: "merge", from: parent.ref, to: rival.ref } }, 422);

  const { view: pending, request: change } = await ada.submit("reassign");
  assert.equal(change.order.assignmentId, "midway");
  assert.deepEqual(change.order.from, child.ref);
  assert.deepEqual(pending.pending, change);
  assert.deepEqual(pending.units, split.units);
  assert.deepEqual(pending.frames, split.frames);
  await ada.reload();
  assert.deepEqual(await ada.api(), pending);
  assert.deepEqual(await ada.api(change), { admitted: false, view: pending });
  assert.deepEqual((await ada.capture("pending", pending)).rows, selected.rows);
  assert.equal(confirmations.length, 1);
  confirmations.shift()();
  await ada.el("#status").getByText(/Assignment confirmed/).waitFor();
  const confirmed = await ada.api();
  assert.equal(confirmed.pending, null);
  const [unchanged, assigned] = family(confirmed.units, entry);
  assert.deepEqual(unchanged, parent);
  assert.deepEqual(assigned, { ...child, counter: { ...child.counter, assignmentId: "midway" } });
  assert.deepEqual(await ada.api(change), { admitted: false, view: confirmed });
  await ada.api({ requestId: "incompatible", revision: 2,
    order: { kind: "merge", from: parent.ref, to: child.ref } }, 422);
  await ada.capture("confirmed", confirmed);
  assert.deepEqual(await ada.api(), confirmed);
  await ada.select(entry);
  const second = await ada.submit("reassign");
  assert.deepEqual(second.request.order.from, parent.ref);
  assert.equal(confirmations.length, 1);
  confirmations.shift()();
  await ada.el("#status").getByText(/Assignment confirmed/).waitFor();
  const both = await ada.api();
  assert.ok(family(both.units, entry).every(u => u.counter.assignmentId === "midway"));
  await ada.capture("both", both);
  const transfer = [parent.elements.at(-1)];
  const { view: reorganized } = await ada.submit("reorganize", transfer);
  const [reduced, expanded] = family(reorganized.units, entry);
  assert.deepEqual(reduced.elements, parent.elements.slice(0, -1));
  assert.deepEqual(expanded.elements, [...moving, ...transfer]);
  await ada.capture("reorganized", reorganized);
  await ada.select(entry);
  const { view: reunited } = await ada.submit("merge");
  const [survivor] = family(reunited.units, entry);
  assert.deepEqual(survivor.ref, child.ref);
  assert.equal(survivor.parentId, entry);
  assert.equal(survivor.counter.originId, "yorktown");
  assert.equal(survivor.counter.assignmentId, "midway");
  assert.equal(survivor.counter.part, undefined);
  assert.deepEqual(sorted(survivor.elements), sorted(source.elements));
  assert.deepEqual(reunited.units.filter(u => u !== survivor), independent);
  await ada.activate(ada.el("summary"));
  await ada.capture("reunited", reunited);

  for (const seat of [ada, bea]) await seat.reload();
  assert.deepEqual(await ada.api(request), { admitted: false, view: reunited });
  assert.deepEqual(await ada.api(), reunited);
  assert.deepEqual(await bea.api(), japanese);
  const expected = views => views.map(v => ({ time: 0, units: v.units }));
  assert.deepEqual(reunited.frames, expected([opening, split, confirmed, both, reorganized, reunited]));
  assert.deepEqual(japanese.frames, expected([other, japanese]));
  assert.doesNotMatch(JSON.stringify(reunited), /akagi|A6M2|jp-navy-air/);
  assert.doesNotMatch(JSON.stringify(japanese), /yorktown|wildcat|VF-3/);
  for (const index of [5, 4, 3, 2, 1, 0, null]) await ada.history(reunited, index);
  for (const index of [0, 1, null]) await bea.history(japanese, index);
}

test("T06G participant-selected partitions, confirmation, reunion and private history",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const evidence = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    await t.test("keyboard, first Yorktown entry", t =>
      exercise(t, browser, 1440, "yorktown-wildcat-1", [2, 4, 7, 11], evidence));
    await t.test("emulated touch, independent second entry", t =>
      exercise(t, browser, 390, "yorktown-wildcat-2", [1, 3, 6, 8, 12], evidence));
    if (output) fs.writeFileSync(path.join(output, "observations.json"),
      JSON.stringify({ chrome: browser.version(), evidence }, null, 2));
  });
