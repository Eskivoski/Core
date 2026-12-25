"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { setup, first, second } = require("./fixtures/t06f/session.cjs");
const { instrument, sample } = require("./fixtures/t06f/canvas.cjs");

const output = process.env.B08_OUTPUT;

// Only the organization exchange and the corresponding play / replay views
// are scripted. T06F supplies recovered counters, never rules in the client.
async function exercise(browser, session, width, height, observations) {
  const { data, cookie, live } = session.seats.us;
  const child = live[1].units.find(u => u.parentId).ref.instanceId;
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
  context.setDefaultTimeout(7500);
  const [name, value] = cookie.split("=");
  await context.addCookies([{ name, value, url: session.origin }]);
  const errors = [], sent = [];
  let snapshot, version = 100, revision = 0, response;
  const allowed = (id, actions, to) => ({ id, actions, assignments: ["midway"],
    targets: { merge: [to], reorganize: [to] } });
  const split = allowed(first, ["split"]);
  const move = allowed(first, ["reorganize", "merge"], child);
  const assign = id => allowed(id, ["reassign"]);
  const view = (index, ...units) => {
    const base = data.live[index];
    return { ...base, revision, version: ++version, game: { ...base.game, organization: { units } } };
  };
  context.on("weberror", e => errors.push(e.error().message));
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin === session.origin) {
      if (req.method() === "GET") {
        if (snapshot && url.pathname === session.api + "/estado") return route.fulfill({ json: snapshot });
        if (snapshot && url.pathname === session.api + "/repeticion") return route.fulfill({ json: data.replay });
        if (url.pathname !== "/pilot/game.js") return route.continue();
        const js = await route.fetch();
        return route.fulfill({ response: js, body: instrument(await js.text()) });
      }
      if (req.method() === "POST" && url.pathname === session.api + "/orden" && response) {
        const { status, next, hold } = response;
        response = null;
        sent.push({ body: req.postDataJSON(), headers: req.headers(), scenario: url.searchParams.get("scenarioId") });
        await hold;
        if (status !== 409) revision++;
        snapshot = next();
        return route.fulfill({ status, json: snapshot });
      }
    }
    errors.push(req.method() + " " + url.pathname);
    return route.abort();
  });
  const page = await context.newPage();
  const el = id => page.locator("#" + id);
  const row = id => page.locator('#fleet button[data-key="' + id + '"]');
  const open = page.locator('#actions [data-key="organization"]');
  const activate = locator => touch ? locator.tap() : locator.press("Enter");
  const button = el("organization-submit");
  const dialog = el("organization");
  const action = el("organization-action");
  const count = el("organization-count");
  const target = el("organization-target");
  const result = el("organization-result");
  const reviewRegion = el("organization-review");
  const feedback = el("feedback");
  const selected = id => page.locator('#fleet [aria-pressed=true][data-key="' + id + '"]').waitFor();
  const wait = async () => {
    await el("game-area").waitFor();
    await page.waitForFunction(v => window.t06f?.().version === v, snapshot.version);
  };
  const capture = async label => {
    if (output) await page.screenshot({ scale: "css", path: path.join(output, width + "-" + label + ".png") });
    assert.deepEqual(errors, []);
  };
  async function paintedView(id, frame = null) {
    // The surviving ID and assignment can already match before a merge is
    // painted. T06F creates a fresh card array on every renderMap call.
    const previous = await page.evaluateHandle(() => window.t06f().cards);
    try {
      await page.waitForFunction(({ previous, version, frame, id }) => {
        const view = window.t06f();
        return view.cards !== previous && view.version === version && view.frame === frame &&
          view.cards.some(card => card.id === id);
      }, { previous, version: snapshot.version, frame, id }, { polling: "raf", timeout: 2000 });
    } finally {
      await previous.dispose();
    }
    return page.evaluate(sample);
  }

  async function chart(label, id, part, assignment, frame = null) {
    await selected(id);
    const code = assignment === "Yorktown" ? "CV-5" : assignment;
    await row(id).locator(".counter-assignment").filter({ hasText: code }).waitFor();
    const view = await paintedView(id, frame);
    assert.equal(view.version, snapshot.version);
    assert.equal(view.frame, frame);
    const card = view.cards.find(c => c.id === id);
    const texts = card.lines.map(l => l.text);
    assert.deepEqual(texts, ["VF-3", part, assignment].filter(Boolean));
    const [title, fraction] = card.lines;
    if (part) {
      assert.equal(title.y, fraction.y);
      assert.equal(fraction.align, "right");
      assert.ok(fraction.left > title.right && fraction.top >= card.y + 4);
    }
    assert.match(view.detail, /Origin: Yorktown/);
    assert.equal(view.rows.find(r => r.id === second).part, "");
    assert.equal(view.rows.find(r => r.id === id).part, part);
    assert.equal(view.rows.find(r => r.id === id).base, code);
    assert.deepEqual(view.selected, [id]);
    observations.push({ width, label, zoom: view.zoom, card, detail: view.detail });
    if (output) await page.locator(".map-shell").screenshot({ scale: "css",
      path: path.join(output, width + "-" + label + ".png") });
    return card;
  }
  async function review(key, amount) {
    await activate(open);
    await action.selectOption(key);
    if (amount) await count.fill(String(amount));
    await activate(button);
    assert.ok(await reviewRegion.isVisible());
    assert.equal(await button.innerText(), "Confirm order");
  }
  async function confirm(cmd, next, status = 200, delayed = false) {
    const index = sent.length;
    const before = snapshot;
    let resume;
    response = { status, next, hold: delayed && new Promise(resolve => { resume = resolve; }) };
    await activate(button);
    if (delayed) {
      await page.getByText("Awaiting confirmation…").waitFor();
      assert.equal(await el("actions").evaluate(n => n.inert), true);
      assert.equal(await el("selection-title").locator(".counter-assignment").innerText(), "CV-5");
      await capture("waiting");
      resume();
    }
    const label = status === 409 ? "The game state changed" : status === 422 ? "This order is unavailable" :
      delayed ? "Request accepted" : "Order accepted";
    await feedback.filter({ hasText: label }).waitFor();
    assert.equal(sent.length, index + 1);
    const { body, headers, scenario } = sent[index];
    assert.deepEqual(body.cmd, { kind: "organization", ...cmd });
    assert.deepEqual([body.epoch, body.revision, body.side, body.roomId, body.scenarioId, scenario],
      [before.epoch, before.revision, "us", before.roomId, before.scenario.id, before.scenario.id]);
    assert.match(body.id, /^[a-f0-9-]{36}$/);
    assert.equal(headers["x-midway"], "1");
    assert.ok(headers["x-midway-view"]);
  }
  try {
    await page.goto(session.url);
    await activate(row(first));
    assert.equal(await open.count(), 0, "Unmodified Core setup has no organization actions");
    snapshot = view(0, { ...move, targets: { merge: [], reorganize: ["missing", first] } },
      { ...assign(second), assignments: [] });
    await page.reload();
    await wait();
    await activate(row(first));
    assert.equal(await open.count(), 0);
    await activate(row(second));
    assert.equal(await open.count(), 0);
    snapshot = view(0, split);
    await wait();
    await activate(row(first));
    for (let i = 0; i < 4; i++) await activate(el("zoom-in"));
    await activate(el("map-center"));
    for (let i = 4; i < (touch ? 7 : 6); i++) await activate(el("zoom-in"));

    for (const language of ["es", "de", "zh-CN", "pt-BR", "en"]) {
      await el("language").selectOption(language);
      await activate(open);
      assert.deepEqual(await action.locator("option").allTextContents(),
        [{ es: "Dividir", de: "Teilen", "zh-CN": "拆分", "pt-BR": "Dividir", en: "Split" }[language]]);
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth &&
        [...d.querySelectorAll("input,select,button")].every(e => !e.offsetWidth || e.offsetHeight >= 44)));
      if (language === "es") await capture("edit-es");
      if (language === "en") {
        const ratios = await dialog.evaluate(d => {
          function luminance(color) {
            return color.match(/\d+/g).reduce((sum, channel, i) => {
              const x = channel / 255;
              return sum + [0.2126, 0.7152, 0.0722][i] *
                (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
            }, 0);
          }
          return [d, ...d.querySelectorAll("input,select,button,.unit-counter")]
            .filter(e => e.offsetWidth).map(e => {
              const style = getComputedStyle(e);
              const a = luminance(style.color), b = luminance(style.backgroundColor);
              return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
            });
        });
        assert.ok(Math.min(...ratios) >= 4.5);
        observations.push({ width, label: "editor", ratios });
      }
      await activate(button);
      assert.deepEqual(await result.getByRole("columnheader").allTextContents(), {
        es: ["Ficha actual", "Antes", "Después"],
        de: ["Aktueller Spielstein", "Vorher", "Nachher"],
        "zh-CN": ["当前棋子", "调整前", "调整后"],
        "pt-BR": ["Ficha atual", "Antes", "Depois"],
        en: ["Current counter", "Before", "After"]
      }[language]);
      assert.ok(await reviewRegion.evaluate(n => n === document.activeElement));
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
      await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.ok(await open.evaluate(n => n === document.activeElement));
    }
    await activate(open);
    assert.equal(await action.evaluate(n => n === document.activeElement), true);
    if (!touch) {
      await page.keyboard.press("Tab");
      assert.equal(await count.evaluate(n => n === document.activeElement), true);
    }
    for (const n of ["", "0", "1.5", "13"]) {
      await count.fill(n);
      await activate(button);
      assert.equal(await count.evaluate(n => n.validity.valid), false);
      assert.equal(await el("organization-review").isVisible(), false);
    }
    await count.fill("6");
    await activate(button);
    await activate(el("organization-edit"));
    assert.equal(await count.inputValue(), "6");
    await activate(button);
    snapshot = view(0, split);
    await wait();
    assert.deepEqual(await result.getByRole("cell").allTextContents(), ["13", "7", "—", "6", "13", "13"]);
    assert.equal(await result.locator(".unit-counter").count(), 1);
    assert.equal(await result.locator(".counter-part").count(), 0);
    const tree = await reviewRegion.ariaSnapshot();
    assert.match(tree, /region "Split"[\s\S]*table "Aircraft strength"[\s\S]*rowheader "New part"[\s\S]*rowheader "Unit total"/);
    if (output) {
      await page.evaluate(require("axe-core").source);
      const violations = await reviewRegion.evaluate(async node => (await axe.run(node, {
        runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }
      })).violations.map(issue => issue.id));
      assert.deepEqual(violations, []);
      observations.push({ width, label: "review", tree, violations });
    }
    await capture("review");
    revision++;
    snapshot = view(0, split);
    await dialog.waitFor({ state: "hidden" });
    assert.equal(sent.length, 0);
    const detach = { action: "split", from: first, count: 6 };
    await review("split", 6);
    await confirm(detach, () => { revision++; return view(0, split); }, 409);
    await review("split", 6);
    await confirm(detach, () => view(0, split), 422);
    await review("split", 6);
    await confirm(detach, () => view(1, assign(child)));
    const normal = await chart("split", child, "2/2", "Yorktown");
    await activate(el("map-contrast"));
    assert.deepEqual(await chart("contrast", child, "2/2", "Yorktown"), normal);
    await activate(el("map-contrast"));
    for (let i = 0; i < 4; i++) await activate(el("zoom-out"));
    assert.equal(await row(child).locator(".counter-part").innerText(), "2/2");
    for (let i = 0; i < 4; i++) await activate(el("zoom-in"));
    assert.deepEqual(await chart("restored", child, "2/2", "Yorktown"), normal);
    await review("reassign");
    assert.deepEqual(await result.locator("dt,dd").allTextContents(),
      ["Historical origin", "Yorktown", "Effective base", "Yorktown", "Requested destination", "Midway"]);
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
    await capture("reassign-review");
    await confirm({ action: "reassign", from: child, assignmentId: "midway" }, () => view(2), 200, true);
    await chart("pending", child, "2/2", "Yorktown");
    await page.reload();
    await selected(child);
    assert.equal(await open.count(), 0);
    for (let i = 0; i < 4; i++) await activate(el("zoom-in"));
    await activate(el("map-center"));
    for (let i = 4; i < (touch ? 7 : 6); i++) await activate(el("zoom-in"));
    snapshot = view(3, assign(first));
    await wait();
    await chart("confirmed", child, "2/2", "Midway");
    await activate(row(first));
    await review("reassign");
    await confirm({ action: "reassign", from: first, assignmentId: "midway" }, () => view(4, move));
    await review("reorganize", 1);
    assert.equal(await target.inputValue(), child);
    assert.deepEqual(await result.locator(".counter-part").allTextContents(), ["1/2", "2/2"]);
    assert.deepEqual(await result.getByRole("cell").allTextContents(), ["7", "6", "6", "7", "13", "13"]);
    // Keep the command revision but update the destination's count to model
    // a casualty in a newer view. The open review must close without a POST.
    snapshot = view(4, move);
    snapshot.game.flights = { ...snapshot.game.flights,
      [child]: { ...snapshot.game.flights[child], count: 5 } };
    await dialog.waitFor({ state: "hidden" });
    assert.equal(sent.length, 5);
    await review("reorganize", 1);
    assert.deepEqual(await result.getByRole("cell").allTextContents(), ["7", "6", "5", "6", "12", "12"]);
    await capture("reorganize-after-loss");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    snapshot = view(4, move);
    await wait();
    await review("reorganize", 1);
    await capture("reorganize");
    await confirm({ action: "reorganize", from: first, to: child, count: 1 }, () => view(5, move));
    await selected(first);
    await review("merge");
    assert.deepEqual(await result.getByRole("cell").allTextContents(), ["7", "0Removed", "6", "13", "13", "13"]);
    assert.match(await result.getByRole("rowheader").nth(1).innerText(), /Surviving part/);
    assert.ok(await result.evaluate(node => [...node.querySelectorAll("thead th:not(:first-child), td small")]
      .every(label => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length === 1;
      })));
    assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth));
    await capture("merge-review");
    await confirm({ action: "merge", from: first, to: child }, () => {
      const merged = view(5);
      const { [first]: survivor, [child]: retired, ...others } = merged.game.flights;
      const { part, ...counter } = survivor.counter;
      const count = survivor.count + retired.count;
      merged.game.flights = { ...others, [first]: { ...survivor, count, initial: count, counter,
        elements: survivor.elements.map(element => ({ ...element, count })) } };
      return merged;
    });
    await chart("reunited", first, "", "Midway");
    assert.equal(await row(child).count(), 0);
    // A selected part on the ground uses the actual base anchor. A live
    // update that removes it must invalidate the review, even without a POST.
    snapshot = view(1, allowed(child, ["merge"], first));
    snapshot.game.phase = "setup";
    snapshot.game.flights = { ...snapshot.game.flights,
      [first]: { ...snapshot.game.flights[first], state: "ready", elements: [] },
      [child]: { ...snapshot.game.flights[child], state: "ready", elements: [] } };
    await wait();
    await activate(el("map-center"));
    await activate(row(child));
    await chart("parked", child, "2/2", "Yorktown");
    const pick = async key => {
      const card = (await paintedView(key)).cards.find(c => c.id === key);
      const position = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
      if (touch) await el("map").tap({ position });
      else await el("map").click({ position });
      await selected(key);
    };
    await pick(first);
    await pick(child);
    await review("merge");
    snapshot = view(0, split);
    await dialog.waitFor({ state: "hidden" });
    await page.locator("#fleet [aria-pressed=true]").waitFor({ state: "detached" });
    await activate(row(first));
    await activate(el("map-center"));
    snapshot = { ...data.end, version: ++version, game: { ...data.end.game, organization: { units: [assign(child)] } } };
    await el("replay-toggle").waitFor();
    await activate(el("replay-toggle"));
    await el("replay-position").waitFor();
    await el("replay-position").press("ArrowRight");
    await activate(row(child));
    assert.equal(await open.count(), 0);
    await chart("replay", child, "2/2", "Yorktown", 1);
    await activate(el("replay-toggle"));
    await el("replay-controls").waitFor({ state: "hidden" });
    assert.equal(await open.count(), 0);
    assert.equal(await reviewRegion.isVisible(), false);
    assert.equal(sent.length, 7);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}

test("B08 Midway organization orders use the live room contract and keep replay read-only",
  { skip: !process.env.CHROME_BIN }, async t => {
    const session = await setup(t, { legacyPresentation: true });
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const observations = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[390, 844], [1440, 900], [320, 740], [720, 900]]) {
      await t.test(String(width), () => exercise(browser, session, width, height, observations));
    }
    if (output) fs.writeFileSync(path.join(output, "observations.json"),
      JSON.stringify({ browser: browser.version(), sha256: session.sha256, observations }, null, 2));
  });
