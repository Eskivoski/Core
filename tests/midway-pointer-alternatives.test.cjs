"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fixture, midway } = require("./scenario-fixture.cjs");

const locales = [
  ["es", "Medir distancias", "Desplegar por coordenadas", "Posición inicial", "Punto de ruta por coordenadas", "Subir Yorktown", "Bajar Yorktown", "Alejar"],
  ["en", "Measure distances", "Deploy at coordinates", "Starting position", "Waypoint by coordinates", "Move Yorktown up", "Move Yorktown down", "Zoom out"],
  ["de", "Entfernungen messen", "Nach Koordinaten aufstellen", "Startposition", "Wegpunkt per Koordinaten", "Yorktown nach oben verschieben", "Yorktown nach unten verschieben", "Verkleinern"],
  ["zh-CN", "测量距离", "按坐标部署", "起始位置", "按坐标输入航点", "上移约克城号", "下移约克城号", "缩小"],
  ["pt-BR", "Medir distâncias", "Posicionar por coordenadas", "Posição inicial", "Ponto de rota por coordenadas", "Mover Yorktown para cima", "Mover Yorktown para baixo", "Afastar"]
];

const field = name => '#chart-point input[name="' + name + '"]';
const control = key => '#actions [data-key="' + key + '"]';
const row = id => '#fleet [data-key="' + id + '"]';

async function focus(page, selector) {
  await page.locator(selector + ":focus").waitFor();
}

async function activate(page, selector, touch) {
  const button = page.locator(selector);
  await button.waitFor();
  if (touch) return button.tap();
  for (let count = 0; count <= 100; count++) {
    if (await button.evaluate(el => el === document.activeElement)) {
      return page.keyboard.press("Enter");
    }
    await page.keyboard.press("Tab");
  }
  assert.fail("Unreachable with Tab: " + selector);
}

async function coordinates(page, touch, values) {
  for (const [name, value] of Object.entries(values)) {
    const input = page.locator(field(name));
    if (touch) await input.tap();
    await input.fill(String(value));
  }
  await activate(page, "#chart-point-submit", touch);
}

async function command(page, kind, act) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().includes("/orden?") &&
      response.request().postDataJSON().cmd.kind === kind),
    act()
  ]);
  assert.equal(response.status(), 200);
  return response.request().postDataJSON().cmd;
}

async function contrast(page, name) {
  const button = page.locator('.map-shell:has(#map.zoomed) #zoom-out');
  await button.waitFor();
  assert.equal(await page.getByRole("button", { name, exact: true }).count(), 1);
  const ratio = await button.evaluate(el => {
    function luminance(color) {
      const channels = color.match(/\d+/g).slice(0, 3).map(value => value / 255)
        .map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
      return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
    }
    const style = getComputedStyle(el);
    const light = luminance(style.color);
    const dark = luminance(style.backgroundColor);
    return (Math.max(light, dark) + .05) / (Math.min(light, dark) + .05);
  });
  assert(ratio >= 4.5, "Active zoom out contrast: " + ratio);
  return ratio;
}

test("Midway coordinate actions and base ordering work with keyboard and touch in five languages",
  { skip: !process.env.CHROME_BIN, timeout: 180000 }, async t => {
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());

    for (const touch of [false, true]) await t.test(touch ? "Emulated touch" : "Keyboard", async t => {
      const server = await fixture(t);
      const cookie = await server.login("host");
      for (const [locale, measure, deploy, bearing, waypoint, moveUp, moveDown, zoomOut] of locales) {
        const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
          { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
        const view = async () => (await server.request("/pilot/api/partida/" + id + "/estado", cookie)).data.game;
        const opening = await view();
        const context = await browser.newContext({ isMobile: touch, hasTouch: touch, locale,
          viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
        try {
          await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
          await context.route("**/*", route => new URL(route.request().url()).origin === server.origin
            ? route.continue() : route.abort());
          const page = await context.newPage();
          page.setDefaultTimeout(7500);
          const orders = [];
          page.on("request", request => {
            if (request.method() === "POST" && request.url().includes("/orden?")) orders.push(request.postDataJSON().cmd);
          });
          await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
          await page.locator("#game-area").waitFor();
          await page.locator("#language").selectOption(locale);

          await activate(page, "#zoom-in", touch);
          if (!touch) await focus(page, "#zoom-in");
          const ratio = await contrast(page, zoomOut);
          await activate(page, "#zoom-out", touch);
          if (!touch) await focus(page, "#zoom-out");

          const dialogs = page.locator("#chart-point");
          assert.equal(await page.getByRole("button", { name: measure, exact: true }).count(), 1);
          await activate(page, "#chart-measure", touch);
          await focus(page, field("startX"));
          await page.getByRole("dialog", { name: measure, exact: true }).waitFor();
          const fits = await dialogs.evaluate(el => el.scrollWidth <= el.clientWidth &&
            el.getBoundingClientRect().width <= innerWidth && document.documentElement.scrollWidth <= innerWidth);
          assert.equal(fits, true);
          if (!touch) {
            await page.keyboard.press("Enter");
            assert(await dialogs.isVisible(), "A coordinate field must not implicitly submit");
          }
          await coordinates(page, touch, { startX: 10, startY: 10, x: 13, y: 14 });
          await dialogs.waitFor({ state: "hidden" });
          await focus(page, "#chart-measure");
          assert.match(await page.locator("#chart-measure-result").innerText(), /^5[.,]0/);
          await activate(page, "#chart-measure-clear", touch);
          await page.locator("#chart-measure-clear").waitFor({ state: "hidden" });
          if (!touch) await focus(page, "#chart-measure");

          await activate(page, row("yorktown"), touch);
          const order = () => page.locator("#fleet .base-row").evaluateAll(rows => rows.map(row => row.dataset.base));
          const before = await order();
          assert.equal(await page.getByRole("button", { name: moveUp, exact: true }).count(), 1);
          assert.equal(await page.getByRole("button", { name: moveDown, exact: true }).count(), 1);
          await activate(page, row("reorder-up"), touch);
          const after = await order();
          assert.equal(after.indexOf("yorktown"), before.indexOf("yorktown") - 1);
          if (!touch) await focus(page, row("reorder-up"));
          assert.match(await page.locator("#fleet-order-status").innerText(), /\d/);
          await activate(page, row("reorder-down"), touch);
          assert.deepEqual(await order(), before);
          assert.deepEqual(orders, [], "Measuring and sorting must not send commands");

          await activate(page, control("deploy-coordinates"), touch);
          await page.getByRole("dialog", { name: deploy, exact: true }).waitFor();
          await focus(page, field("x"));
          await coordinates(page, touch, { x: 0, y: 0 });
          assert(await dialogs.isVisible());
          assert((await page.locator("#chart-point-error").innerText()).length > 0);
          assert.deepEqual(orders, [], "An invalid deployment must not send commands");
          if (touch) await activate(page, "#chart-point-cancel", touch);
          else await page.keyboard.press("Escape");
          await focus(page, control("deploy-coordinates"));

          await activate(page, control("deploy-coordinates"), touch);
          const moved = await command(page, "deploy", () => coordinates(page, touch, { x: 222, y: 100 }));
          assert.deepEqual({ id: moved.id, pos: moved.pos }, { id: "yorktown", pos: { x: 222, y: 100 } });
          await dialogs.waitFor({ state: "hidden" });
          await focus(page, control("deploy-coordinates"));

          await activate(page, row("midway-pby-1"), touch);
          await activate(page, control("bearing"), touch);
          await activate(page, control("patrol-coordinates"), touch);
          await page.getByRole("dialog", { name: bearing, exact: true }).waitFor();
          const patrol = await command(page, "patrolSetup", () => coordinates(page, touch, { x: 76, y: 80 }));
          assert.equal(patrol.id, "midway-pby-1");
          assert.equal(patrol.field, "bearing");
          await dialogs.waitFor({ state: "hidden" });
          await focus(page, control("bearing"));

          await command(page, "restoreDeployment", () => activate(page, "#restore-deployment", touch));
          if (!touch) await focus(page, "#restore-deployment");
          const restored = await view();
          assert.deepEqual(restored.bases.yorktown.pos, opening.bases.yorktown.pos);
          assert.deepEqual(restored.flights["midway-pby-1"].opening, opening.flights["midway-pby-1"].opening);
          await command(page, "ready", () => activate(page, "#start", touch));
          await page.locator("#restore-deployment").waitFor({ state: "hidden" });
          await activate(page, row("yorktown"), touch);
          await activate(page, control("route"), touch);
          await activate(page, control("waypoint-coordinates"), touch);
          await page.getByRole("dialog", { name: waypoint, exact: true }).waitFor();
          await coordinates(page, touch, { x: 224, y: 102 });
          await focus(page, control("waypoint-coordinates"));
          assert.deepEqual(orders.map(order => order.kind), ["deploy", "patrolSetup", "restoreDeployment", "ready"]);
          await activate(page, control("undo"), touch);
          await page.locator(control("confirm")).waitFor({ state: "hidden" });
          await activate(page, control("waypoint-coordinates"), touch);
          await coordinates(page, touch, { x: 223, y: 102 });
          const route = await command(page, "course", () => activate(page, control("confirm"), touch));
          assert.deepEqual(route.route, [{ x: 223, y: 102 }]);
          if (!touch) await focus(page, "#feedback");
          t.diagnostic(locale + " at " + (touch ? "390 px with emulated touch" : "1440 px with keyboard") +
            ", active zoom out contrast " + ratio.toFixed(2) + ":1");
        } finally {
          await context.close();
        }
      }
    });
  });

test("Midway withdrawal waypoints stay in a localized draft until explicit confirmation",
  { skip: !process.env.CHROME_BIN, timeout: 180000 }, async t => {
    const { chromium } = require("playwright");
    const { openRoom } = require("./fixtures/g01/midway.cjs");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const withdrawalLabels = ["Ruta de retirada", "Withdrawal route", "Rückzugsroute", "撤退路线", "Rota de retirada"];
    for (const touch of [false, true]) {
      for (const [index, [locale, , , , waypoint]] of locales.entries()) {
        await t.test(locale + (touch ? " emulated touch" : " keyboard"), async t => {
          const { server, jp, id, view, act, advance, resume } = await openRoom(t);
          const ids = ["akagi-zero-1", "akagi-zero-2"];
          const { game: opening } = await view();
          const home = opening.bases.akagi.pos;
          const point = offset => ({ x: Math.round(home.x + offset), y: Math.round(home.y + 12) });
          const outbound = [point(20), point(70)];
          const result = await act(jp, { kind: "order", ids, order: { kind: "route", route: outbound } });
          assert.deepEqual(result.accepted, ids);
          const { game } = await advance(15);
          await resume();
          assert.equal(game.flights[ids[0]].state, "air");
          const wave = game.flights[ids[0]].package;
          assert.equal(game.flights[ids[1]].package, wave);
          assert(Number.isInteger(wave));
          const context = await browser.newContext({ isMobile: touch, hasTouch: touch, locale,
            viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
          t.after(() => context.close());
          const [name, value] = jp.split("=");
          await context.addCookies([{ name, value, url: server.origin }]);
          await context.route("**/*", route => new URL(route.request().url()).origin === server.origin
            ? route.continue() : route.abort());
          const page = await context.newPage();
          page.setDefaultTimeout(7500);
          const orders = [];
          page.on("request", request => {
            if (request.method() === "POST" && request.url().includes("/orden?")) orders.push(request.postDataJSON().cmd);
          });
          await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
          await page.locator("#game-area").waitFor();
          await page.locator("#language").selectOption(locale);
          await activate(page, row(ids[0]), touch);
          assert.equal(await page.getByRole("button", { name: withdrawalLabels[index], exact: true }).count(), 1);
          await activate(page, control("withdrawalRoute"), touch);
          await activate(page, control("waypoint-coordinates"), touch);
          await page.getByRole("dialog", { name: waypoint, exact: true }).waitFor();
          await focus(page, field("x"));
          const first = point(31), last = point(42);
          await coordinates(page, touch, first);
          await focus(page, control("waypoint-coordinates"));
          await activate(page, control("undo"), touch);
          await page.locator(control("confirm")).waitFor({ state: "hidden" });
          if (!touch) await focus(page, control("waypoint-coordinates"));
          for (const waypoint of [first, last]) {
            await activate(page, control("waypoint-coordinates"), touch);
            await coordinates(page, touch, waypoint);
          }
          assert.deepEqual(orders, []);
          const before = (await view()).game.flights[ids[0]];
          assert.equal(before.order.kind, "route");
          assert.deepEqual(before.order.route, outbound);
          const withdrawn = await command(page, "returnWave", () => activate(page, control("confirm"), touch));
          assert.deepEqual(withdrawn, { kind: "returnWave", wave, route: [first, last] });
          await page.locator(control("confirm")).waitFor({ state: "hidden" });
          if (!touch) await focus(page, "#feedback");
          assert.deepEqual(orders, [withdrawn]);
          const after = (await view()).game.flights[ids[0]];
          assert.deepEqual(after.elements[0].route, [first, last]);
        });
      }
    }
  });
