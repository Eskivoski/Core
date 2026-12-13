"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const axe = require("axe-core");
const { serve } = require("./fixtures/t05i/contract.cjs");

const desktop = { locale: "en", viewport: { width: 1440, height: 900 } };
const mobile = { locale: "es", viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true };
const button = (view, name) => view.getByRole("button", { name, exact: true });
const inFrame = page => page.frameLocator("[data-demo-frame]");
const playHash = target => "#play=" + encodeURIComponent(target);
const bookmarkedRoom = page => /\/partida\/([a-f0-9]{24})\?scenarioId=t05a-circuit$/.exec(
  decodeURIComponent(new URL(page.url()).hash.slice(6)))?.[1];
const postOrders = (requests, seat) => requests.filter(request =>
  request.method === "POST" && request.pathname.endsWith("/orden") && request.seat === seat);
const focused = locator => locator.evaluate(node => document.activeElement === node);

async function setup(t, ...base) {
  const fixture = await serve(t, ...base);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught errors or unexpected traffic");
  });
  async function visit(seat, options, pathname = fixture.playPath) {
    const context = await browser.newContext(options);
    if (seat) await fixture.authenticate(context, seat);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => {
      if (!request.url().startsWith(fixture.origin + "/") || /\/tests\/fixtures\/|\/ordinary\/|seatKey/.test(request.url())) {
        errors.push(request.url());
      }
    });
    await page.goto(fixture.origin + pathname);
    return page;
  }
  return { ...fixture, visit };
}

async function keyboard(page, target) {
  await target.waitFor();
  for (let i = 0; i < 20; i++) {
    if (await focused(target)) return page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
  }
  assert.fail("Control unreachable by keyboard");
}

async function capture(page, view, name, width) {
  const root = view.locator("body");
  assert.deepEqual(await root.evaluate(() => ({
    width: innerWidth,
    fits: document.documentElement.scrollWidth <= innerWidth,
    tap: [...document.querySelectorAll("button, a[href], select")].filter(node => node.offsetWidth).every(node =>
      node.offsetWidth >= 44 && node.offsetHeight >= 44),
    leaked: /view-(luna|sol)|fixture-(luna|sol)|seatKey|[0-9a-f]{48}/i.test(document.documentElement.outerHTML),
    storage: Object.keys(localStorage).filter(key => key !== "midway-language").length + sessionStorage.length
  })), { width, fits: true, tap: true, leaked: false, storage: 0 });
  if (process.env.T05I_OUTPUT) {
    await fs.mkdir(process.env.T05I_OUTPUT, { recursive: true });
    const screenshot = { path: path.join(process.env.T05I_OUTPUT, name + ".png") };
    if (view === page) await page.screenshot({ ...screenshot, fullPage: true });
    else await root.screenshot(screenshot);
  }
}

async function audit(view) {
  const violations = await view.locator("body").evaluate(async (_, source) => {
    (0, eval)(source);
    const result = await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }
    });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
  }, axe.source);
  assert.deepEqual(violations, []);
}

async function privateViewIsEmpty(view) {
  assert.equal(await view.locator("#view").innerHTML(), "");
  assert.equal(await view.locator("#announcement").textContent(), "");
}

test("T05I plays through both seats, preserves the Play bookmark, and resumes a restarted lifecycle", { timeout: 90000 }, async t => {
  const { visit, lobby, roomPath, requests, restart, open, setHook } = await setup(t);
  const first = await visit("luna", desktop);
  const luna = inFrame(first);
  await keyboard(first, first.getByRole("link", { name: "Play", exact: true }));
  await button(luna, "Start a new circuit").waitFor();
  await audit(luna);
  await keyboard(first, button(luna, "Start a new circuit"));
  await luna.locator("p.seat:text-is('Your glider: Luna')").waitFor();
  const id = bookmarkedRoom(first);
  assert.match(id ?? "", /^[a-f0-9]{24}$/);
  assert.equal(new URL(first.url()).hash, playHash(roomPath(id)));
  await capture(first, luna, "01-1440-luna", 1440);
  await audit(luna);
  await keyboard(first, button(luna, "Sol at Start"));
  assert.equal(await focused(button(luna, "Sol at Start")), true);
  assert.equal(await luna.locator(".orders button").count(), 0);
  await keyboard(first, button(luna, "Luna at Start"));

  const second = await visit("sol", mobile, lobby);
  await second.getByRole("link", { name: /Tu planeador: Sol.*Continuar/ }).tap();
  await second.getByRole("heading", { name: "Turno de Luna" }).waitFor();
  assert.equal(await second.locator(".orders button").count(), 0);
  assert.equal(await second.locator(".orders").getByText(/A la espera/).count(), 1);
  assert.equal(new URL(second.url()).pathname + new URL(second.url()).search, roomPath(id));

  const accepted = Promise.withResolvers();
  const release = Promise.withResolvers();
  setHook(async record => {
    if (record.method === "POST") {
      accepted.resolve();
      await release.promise;
    }
  });
  await button(luna, "Advance to Cloud").evaluate(node => { node.click(); node.click(); });
  await accepted.promise;
  assert.equal(await luna.locator("#view").evaluate(node => node.inert), true);
  assert.equal(postOrders(requests, "luna").length, 1);
  assert.equal(open("sol", id).game.history.length, 1);
  release.resolve();
  setHook(null);
  await luna.getByText("Luna reached Cloud.").waitFor();
  assert.equal(await focused(luna.getByRole("heading", { name: "Sol’s turn" })), true);
  await button(second, "Hacer un círculo").waitFor();
  await capture(second, second, "02-390-sol", 390);
  await audit(second);
  await button(second, "Ampliar mapa").tap();
  assert.equal(await button(second, "Ampliar mapa").getAttribute("aria-pressed"), "true");
  assert.equal(await second.locator(".viewport").evaluate(node => node.scrollWidth > node.clientWidth), true);
  await button(second, "Hacer un círculo").tap();
  await button(luna, "Advance to Arch").waitFor();
  assert.equal(await second.locator(".zoom").getAttribute("aria-pressed"), "true");
  assert.equal(open("luna", id).game.history.length, 2);

  const stale = await button(luna, "Advance to Arch").elementHandle();
  restart();
  await stale.evaluate(node => node.click());
  await luna.getByText(/The room changed/).waitFor();
  await button(luna, "Advance to Arch").waitFor();
  await stale.evaluate(node => node.click());
  assert.equal(postOrders(requests, "luna").length, 2);
  assert.equal(open("luna", id).game.history.length, 2);
  await keyboard(first, button(luna, "Advance to Arch"));
  await button(second, "Avanzar a Nube").tap();
  await second.getByRole("heading", { name: "Gana Luna" }).waitFor();
  await luna.getByRole("heading", { name: "Luna wins" }).waitFor();
  assert.equal(await focused(second.getByRole("heading", { name: "Gana Luna" })), true);
  assert.equal(await second.locator(".orders").count(), 0);
  assert.deepEqual(await second.locator(".scores dd").allTextContents(), ["2", "1"]);
  assert.deepEqual(await luna.locator(".scores dd").allTextContents(), ["2", "1"]);
  assert.equal(open("luna", id).game.history.length, 4);
  assert.equal(postOrders(requests, "luna").length, 3);
  assert.equal(postOrders(requests, "sol").length, 2);

  await first.reload();
  await luna.getByRole("heading", { name: "Luna wins" }).waitFor();
  await second.setViewportSize({ width: 320, height: 720 });
  await capture(second, second, "03-320-result", 320);
  await audit(second);
  for (const [locale, title] of [["de", "Segelflugparcours"], ["zh-CN", "滑翔机航线"], ["pt-BR", "Circuito de planadores"]]) {
    await second.locator("#language").selectOption(locale);
    await second.getByRole("heading", { name: title, exact: true }).waitFor();
    assert.equal(await second.locator("html").getAttribute("lang"), locale);
    await second.reload();
    await second.getByRole("heading", { name: title, exact: true }).waitFor();
    assert.equal(await second.locator("html").evaluate(node => node.scrollWidth <= innerWidth), true);
  }
});

test("T05I drops a late response and fails closed on a crossed room, expired session, revocation or missing room", { timeout: 90000 }, async t => {
  const { visit, lobby, roomPath, sessions, open, requests, setHook, missing } = await setup(t, "/local/check", "gliders");
  const guest = await visit(null, desktop, lobby);
  await guest.getByText("Sign in from Play to open the circuit.").waitFor();
  await privateViewIsEmpty(guest);
  const first = await visit("luna", desktop);
  const luna = inFrame(first);
  await first.getByRole("link", { name: "Play", exact: true }).click();
  await button(luna, "Start a new circuit").click();
  await luna.locator("p.seat:text-is('Your glider: Luna')").waitFor();
  const id = bookmarkedRoom(first);
  assert.ok(id);
  await luna.getByRole("link", { name: "My games" }).click();
  await button(luna, "Start a new circuit").click();
  await luna.locator("p.seat:text-is('Your glider: Luna')").waitFor();
  const other = bookmarkedRoom(first);
  assert.ok(other);
  assert.notEqual(other, id);

  const pending = Promise.withResolvers();
  const release = Promise.withResolvers();
  setHook(async record => {
    if (record.method === "POST") {
      pending.resolve();
      await release.promise;
    }
  });
  await button(luna, "Advance to Cloud").click();
  await pending.promise;
  // Keep the existing frame mounted while its Website route is no longer active.
  await first.evaluate(() => { location.hash = "#my-games"; });
  await luna.locator("#view:empty").waitFor({ state: "attached" });
  release.resolve();
  setHook(null);
  await privateViewIsEmpty(luna);
  assert.equal(open("luna", other).game.history.length, 1);
  assert.equal(postOrders(requests, "luna").length, 1);
  await first.evaluate(hash => { location.hash = hash; }, playHash(roomPath(id)));
  await button(luna, "Advance to Cloud").waitFor();
  assert.equal(await luna.locator(".history li").count(), 0);

  setHook(record => record.pathname.endsWith("/estado") ? open("luna", other) : null);
  await button(luna, "Refresh").click();
  await luna.getByText("Unable to load the circuit. Refresh to try again.").waitFor();
  await privateViewIsEmpty(luna);
  setHook(null);
  await button(luna, "Refresh").click();
  await button(luna, "Advance to Cloud").waitFor();

  const sol = await visit("sol", desktop, roomPath(id));
  await sol.getByText("Your glider: Sol").waitFor();
  sessions.sol.permitted = false;
  await sol.getByText("Your account cannot access this circuit.").waitFor();
  await privateViewIsEmpty(sol);
  sessions.sol.permitted = true;
  await sol.getByText("Your glider: Sol").waitFor();
  sessions.sol.tag = null;
  await sol.getByText(/Your session has ended or changed/).waitFor();
  await privateViewIsEmpty(sol);
  sessions.sol.tag = "replacement";
  await button(sol, "Refresh").click();
  await sol.getByText(/Your session has ended or changed/).waitFor();
  await privateViewIsEmpty(sol);
  assert.ok(requests.filter(request => request.seat === "sol" && request.pathname.endsWith("/estado"))
    .every(request => request.tag === "view-sol"));
  await sol.reload();
  await sol.getByText("Your glider: Sol").waitFor();
  missing.add(id);
  await luna.getByText("This room is unavailable.").waitFor();
  await privateViewIsEmpty(luna);
  await sol.getByText("This room is unavailable.").waitFor();
  await privateViewIsEmpty(sol);
  assert.equal(open("luna", id).game.history.length, 0);
});
