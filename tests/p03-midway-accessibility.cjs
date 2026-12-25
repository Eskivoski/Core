"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const axe = require("axe-core");
const { chromium } = require("playwright");
const { midway } = require("./scenario-fixture.cjs");
const { midwayOnly } = require("./fixtures/h06/pilot.cjs");
const { startPlayers } = require("./fixtures/h06/browser.cjs");
const { frame } = require("./fixtures/t07/browser.cjs");

// Expected UI strings are independent of the client catalog.
const locales = [
  ["es", "Midway 1942", "Crear partida", "Despliegue", "Ayuda", "Cerrar", "Volver al mapa",
    "Plegar grupos de Yorktown", "Contraste alto de la carta", "Volver a la sala de espera", "Volver al resultado", "Perspectiva", "Resultado de la batalla"],
  ["en", "Midway 1942", "Create game", "Deployment", "Help", "Close", "Back to map",
    "Collapse groups at Yorktown", "High chart contrast", "Back to lobby", "Back to results", "Perspective", "Battle result"],
  ["de", "Midway 1942", "Partie erstellen", "Aufstellung", "Hilfe", "Schließen", "Zurück zur Karte",
    "Gruppen bei Yorktown einklappen", "Hoher Kontrast der Karte", "Zurück zur Lobby", "Zurück zum Ergebnis", "Perspektive", "Schlachtergebnis"],
  ["zh-CN", "中途岛 1942", "创建对局", "部署", "帮助", "关闭", "返回地图",
    "收起 约克城号 的机群", "海图高对比度", "返回大厅", "返回战果", "视角", "战斗结果"],
  ["pt-BR", "Midway 1942", "Criar partida", "Posicionamento", "Ajuda", "Fechar", "Voltar ao mapa",
    "Recolher grupos de Yorktown", "Contraste alto da carta", "Voltar à sala de espera", "Voltar ao resultado", "Perspectiva", "Resultado da batalha"]
];
const lobbyPath = "/?scenarioId=" + midway;
const toggle = '#fleet [data-key="expand-yorktown"]';
const flight = '#fleet [data-key="yorktown-wildcat-1"]';

async function localeReady(scope, locale) {
  await scope.locator('html[lang="' + locale + '"]').waitFor({ state: "attached" });
}

async function focused(locator) {
  await locator.locator(":scope:focus").waitFor();
}

async function activate(page, locator, touch = false) {
  if (touch) return locator.tap();
  await locator.focus();
  await page.keyboard.press("Enter");
}

async function capture(page, name) {
  if (!process.env.P03_OUTPUT) return;
  await page.screenshot({ path: path.join(process.env.P03_OUTPUT, name + ".png") });
}

async function axeScan(page, include) {
  await page.evaluate(axe.source);
  const { violations, incomplete } = await page.evaluate(async include => {
    const report = await window.axe.run({ include });
    const details = list => list.map(({ id, nodes }) => [id, nodes.map(node => node.target)]);
    return { violations: details(report.violations), incomplete: details(report.incomplete) };
  }, include);
  assert.deepEqual(violations, []);
  return incomplete;
}

async function reflow(page, width) {
  const metrics = await page.evaluate(() => ({
    width: innerWidth, scrollWidth: document.documentElement.scrollWidth,
    outer: outerWidth, dpr: devicePixelRatio, scale: visualViewport.scale,
    cssZoom: getComputedStyle(document.documentElement).zoom
  }));
  assert.equal(metrics.width, width);
  assert.ok(metrics.scrollWidth <= width + 1, JSON.stringify(metrics));
  return metrics;
}

async function authenticated(page, p) {
  const response = await page.request.post(p.origin + p.basePath + "/api/access/email/verify", {
    data: { email: "host@example.test", token: "123456" }, headers: { "X-Midway": "1" }
  });
  assert.equal(response.status(), 200);
  const [access] = await Promise.all([
    page.waitForResponse(response => response.url() === p.origin + p.basePath + "/api/access?scenarioId=" + midway),
    page.goto(p.origin + p.basePath + lobbyPath)
  ]);
  const { signedIn, modes } = await access.json();
  assert.deepEqual([access.status(), signedIn, modes.includes("ai")], [200, true, true]);
  await page.locator("#new-room").waitFor();
}

async function createSolo(page, p, touch) {
  await page.locator("#game-mode").selectOption("ai");
  await activate(page, page.locator("#new-room button"), touch);
  await page.waitForURL(p.origin + p.basePath + "/partida/*");
  await page.locator("#game-area").waitFor();
}

test("P03 lobby, deployment, roster and general help in five languages", { timeout: 240000 }, async t => {
  const p = await midwayOnly(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  for (const width of [1440, 320, 390]) {
    const touch = width < 500;
    await t.test("Chrome at " + width + " CSS pixels", async () => {
      const context = await browser.newContext({ viewport: { width, height: 900 }, isMobile: touch, hasTouch: touch });
      try {
        await context.route("**/*", route => new URL(route.request().url()).origin === p.origin
          ? route.continue() : route.abort());
        const page = await context.newPage();
        page.setDefaultTimeout(10000);
        const el = selector => page.locator(selector);
        await authenticated(page, p);
        const lobby = p.origin + p.basePath + lobbyPath;
        const orders = [];
        page.on("request", request => {
          if (request.method() === "POST" && request.url().includes("/orden?")) orders.push(request.postDataJSON().cmd);
        });
        let roomPath;
        for (const [locale, title, create, deployment, help, close, back, collapse, contrast, returnLobby] of locales) {
          await el("#language").selectOption(locale);
          await localeReady(page, locale);
          assert.ok((await page.title()).includes(title));
          assert.equal(await page.getByRole("heading", { name: title, exact: true }).count(), 1);
          assert.equal(await page.getByRole("button", { name: create, exact: true }).count(), 1);
          await reflow(page, width);
          if (roomPath) {
            await activate(page, el('#my-games-list a[href="' + roomPath + '"]'), touch);
            await el("#game-area").waitFor();
          } else {
            await createSolo(page, p, touch);
            roomPath = page.url().slice(p.origin.length);
          }
          await localeReady(page, locale);
          assert.ok((await page.title()).includes(title));
          await focused(el("#game-heading"));
          assert.equal(await page.getByRole("heading", { name: deployment, exact: true }).count(), 1);
          if (await el(toggle).getAttribute("aria-expanded") === "false") await activate(page, el(toggle), touch);
          const number = (await el(toggle).innerText()).trim();
          assert.match(await el(toggle).ariaSnapshot(), new RegExp(collapse));
          assert.ok((await el(toggle).ariaSnapshot()).includes(number));
          assert.match(await el(toggle).ariaSnapshot(), /expanded/);
          if (touch) {
            const target = await el(toggle).boundingBox();
            assert.ok(target.width >= 44 && target.height >= 44, JSON.stringify(target));
          }
          await activate(page, el(flight), touch);
          assert.equal(await el(flight).getAttribute("aria-pressed"), "true");
          for (const selector of ["#fleet .base-button", flight, "#selection-title"]) {
            const face = el(selector).first().locator(".unit-counter");
            const { width, height } = await face.boundingBox();
            assert.deepEqual([width, height], [46, 42], selector);
          }
          assert.match(await el(flight).ariaSnapshot(), /VF-3.*13\/13.*\[pressed\]/);
          assert.equal(await page.getByRole("button", { name: back, exact: true }).count(), 0);
          if (!touch) {
            await focused(el(flight));
            await page.keyboard.press("Tab");
            assert.equal(await el(".map-return:focus").count(), 0);
          }
          if (locale === "en") {
            const disclosure = page.getByRole("button", { name: "Selection details" });
            const other = el('#fleet [data-key="yorktown-wildcat-2"]');
            await el("#multi").check();
            await activate(page, other, touch);
            const cards = el("#selected-aircraft .printed-counter");
            assert.equal(await cards.count(), 2);
            assert.deepEqual(await cards.evaluateAll(nodes => nodes.map(n => n.offsetWidth)), [46, 46]);
            assert.match(await cards.first().ariaSnapshot(), /img "VF-3 · .*Yorktown/);
            assert.equal(await cards.first().evaluate(card => getComputedStyle(card).boxShadow), "none");
            const finish = await cards.first().evaluate(card => getComputedStyle(card).backgroundImage);
            assert.match(finish, /^linear-gradient\(/);
            assert.doesNotMatch(finish, /radial-gradient|repeating-/);
            await activate(page, disclosure, touch);
            assert.equal(await disclosure.getAttribute("aria-expanded"), "false");
            assert.equal(await cards.first().isVisible(), false);
            assert.equal(await el(flight).getAttribute("aria-pressed"), "true");
            assert.equal(await other.getAttribute("aria-pressed"), "true");
            if (!touch) await focused(disclosure);
            await activate(page, disclosure, touch);
            assert.match(await disclosure.ariaSnapshot(), /\[expanded\]/);
            await cards.last().waitFor();
            await el("#multi").uncheck();
          }
          await activate(page, page.getByRole("button", { name: contrast, exact: true }), touch);
          assert.equal(await el("#map-contrast").getAttribute("aria-pressed"), "true");
          await activate(page, page.getByRole("button", { name: help, exact: true }), touch);
          const dialog = page.getByRole("dialog", { name: help, exact: true });
          await focused(dialog.getByRole("button", { name: close, exact: true }));
          assert.ok(await dialog.getByRole("heading", { level: 3 }).count() >= 4);
          if (locale === "de") {
            if (touch) {
              const target = await dialog.getByRole("button", { name: close, exact: true }).boundingBox();
              assert.ok(target.width >= 44 && target.height >= 44, JSON.stringify(target));
            }
            t.diagnostic("Help axe manual checks at " + width + ": " + JSON.stringify(await axeScan(page, ["#pane-help"])));
            await capture(page, "help-de-" + width);
          }
          if (touch) await dialog.getByRole("button", { name: close, exact: true }).tap();
          else await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
          await focused(el("#open-help"));
          if (locale === "de") t.diagnostic("Common controls axe manual checks at " + width + ": " +
            JSON.stringify(await axeScan(page, ["#game-header", "#setup", ".map-navigation", "#map-contrast"])));
          await activate(page, el("#map-contrast"), touch);
          await reflow(page, width);
          if (locale === "zh-CN") await capture(page, "setup-zh-" + width);
          await activate(page, page.getByRole("link", { name: returnLobby, exact: true }), touch);
          await page.waitForURL(lobby);
          await el("#new-room").waitFor();
          await localeReady(page, locale);
          assert.equal(await el("#language").inputValue(), locale);
        }
        assert.deepEqual(orders, [], "Inspecting the roster or map must not issue an order");
      } finally {
        await context.close();
      }
    });
  }
});

test("P03 finished Midway room from Play, replay and return to lobby", { timeout: 180000 }, async t => {
  const p = await midwayOnly(t);
  const players = await startPlayers(t, p);
  await players.readyHost();
  await players.readyGuest();
  const results = await players.restart([players.naval], true);
  await players.showResult(results);
  const [host, guest] = players.pages();
  for (const [page, touch] of [[host, false], [guest, true]]) {
    const room = frame(page);
    const loc = selector => room.locator(selector);
    const orders = [];
    page.on("request", request => {
      if (request.method() === "POST" && request.url().includes("/orden?")) orders.push(request.postDataJSON().cmd);
    });
    for (const [locale, , , , , , , , , , returnResult, perspective, result] of locales) {
      await loc("#language").selectOption(locale);
      await localeReady(room, locale);
      await activate(page, loc("#replay-toggle"), touch);
      await focused(loc("#replay-view"));
      assert.equal(await room.getByRole("combobox", { name: perspective, exact: true }).count(), 1);
      const timeline = loc("#replay-position");
      assert.match(await timeline.ariaSnapshot(), /^- slider ".+":/);
      const opening = await timeline.getAttribute("aria-valuetext");
      assert.match(opening, /^\d\d:\d\d:\d\d$/);
      if (!touch) {
        await timeline.focus();
        await page.keyboard.press("End");
        assert.notEqual(await timeline.getAttribute("aria-valuetext"), opening);
        await focused(timeline);
      }
      if (locale === "pt-BR") await capture(page, "replay-pt-" + (touch ? "390" : "1440"));
      await activate(page, room.getByRole("button", { name: returnResult, exact: true }), touch);
      await loc("#replay-controls").waitFor({ state: "hidden" });
      await focused(loc("#result-heading"));
      assert.equal(await room.getByRole("heading", { name: result, exact: true }).count(), 1);
    }
    await activate(page, loc(".new-game-link"), touch);
    await loc("#my-games-list a").first().waitFor();
    await localeReady(room, "pt-BR");
    assert.equal(await loc("#language").inputValue(), "pt-BR");
    const saved = loc('#my-games-list a[href*="' + players.naval.id + '"]');
    await activate(page, saved, touch);
    await loc("#result-heading").waitFor();
    assert.deepEqual(orders, [], "Inspecting the result or replay must not issue an order");
  }
});

test("P03 Chrome native 200 percent leaves the German lobby and help operable", { timeout: 90000 }, async t => {
  const p = await midwayOnly(t);
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "p03-chrome-"));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 }));
  fs.mkdirSync(path.join(profile, "Default"));
  const zoom = Math.log(2) / Math.log(1.2);
  fs.writeFileSync(path.join(profile, "Default", "Preferences"), JSON.stringify({
    partition: { default_zoom_level: { x: zoom, 0: zoom } }, profile: { default_zoom_level: zoom }
  }));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_BIN, viewport: null, args: ["--window-size=1440,900"]
  });
  try {
    await context.route("**/*", route => new URL(route.request().url()).origin === p.origin
      ? route.continue() : route.abort());
    const [page] = context.pages();
    await authenticated(page, p);
    await page.locator("#language").selectOption("de");
    const width = await page.evaluate(() => innerWidth);
    assert.ok(width >= 690 && width <= 720);
    const metrics = await reflow(page, width);
    assert.deepEqual([metrics.outer, metrics.dpr, metrics.scale, metrics.cssZoom], [1440, 2, 1, "1"]);
    await createSolo(page, p, false);
    await reflow(page, width);
    await page.locator("#map-contrast").click();
    await page.locator("#zoom-in").click();
    await page.locator("#open-help").click();
    if (process.env.P03_OUTPUT) {
      const session = await context.newCDPSession(page);
      try {
        const { data } = await session.send("Page.captureScreenshot", {
          format: "png", fromSurface: true, captureBeyondViewport: false
        });
        fs.writeFileSync(path.join(process.env.P03_OUTPUT, "native-200-de.png"), Buffer.from(data, "base64"));
      } finally {
        await session.detach();
      }
    }
    await page.locator("#pane-help button").click();
    await focused(page.locator("#open-help"));
    t.diagnostic(JSON.stringify(metrics));
  } finally {
    await context.close();
  }
});
