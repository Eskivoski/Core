"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("playwright");
const axe = require("axe-core");

const scenarioId = "battle-of-britain-1940";
const query = "?scenarioId=" + scenarioId;
const root = "/pilot/britain";
const lobby = root + "/" + query;
const create = "[data-historical-create]";
const unit = "[data-unit-id]";
const sector = "[data-sector-id]";
const confirm = "[data-historical-confirm]";
const result = "[data-historical-result]";

async function setup(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.diagnostic(browser.version());
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  return async (width, locale = "en") => {
    const mobile = width < 600;
    const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 900 },
      isMobile: mobile, hasTouch: mobile, locale, serviceWorkers: "block" });
    page.setDefaultTimeout(9000);
    page.on("pageerror", error => errors.push(error.message));
    return page;
  };
}

async function capture(page, name, audit = true) {
  await page.evaluate(() => Promise.all(Array.from(document.images, image => image.decode())));
  const layout = await page.evaluate(() => {
    const pins = [...document.querySelectorAll(".pin")].map(node => node.getBoundingClientRect());
    const surface = document.querySelector(".surface")?.getBoundingClientRect();
    const button = document.querySelector("[data-historical-confirm]");
    return {
      fits: document.documentElement.scrollWidth <= innerWidth,
      inside: pins.every(rect => rect.left >= surface.left + 7 && rect.top >= surface.top + 7 &&
        rect.bottom <= surface.bottom - 7 && rect.right <= surface.right - 7),
      readable: !button || getComputedStyle(button).color !== getComputedStyle(button).backgroundColor,
      tap: [...document.querySelectorAll("button, a[href], select")].filter(n => n.offsetWidth)
        .every(n => n.offsetWidth >= 44 && n.offsetHeight >= 44),
      collisions: pins.some((a, i) => pins.slice(i + 1).some(b =>
        a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom)),
      stored: Object.keys(localStorage).filter(key => key !== "midway-language").length + sessionStorage.length,
      fonts: [...document.querySelectorAll(".choices, .summary, .band h2, .pin")]
        .every(n => getComputedStyle(n).fontFamily.startsWith("Arial"))
    };
  });
  assert.deepEqual(layout, { fits: true, inside: true, readable: true, tap: true,
    collisions: false, stored: 0, fonts: true }, name);
  if (process.env.H04_OUTPUT) {
    fs.mkdirSync(process.env.H04_OUTPUT, { recursive: true });
    await page.screenshot({ fullPage: true, path: path.join(process.env.H04_OUTPUT, name + ".png") });
  }
  if (audit) {
    await page.evaluate(axe.source);
    const violations = await page.evaluate(async () => (await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }
    })).violations.map(v => [v.id, v.nodes.map(n => [n.target, n.failureSummary])]));
    assert.deepEqual(violations, [], name);
  }
}

async function keyboard(page, selector) {
  const target = page.locator(selector).first();
  await target.waitFor();
  for (let i = 0; i < 30; i++) {
    if (await target.evaluate(node => document.activeElement === node)) return page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
  }
  assert.fail("Unreachable by Tab: " + selector);
}

async function empty(page) {
  assert.equal(await page.innerHTML("#view"), "");
  assert.equal(await page.textContent("#announcement"), "");
}

async function checkCounter(page, zoom, designation, label, base) {
  const marker = page.locator('.pin.group[aria-pressed="true"]');
  assert.equal(await marker.getAttribute("aria-label"), [designation, label, base].join(" · "));
  assert.equal(await page.getAttribute(".surface", "data-zoom"), String(zoom));
  assert.equal(await page.locator(unit + '[aria-pressed="true"] strong').innerText(), designation);
  const choice = page.locator(unit + '[aria-pressed="true"]');
  assert.deepEqual(await choice.locator(".counter span").allTextContents(), [designation, base]);
  assert.ok((await choice.innerText()).includes(label));
  const actual = await marker.evaluate(pin => {
    const face = pin.querySelector(".counter");
    const reference = document.querySelector('.choices [aria-pressed="true"] .counter');
    const panel = reference.getBoundingClientRect();
    const style = getComputedStyle(face);
    const rect = face.getBoundingClientRect();
    const viewport = document.querySelector(".viewport").getBoundingClientRect();
    const parts = [...face.children].filter(child => child.offsetHeight);
    const boxes = parts.map(child => child.getBoundingClientRect());
    const image = face.querySelector("img").getBoundingClientRect();
    return {
      parts: parts.map(child => child.tagName === "IMG" ? "image" : child.textContent),
      panelSize: [panel.width, panel.height],
      profile: style.backgroundColor === getComputedStyle(reference).backgroundColor &&
        style.color === getComputedStyle(reference).color &&
        parts.every(child => getComputedStyle(child).color === style.color),
      intact: pin.childElementCount === 1 && getComputedStyle(pin).boxShadow === "none" &&
        getComputedStyle(pin).borderWidth === "0px" && style.borderWidth === "0px" &&
        rect.left >= viewport.left && rect.right <= viewport.right &&
        rect.top >= viewport.top && rect.bottom <= viewport.bottom &&
        boxes.every((box, i) => box.left >= rect.left && box.top >= rect.top && box.right <= rect.right &&
          box.bottom <= rect.bottom && (!i || box.top >= boxes[i - 1].bottom)),
      centered: Math.abs(image.left + image.right - rect.left - rect.right) < 2 &&
        Math.abs(image.top + image.bottom - rect.top - rect.bottom) < 2
    };
  });
  assert.deepEqual(actual, { parts: zoom === 1 ? ["image"] : [designation, "image", base],
    panelSize: [46, 42], profile: true, intact: true, centered: true }, designation + " at " + zoom + "x");
}

async function checkLog(page) {
  const entries = page.locator(".entry");
  await entries.first().waitFor();
  for (const row of await entries.all()) {
    assert.match(await row.locator("span").first().textContent(), /^Luftwaffe · KG 76 → (London|Kent)$/);
    assert.match(await row.locator("span").last().textContent(), /^RAF · 504 Sqn → (London|Kent)$/);
  }
  assert.doesNotMatch(await page.innerHTML(".history"), /lw-kg76|raf-504/i);
}

if (process.env.H04_JOINT === "1") test("H04 plays and recovers the published historical pilot", { timeout: 90000 }, async t => {
  const { localServer, midway, library } = require("./scenario-fixture.cjs");
  const p = await localServer(t, { prepare({ root: dir, users, host, store }) {
    const players = { raf: "supabase:" + users["host@example.test"], lw: "supabase:" + users["one@example.test"] };
    host.subscriptions[scenarioId] = host.subscriptions[midway];
    store.accounts[players.lw] = { enabled: true, subscriptions: { [scenarioId]: host.subscriptions[midway] } };
    const catalogFile = path.join(dir, "catalog.json");
    const file = path.join(dir, "players.json");
    fs.writeFileSync(file, JSON.stringify(players));
    fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: library },
      { id: scenarioId, launchBase: "britain/", libraryDir: library }]));
    return { catalogFile, settings: { HISTORICAL_PILOT_PLAYERS_FILE: file } };
  } });
  const visit = await setup(t);
  const lw = await visit(1440);
  const raf = await visit(390, "es");
  for (const [page, name] of [[lw, "one"], [raf, "host"]]) {
    const [key, value] = (await p.login(name)).split("=");
    await page.context().addCookies([{ name: key, value, url: p.origin }]);
    await page.goto(p.origin + lobby);
    await page.waitForSelector(create);
  }
  await capture(lw, "01-lobby");
  await keyboard(lw, create);
  await lw.waitForSelector(unit);
  const roomPath = lw.url().slice(p.origin.length);
  assert.match(roomPath, /^\/pilot\/britain\/partida\/[a-f0-9]{24}\?scenarioId=battle-of-britain-1940$/);
  await keyboard(lw, unit);
  for (const level of [1, 2, 3]) {
    if (level > 1) await lw.click('[data-focus="in"]');
    await checkCounter(lw, level, "KG 76", "Do 17", "Calais");
    await capture(lw, "02-1440-" + level + "x");
  }
  await lw.click('[data-focus="out"]');
  await lw.click('[data-focus="out"]');
  await keyboard(lw, sector);
  await capture(lw, "02-1440-selected");
  await keyboard(lw, confirm);
  await lw.waitForSelector(confirm, { state: "detached" });
  assert.equal(await lw.evaluate(() => document.activeElement.dataset.focus), "turn");
  assert.doesNotMatch(await lw.content(), /504 Sqn|raf-504|Hendon|Hurricane/);
  assert.equal(await lw.locator(".entry").count(), 0);
  await raf.click("#refresh");
  await raf.tap(".saved a");
  await raf.waitForSelector(unit);
  assert.doesNotMatch(await raf.content(), /KG 76|lw-kg76|Calais|Do 17/);
  assert.equal(await raf.locator(".entry").count(), 0);
  await capture(raf, "03-390-pending");
  for (const page of [lw, raf]) await page.goto("about:blank");
  await p.stop();
  await p.start();
  for (const page of [lw, raf]) await page.goto(p.origin + roomPath);
  await raf.tap(".pin.group");
  await raf.tap(".pin.sector");
  await raf.tap("#contrast");
  await raf.selectOption("#language", "es");
  const british = ["504 Sqn", "Hurricane", "Hendon"];
  await checkCounter(raf, 1, ...british);
  await capture(raf, "04-390-contrast");
  await raf.getByRole("button", { name: "Acercar" }).tap();
  await checkCounter(raf, 2, ...british);
  await capture(raf, "05-390-zoom");
  await raf.getByRole("button", { name: "Acercar" }).tap();
  await checkCounter(raf, 3, ...british);
  await capture(raf, "05-390-detail");
  await raf.setViewportSize({ width: 320, height: 700 });
  await raf.tap('[data-focus="out"]');
  await checkCounter(raf, 2, ...british);
  await capture(raf, "05-320-zoom");
  await raf.tap('[data-focus="in"]');
  await checkCounter(raf, 3, ...british);
  assert.equal(await raf.textContent(".summary"), "504 Sqn → London");
  assert.ok(await raf.evaluate(() => {
    const viewport = document.querySelector(".viewport").getBoundingClientRect();
    return [...document.querySelectorAll(".pin[aria-pressed=true]")].every(node => {
      const box = node.getBoundingClientRect();
      return box.left >= viewport.left && box.top >= viewport.top &&
        box.right <= viewport.right && box.bottom <= viewport.bottom;
    });
  }), "The selected nearby group and sector fit at 320px and 3x");
  await capture(raf, "05-320-detail");
  await raf.setViewportSize({ width: 390, height: 844 });
  const [submitted] = await Promise.all([
    raf.waitForRequest(request => request.url().endsWith("/orden" + query)),
    raf.tap(confirm)
  ]);
  assert.deepEqual(submitted.postDataJSON().order, { action: "commit", unitId: "raf-504", sectorId: "london" });
  await checkLog(raf);
  await lw.click("#refresh");
  await checkLog(lw);
  assert.doesNotMatch(await raf.content(), /Calais|Do 17|lw-kg76/);
  assert.doesNotMatch(await lw.content(), /Hendon|Hurricane|raf-504/);
  for (let round = 2; round <= 4; round++) {
    for (const page of [lw, raf]) {
      await page.click("#refresh");
      await page.click(unit);
      await page.locator(sector).nth(page === raf && round % 2 === 0 ? 1 : 0).click();
      await page.click(confirm);
      await page.waitForSelector(confirm, { state: "detached" });
    }
  }
  await lw.click("#refresh");
  for (const page of [lw, raf]) {
    await page.waitForSelector(result);
    assert.equal(await page.getAttribute(result, "data-historical-result"), "draw");
    assert.equal(await page.locator(".entry").count(), 4);
    await checkLog(page);
  }
  await lw.reload();
  await lw.waitForSelector(result);
  await capture(lw, "06-1440-result");
  await raf.setViewportSize({ width: 320, height: 700 });
  await raf.reload();
  await raf.waitForSelector(result);
  await capture(raf, "07-320-result");
  delete p.host.subscriptions[scenarioId];
  p.saveStore();
  await raf.waitForSelector(result, { state: "detached" });
  await empty(raf);
  await capture(raf, "08-revoked");
  await lw.click("#rooms");
  await lw.waitForSelector(".saved a");
  assert.equal(lw.url(), p.origin + lobby);
});

// A route double makes races and missing responses deterministic on main alone.
test("H04 limits writes, refreshes conflicts and discards private or late views", { timeout: 60000 }, async t => {
  const page = await (await setup(t))(320, "de");
  const origin = "http://127.0.0.1:5187";
  const id = "a".repeat(24);
  const scenario = { id: scenarioId, version: 1, ruleset: "air.sector", rulesVersion: 1 };
  const assets = path.resolve(__dirname, "../interface/historical-air");
  const files = JSON.parse(fs.readFileSync(path.join(assets, "assets.json")));
  const silhouette = "data:image/svg+xml;base64," + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path d="M1 22L16 2L31 22Z"/></svg>').toString("base64");
  const sectors = ["A", "B"].map((label, i) => ({ id: "s" + i, label, lat: 51.4, lon: .1 + i * .02 }));
  const units = ["Blue", "Green"].map(label => ({ id: label, designation: label, label: "Test", typeId: "test",
    base: "field", side: "lw", face: "#eeeedd", ink: "#112233", silhouette }));
  const actions = units.map((u, i) => ({ action: "commit", unitId: u.id, sectorId: sectors[i].id }));
  const game = { scenarioId, phase: "play", round: 1, rounds: 2, active: "lw", winner: null, scores: { lw: 0, raf: 0 },
    units, bases: [{ id: "field", label: "Field", lat: 51.41, lon: .1, side: "lw" }], sectors, actions, history: [] };
  const data = { roomId: id, scenario, mode: "local", definition: { sha256: "f".repeat(64) },
    seat: "lw", game, epoch: "test-epoch", revision: 0, saveVersion: 1, historyVersion: 1 };
  const sent = [], unexpected = [];
  let reads = 0, hook, status = 200;
  const room = root + "/partida/" + id + query;
  await page.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    const location = url.pathname + url.search;
    const asset = url.pathname.slice(root.length + 1);
    if (url.origin !== origin) {
      unexpected.push(req.url());
      return route.abort();
    }
    if (location === room) return route.fulfill({ contentType: "text/html",
      body: fs.readFileSync(path.join(assets, "index.html"), "utf8").replaceAll("{{HISTORICAL_BASE_PATH}}", root) });
    if (files.includes(asset)) return route.fulfill({ path: path.join(assets, asset) });
    const headers = req.headers();
    if (headers["x-midway"] !== "1" || (location !== root + "/api/access" + query &&
      headers["x-midway-view"] !== "session-for-test")) unexpected.push(location);
    if (location === root + "/api/access" + query) return route.fulfill({
      headers: { "X-Midway-View": "session-for-test" }, json: { signedIn: true, modes: ["local"], scenarioId }
    });
    if (location === root + "/api/partida/" + id + "/estado" + query) {
      reads++;
      return route.fulfill({ status, json: status === 200 ? data : { error: "private-message" } });
    }
    if (location === root + "/api/partida/" + id + "/orden" + query && req.method() === "POST") {
      sent.push(req.postDataJSON());
      return hook(route);
    }
    unexpected.push(location);
    return route.abort();
  });
  await page.goto(origin + room);
  await page.waitForSelector(unit);
  for (const language of ["de", "pt-BR", "zh-CN", "es", "en"]) {
    await page.selectOption("#language", language);
    assert.equal(await page.getAttribute("html", "lang"), language);
    await capture(page, "09-320-" + language, language === "de");
  }
  await page.tap(unit);
  await page.tap(sector);
  await page.locator(unit).nth(1).tap();
  assert.ok(await page.isDisabled(confirm));
  assert.ok(await page.isDisabled(sector));
  await page.locator(sector).nth(1).tap();
  await page.tap('[data-focus="in"]');
  await checkCounter(page, 2, "Green", "Test", "Field");
  await page.tap('[data-focus="in"]');
  await checkCounter(page, 3, "Green", "Test", "Field");
  await capture(page, "10-320-detail");
  assert.equal(await page.getAttribute(".surface", "data-zoom"), "3");
  await page.tap('[data-focus="out"]');
  await page.tap('[data-focus="out"]');
  const held = Promise.withResolvers();
  hook = async route => {
    await held.promise;
    return route.fulfill({ status: 409, json: { error: "private-message" } });
  };
  await page.locator(confirm).evaluate(node => {
    window.oldConfirm = node;
    node.click();
    node.click();
  });
  await page.waitForSelector("#view[inert]");
  const before = reads;
  held.resolve();
  await page.waitForSelector(confirm + ":disabled");
  assert.ok(reads > before);
  assert.match(await page.textContent("#status"), /Game updated/);
  await page.evaluate(() => window.oldConfirm.click());
  assert.deepEqual(sent, [{ epoch: data.epoch, revision: 0, order: actions[1] }]);
  hook = route => {
    game.actions = [];
    game.active = "raf";
    data.revision++;
    return route.abort();
  };
  await page.tap(unit);
  await page.tap(sector);
  await page.tap(confirm);
  await page.getByText(/No confirmation/).waitFor();
  await page.getByRole("heading", { name: "RAF to play" }).waitFor();
  assert.equal(sent.length, 2);
  assert.equal(await page.locator("[aria-pressed=true]").count(), 0);
  assert.doesNotMatch(await page.content(), /private-message|session-for-test|test-epoch/);
  const original = structuredClone(data);
  for (const invalid of [
    { roomId: "b".repeat(24) },
    { definition: { sha256: "e".repeat(64) } },
    { game: { ...game, units: [...units, { ...units[0], side: "raf" }] } },
    { game: { ...game, history: [{ round: 1, lw: actions[0] }] } },
    { game: { ...game, units: [{ ...units[0], silhouette: "https://example.test/hidden" }] } }
  ]) {
    Object.assign(data, invalid);
    await page.click("#refresh");
    await page.getByText(/Could not load/).waitFor();
    await empty(page);
    Object.assign(data, original);
    await page.click("#refresh");
    await page.getByRole("heading", { name: "RAF to play" }).waitFor();
  }
  const resolved = {
    round: 1, winner: "raf",
    lw: { unitId: "Blue", sectorId: "s0", designation: "Blue" },
    raf: { unitId: "private-key-72", sectorId: "s0", designation: "Demo Sqn" }
  };
  data.game = { ...game, round: 2, history: [resolved] };
  await page.click("#refresh");
  await page.getByText("RAF · Demo Sqn → A", { exact: true }).waitFor();
  assert.doesNotMatch(await page.content(), /private-key-72/);
  delete resolved.raf.designation;
  await page.click("#refresh");
  await page.getByText("RAF · Unidentified group → A", { exact: true }).waitFor();
  for (const [locale, fallback] of [["es", "Grupo sin identificar"], ["pt-BR", "Grupo não identificado"],
    ["de", "Unbekannte Gruppe"], ["zh-CN", "未识别机群"], ["en", "Unidentified group"]]) {
    await page.selectOption("#language", locale);
    assert.equal(await page.locator(".entry span").last().innerText(), "RAF · " + fallback + " → A");
    assert.doesNotMatch(await page.content(), /private-key-72|Demo Sqn/);
  }
  status = 401;
  await page.click("#refresh");
  await page.getByText(/session ended/).waitFor();
  await empty(page);
  status = 200;
  data.game = { ...game, active: "lw", actions };
  await page.click("#refresh");
  await page.tap(unit);
  await page.tap(sector);
  const late = Promise.withResolvers();
  const started = Promise.withResolvers();
  const released = Promise.withResolvers();
  hook = async route => {
    started.resolve();
    await late.promise;
    await route.fulfill({ json: data });
    released.resolve();
  };
  await page.tap(confirm);
  await started.promise;
  await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide")));
  late.resolve();
  await released.promise;
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve())));
  await empty(page);
  assert.equal(sent.length, 3);
  assert.deepEqual(unexpected, []);
});
