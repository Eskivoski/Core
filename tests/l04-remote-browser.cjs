"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { basePath, remote } = require("./fixtures/l04/remote.cjs");

test("L04 two HTTPS browser contexts review and commit private splits by keyboard and touch", async t => {
  const { origin, login, create } = await remote(t);
  const host = await login("host"), guest = await login("one");
  const room = await create(host);
  await room.call("entrar", guest, { invite: (await room.view(host)).invite });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const errors = [];
  async function visit(cookie, mobile) {
    const context = await browser.newContext({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: mobile, isMobile: mobile, locale: "en-US", serviceWorkers: "block", ignoreHTTPSErrors: true
    });
    context.setDefaultTimeout(15000);
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
    context.on("weberror", () => errors.push("script error"));
    context.on("response", res => {
      if (new URL(res.url()).origin !== origin || res.status() >= 400) errors.push(res.status());
    });
    const page = await context.newPage();
    await page.goto(room.url);
    await page.locator("#game-area").waitFor();
    return page;
  }
  const desktop = await visit(host, false);
  const phone = await visit(guest, true);
  for (const [page, other, from, total] of [
    [desktop, phone, "yorktown-wildcat-1", 13], [phone, desktop, "akagi-zero-1", 12]
  ]) {
    await page.bringToFront();
    t.diagnostic(page === desktop ? "Desktop keyboard" : "Mobile touch");
    const activate = selector => page === desktop ? page.locator(selector).press("Enter") : page.locator(selector).tap();
    const focused = selector => page.locator(selector + ":focus").waitFor();
    const row = '#fleet .flight-button[data-key="' + from + '"]';
    await activate(row);
    await activate('#actions [data-key="organization"]');
    await focused("#organization-action");
    await page.locator("#organization-count").fill("4");
    await activate("#organization-submit");
    await focused("#organization-review");
    assert.deepEqual(await page.locator("#organization-result tfoot td").allTextContents(), [String(total), String(total)]);
    assert.ok(await page.locator("#organization").evaluate(dialog =>
      dialog.scrollWidth <= dialog.clientWidth && dialog.getBoundingClientRect().right <= innerWidth &&
      [...dialog.querySelectorAll("button")].every(e => !e.offsetWidth || e.offsetHeight >= 44)));
    const [response] = await Promise.all([
      page.waitForResponse(res => new URL(res.url()).pathname === basePath + room.api + "/orden"),
      activate("#organization-submit")
    ]);
    assert.equal(response.status(), 200);
    assert.ok(response.request().headers()["x-midway-view"]);
    await focused("#feedback");
    const game = (await response.json()).game;
    const child = Object.values(game.flights).find(g => g.counter.parentId === from);
    assert.equal(child.count, 4);
    assert.equal(game.flights[from].count, total - 4);
    const part = '#fleet .flight-button[data-key="' + child.id + '"]';
    await page.locator(part + '[aria-pressed="true"]').waitFor();
    assert.equal(await other.locator(row + "," + part).count(), 0);
  }
  assert.deepEqual(errors, []);
});
