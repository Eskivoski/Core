"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const { fixture, midway } = require("./scenario-fixture.cjs");

const omitted = [
  ".map-return", '[data-key="reorder-up"]', '[data-key="reorder-down"]',
  '[data-key="deploy-coordinates"]'
];
const disabled = [
  "#chart-measure", "#historical-inset-open",
  ...["Left", "Up", "Down", "Right"].map(dir => '[data-pan="Arrow' + dir + '"]')
];

test("Midway hides and disables ten screen controls while zoom, keyboard pan and right-drag measurement work",
  { skip: !process.env.CHROME_BIN, timeout: 90000 }, async t => {
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const server = await fixture(t);
    const cookie = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
    const context = await browser.newContext({ locale: "en",
      viewport: { width: 1600, height: 960 } });
    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
    await context.route("**/*", route => new URL(route.request().url()).origin === server.origin
      ? route.continue() : route.abort());
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (r.url().includes("/orden?")) errors.push("unexpected order"); });
    page.setDefaultTimeout(5000);
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#game-area").waitFor();
    const map = page.locator("#map");
    const click = selector => page.locator(selector).click();
    await click('#fleet [data-key="yorktown"]');
    const zoom = page.locator("#map-zoom-level");
    const initial = await zoom.innerText();
    await click("#zoom-in");
    assert.notEqual(await zoom.innerText(), initial);
    const view = () => page.locator("#map-view").textContent();
    const rows = () => page.locator(".base-row").evaluateAll(nodes => nodes.map(n => n.dataset.base));
    const order = await rows();
    for (const locale of ["es", "de", "pt-BR", "zh-CN", "en"]) {
      await page.locator("#language").selectOption(locale);
      const before = await view();
      for (const selector of omitted) assert.equal(await page.locator(selector).count(), 0, selector);
      assert(await page.locator(".chart-measure").isHidden());
      for (const selector of disabled) {
        const button = page.locator(selector);
        assert(await button.isHidden(), selector);
        assert(await button.evaluate(el => el.disabled), selector);
        await button.dispatchEvent("click");
      }
      assert.equal(await view(), before);
      assert.equal(await page.locator("dialog[open]").count(), 0);
      assert.deepEqual(await rows(), order);
    }
    const capture = async (label, selector) => {
      if (!process.env.MIDWAY_DISABLED_SHOTS) return;
      const file = "desktop-" + label + ".png";
      const target = selector ? page.locator(selector) : page;
      await target.screenshot({ path: path.join(process.env.MIDWAY_DISABLED_SHOTS, file), animations: "disabled" });
    };
    await map.scrollIntoViewIfNeeded();
    await capture("overview", null);
    await capture("unit", '.base-row[data-base="yorktown"]');
    await map.scrollIntoViewIfNeeded();
    await map.press("ArrowRight");
    await page.waitForFunction(() => document.querySelector("#map-status").textContent.includes("View moved"));
    await click("#zoom-reset");
    assert.equal(await zoom.innerText(), initial);
    const clear = page.locator("#chart-measure-clear");
    const result = page.locator("#chart-measure-result");
    for (const method of ["clear", "Escape"]) {
      await map.scrollIntoViewIfNeeded();
      const box = await map.boundingBox();
      const x = box.x + box.width / 2, y = box.y + box.height / 2;
      await page.mouse.move(x, y);
      await page.mouse.down({ button: "right" });
      await page.mouse.move(x + 110, y - 60, { steps: 4 });
      await page.mouse.up({ button: "right" });
      await clear.waitFor();
      assert.deepEqual(await map.boundingBox(), box, "Measurement should not move the desktop chart");
      assert.match(await result.innerText(), /[1-9]/);
      assert(await page.locator("#chart-measure").isDisabled());
      assert(await page.locator("#chart-measure").isHidden());
      assert(await page.locator("#historical-inset-open").isHidden());
      if (method === "clear") {
        await capture("measured", ".map-shell");
        await clear.click();
        assert(await map.evaluate(el => document.activeElement === el));
      } else await page.keyboard.press("Escape");
      assert(await clear.isHidden());
      assert(await page.locator(".chart-measure").isHidden());
      assert.equal(await result.textContent(), "");
    }
    assert.deepEqual(errors, []);
    await context.close();
  });

test("Midway keeps the desktop columns accessible when the window is smaller than the workspace",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const server = await fixture(t);
    const cookie = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [name, value] = cookie.split("=");
    await page.context().addCookies([{ name, value, url: server.origin }]);
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#game-area").waitFor();
    for (const width of [1440, 1120, 1119, 850, 700, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const layout = await page.evaluate(() => {
        window.scrollTo(0, 0);
        const area = document.querySelector("#game-area");
        const bounds = selector => area.querySelector(selector).getBoundingClientRect();
        const chart = bounds("#map");
        const roster = bounds(".side");
        const orders = bounds(".orders-pane");
        const columns = getComputedStyle(area).gridTemplateColumns.split(" ").length;
        window.scrollTo(document.documentElement.scrollWidth, 0);
        return {
          columns, workspace: area.clientWidth, offset: window.scrollX,
          separate: chart.width > 0 && chart.right < roster.left && orders.right <= chart.left,
          reachable: bounds(".side").right <= innerWidth
        };
      });
      assert.deepEqual(layout, { columns: width >= 1120 ? 3 : 2, workspace: Math.max(850, width),
        offset: Math.max(0, 850 - width), separate: true, reachable: true }, "Window width " + width);
    }
  });
