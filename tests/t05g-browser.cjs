"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const axe = require("axe-core");
const { bridge } = require("./fixtures/t05g/bridge.cjs");

const desktop = { locale: "en", viewport: { width: 1440, height: 900 } };
const mobile = { locale: "es", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const room = (page, name) => page.locator(".choice").filter({ hasText: name });
const button = (page, name) => page.getByRole("button", { name, exact: true });
const inView = (page, module) => page.waitForFunction(value =>
  document.querySelector("#view").dataset.module === value &&
  [...document.styleSheets].some(sheet => sheet.href?.endsWith("/" + value + ".css")), module);

async function setup(t) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught errors or unexpected network traffic");
  });
  const { participant, origin, fixture } = await bridge(t);
  async function visit(client, options = desktop) {
    const page = await participant(browser, client, options);
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.name));
    page.on("request", request => {
      if (!request.url().startsWith(origin + "/") || /[0-9a-f]{48}|test-(alex|blair)/.test(request.url()) ||
          "x-t05f-seat" in request.headers()) errors.push("unexpected request");
    });
    await page.goto(origin);
    await room(page, "Midway").waitFor();
    return page;
  }
  return { origin, visit, ...fixture };
}

async function capture(page, name) {
  const output = process.env.T05G_OUTPUT;
  if (output) {
    await fs.mkdir(output, { recursive: true });
    await page.screenshot({ path: path.join(output, name + ".png"), fullPage: true });
  }
  const checks = await page.evaluate(() => ({
    fits: document.documentElement.scrollWidth <= innerWidth,
    tap: [...document.querySelectorAll("button:not([hidden])")].every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44),
    private: /[0-9a-f]{48}|test-(alex|blair)|seatKey|x-t05f-seat/i.test(document.documentElement.outerHTML),
    stored: localStorage.length + sessionStorage.length
  }));
  assert.deepEqual(checks, { fits: true, tap: true, private: false, stored: 0 });
}

async function audit(page) {
  await page.evaluate(axe.source);
  const issues = await page.evaluate(async () => {
    const { violations } = await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }
    });
    return violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
  });
  assert.deepEqual(issues, []);
}

async function keyboard(page, target) {
  for (let i = 0; i < 13; i++) {
    if (await target.evaluate(node => node === document.activeElement)) {
      await page.keyboard.press("Enter");
      return;
    }
    await page.keyboard.press("Tab");
  }
  assert.fail("Control unreachable by keyboard");
}

async function cleanCircuit(page) {
  await inView(page, "circuit");
  assert.doesNotMatch(await page.content(), /midway|aeronaval|roster|readiness|akagi|yorktown|enterprise|cv-6/i);
  assert.ok(await page.evaluate(() =>
    document.querySelector(".viewport").offsetWidth >= document.querySelector("main").offsetWidth - 4));
}

async function cleanRoster(page) {
  await inView(page, "roster");
  assert.doesNotMatch(await page.content(), /glider|circuit|planeador|Luna|Cloud|Sol\b|baliza|data-aircraft|flight log|orders-buttons/i);
}

test("T05G two seats switch, act by keyboard and touch, then reopen both archived definitions", { timeout: 90000 }, async t => {
  const { visit, blair, alex, circuit, naval, tick, restart, unchanged } = await setup(t);
  const first = await visit(blair);
  const second = await visit(alex, mobile);
  await capture(first, "01-rooms");
  await audit(first);
  const requests = [];
  first.on("request", request => requests.push(new URL(request.url()).pathname));
  await keyboard(first, room(first, "Glider"));
  await cleanCircuit(first);
  assert.ok(requests.every(url => !url.includes("roster") && !url.includes(naval.id)));
  assert.equal(await first.locator(".seat").textContent(), "Seat · Luna");
  assert.equal(await first.evaluate(() => document.activeElement.tagName), "H1");
  await capture(first, "02-circuit");
  await audit(first);
  await keyboard(first, button(first, "Sol at Start"));
  assert.equal(await first.locator(".orders button").count(), 0);
  assert.equal(await first.locator(":focus").getAttribute("data-aircraft"), "sol");
  await keyboard(first, button(first, "Luna at Start"));
  const still = unchanged(naval);
  await keyboard(first, button(first, "Advance to Cloud"));
  await first.getByText("Luna reached Cloud.").waitFor();
  assert.equal(await first.locator(".orders button").count(), 0);
  still();

  await room(second, "Circuito").tap();
  await cleanCircuit(second);
  assert.equal(await second.locator(".seat").textContent(), "Asiento · Sol");
  await capture(second, "03-mobile-turn");
  await audit(second);
  await button(second, "Ampliar mapa").tap();
  assert.ok(await second.locator(".viewport").evaluate(el => el.scrollWidth > el.clientWidth));
  await button(second, "Hacer un círculo").tap();
  await second.getByText("Sol hizo un círculo.").waitFor();
  await keyboard(first, button(first, "My rooms"));
  await keyboard(first, room(first, "Midway"));
  await cleanRoster(first);
  assert.equal(await first.locator(".seat").textContent(), "Seat · JP");
  const jp = await blair.open(naval);
  assert.equal(await first.locator("tbody tr").count(), jp.game.bases.length);
  assert.doesNotMatch((await first.locator("tbody").innerText()).toLowerCase(), /cv-6|enterprise|hornet|yorktown/);
  const stationary = unchanged(circuit);
  await keyboard(first, button(first, "Mark ready"));
  await button(first, "Withdraw readiness").waitFor();
  await capture(first, "04-roster");
  await audit(first);
  await button(second, "Mis salas").tap();
  await room(second, "Midway").tap();
  await cleanRoster(second);
  assert.equal(await second.locator(".seat").textContent(), "Asiento · US");
  assert.doesNotMatch(await second.locator("tbody").innerText(), /Akagi|Kaga/i);
  await capture(second, "05-mobile-roster");
  await button(second, "Estoy listo").tap();
  await second.getByText("En curso").waitFor();
  assert.equal(await second.locator("main button").count(), 0);
  stationary();
  await tick();

  await keyboard(first, button(first, "My rooms"));
  await keyboard(first, room(first, "Glider"));
  await cleanCircuit(first);
  const before = await blair.open(circuit);
  const running = await alex.open(naval);
  const intact = unchanged();
  await restart();
  const rejected = first.waitForResponse(r => r.url().endsWith("/orders"));
  await keyboard(first, button(first, "Advance to Arch"));
  assert.equal((await rejected).status(), 409);
  await first.getByText(/Order rejected/).waitFor();
  await cleanCircuit(first);
  assert.equal(await first.locator(".history li").count(), 2);
  await capture(first, "06-reopened-turn");
  await second.reload();
  await room(second, "Midway").tap();
  await cleanRoster(second);
  await second.getByText("0,25 min").waitFor();
  await capture(second, "07-reopened-roster");
  for (const [old, fresh] of [[before, await blair.open(circuit)], [running, await alex.open(naval)]]) {
    assert.notEqual(fresh.epoch, old.epoch);
    assert.deepEqual(fresh.game, old.game);
    assert.equal(fresh.revision, old.revision);
  }
  intact();
  await keyboard(first, button(first, "Advance to Arch"));
  await first.getByText("Luna reached Arch.").waitFor();
  await button(second, "Mis salas").tap();
  await room(second, "Circuito").tap();
  await button(second, "Avanzar a Nube").tap();
  await second.getByText("Gana Luna", { exact: true }).waitFor();
  assert.equal(await second.locator(".orders").count(), 0);
  assert.equal(await second.locator(".history li").count(), 4);
  await second.setViewportSize({ width: 320, height: 780 });
  await capture(second, "08-result-320");
  await audit(second);
  await first.reload();
  await room(first, "Glider").click();
  await first.getByText("Luna wins", { exact: true }).waitFor();
  assert.equal(await first.locator(".seat").textContent(), "Seat · Luna");
  assert.deepEqual(await first.locator(".scores dd").allTextContents(), ["2", "1"]);
});

// Hold an actual server response after authorization. The old action may have
// committed even though the user has left the room before seeing the reply.
async function hold(page, url, start) {
  const arrived = Promise.withResolvers();
  const release = Promise.withResolvers();
  await page.route(url, async route => {
    try {
      const response = await route.fetch();
      arrived.resolve(response.status());
      await release.promise;
      await route.fulfill({ response });
    } catch (error) {
      arrived.reject(error);
    }
  }, { times: 1 });
  await start();
  assert.equal(await arrived.promise, 200);
  assert.equal(await page.locator("#view > *").count(), 0);
  return async () => {
    const delivered = page.waitForEvent("requestfinished", req => req.url() === url);
    release.resolve();
    await delivered;
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  };
}

test("T05G late reads and accepted orders cannot repaint a different room or revive old controls", { timeout: 60000 }, async t => {
  const { origin, visit, blair, naval, circuit } = await setup(t);
  const page = await visit(blair);
  const url = origin + "/api/rooms/";
  const releaseRead = await hold(page, url + naval.id, () => room(page, "Midway").click());
  await button(page, "My rooms").click();
  await room(page, "Glider").click();
  await cleanCircuit(page);
  const visible = await page.locator("main").innerHTML();
  await releaseRead();
  assert.equal(await page.locator("main").innerHTML(), visible);
  assert.equal(await page.evaluate(() => performance.getEntriesByType("resource")
    .filter(r => r.name.includes("/roster.")).length), 0);
  const old = await button(page, "Advance to Cloud").elementHandle();
  const releaseWrite = await hold(page, url + circuit.id + "/orders", () => old.click());
  await button(page, "My rooms").click();
  await room(page, "Midway").click();
  await cleanRoster(page);
  const other = await page.locator("main").innerHTML();
  await releaseWrite();
  const posts = [];
  page.on("request", r => { if (r.method() === "POST") posts.push(r.method()); });
  await old.evaluate(control => control.click());
  assert.equal(await page.locator("main").innerHTML(), other);
  await capture(page, "09-after-late-order");
  await button(page, "Mark ready").click();
  await button(page, "Withdraw readiness").waitFor();
  assert.equal(posts.length, 1);
  assert.equal((await blair.open(naval)).revision, 1);
  await button(page, "My rooms").click();
  await room(page, "Glider").click();
  await cleanCircuit(page);
  assert.equal(await page.locator(".history li").count(), 1);
  assert.equal(await page.locator(".orders button").count(), 0);
});

async function denial(page, act, code) {
  const response = page.waitForResponse(r => r.url().includes("/api/rooms"));
  await act();
  const result = await response;
  assert.equal(result.status(), code);
  assert.deepEqual(await result.json(), { error: "denied" });
  await page.locator("#status").filter({ hasText: /denied|expired|unavailable/ }).waitFor();
  assert.equal(await page.title(), "Eskivoski");
  assert.equal(await page.locator("#view > *, [data-module]").count(), 0);
  assert.doesNotMatch(await page.content(), /midway|aeronaval|roster|akagi|glider|circuit|Luna|Sol\b|data-aircraft/i);
}

test("T05G grant, host and session revocations clear private views on the next request", { timeout: 60000 }, async t => {
  const { visit, blair, alex, naval, circuit, unchanged } = await setup(t);
  const first = await visit(blair);
  const second = await visit(alex);
  await room(first, "Glider").click();
  await room(second, "Midway").click();
  await cleanCircuit(first);
  await cleanRoster(second);
  const intact = unchanged();
  blair.revoke(circuit);
  await denial(first, () => button(first, "Advance to Cloud").click(), 403);
  await capture(first, "10-denied");
  await button(first, "My rooms").click();
  await room(first, "Midway").click();
  await cleanRoster(first);
  alex.revoke(naval);
  await denial(first, () => button(first, "Refresh").click(), 403);
  await denial(second, () => button(second, "Mark ready").click(), 403);
  await button(first, "My rooms").click();
  await first.getByText("No rooms available.").waitFor();
  assert.equal(await first.locator(".choice").count(), 0);
  await button(second, "My rooms").click();
  await room(second, "Glider").waitFor();
  assert.equal(await second.locator(".choice").count(), 1);
  await room(second, "Glider").click();
  await cleanCircuit(second);
  assert.equal(await second.locator(".orders button").count(), 0);
  alex.invalidate();
  await denial(second, () => button(second, "Refresh").click(), 401);
  await denial(second, () => button(second, "My rooms").click(), 401);
  intact();
});

test("T05G ignores browser hints, rejects crossed orders and fails closed on a missing archive", { timeout: 60000 }, async t => {
  const { origin, visit, blair, naval, circuit, restart, unchanged } = await setup(t);
  const page = await visit(blair);
  const intact = unchanged();
  await page.goto(origin + "/#module=roster&seat=us");
  await room(page, "Glider").click();
  await cleanCircuit(page);
  assert.equal(await page.locator(".seat").textContent(), "Seat · Luna");
  const url = origin + "/api/rooms/" + circuit.id;
  const api = page.context().request;
  const headers = { origin, "x-t05g": "1" };
  assert.equal((await fetch(url, { headers })).status, 401);
  assert.equal((await api.get(url)).status(), 403);
  assert.equal((await api.get(url + "?module=roster&seat=us", { headers })).status(), 404);
  const response = await api.get(url, { headers });
  assert.equal(response.status(), 200);
  assert.equal(response.headers()["cache-control"], "no-store");
  assert.doesNotMatch(await response.text(), /midway|aeronaval|roster|bases|flights|seatKey|accountId|[0-9a-f]{48}/i);
  const { epoch, revision, game } = await response.json();
  assert.deepEqual(game, (await blair.open(circuit)).game);
  const data = { epoch, revision, order: { action: "advance", target: "nube" } };
  const submit = (body, extra) => api.post(url + "/orders", { headers: { ...headers, ...extra }, data: body });
  assert.equal((await submit(data, { origin: "null" })).status(), 403);
  for (const invalid of [{ ...data, actor: "sol" }, { ...data, module: "roster" },
    { ...data, order: { kind: "ready" } }, { ...data, epoch: (await blair.open(naval)).epoch }]) {
    assert.equal((await submit(invalid)).status(), 409);
  }
  await restart({ archiveCircuit: false });
  await denial(page, () => button(page, "Refresh").click(), 404);
  await button(page, "My rooms").click();
  await room(page, "Midway").waitFor();
  assert.equal(await page.locator(".choice").count(), 1);
  await room(page, "Midway").click();
  await cleanRoster(page);
  intact();
});
