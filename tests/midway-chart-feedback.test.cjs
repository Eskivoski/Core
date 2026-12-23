"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { fixture, midway } = require("./scenario-fixture.cjs");

const output = process.env.B06_OUTPUT;
const zoomAtStep = step => `Zoom ${Math.round(100 * 8.58 ** (step / 8))}%`;

async function rooms(t) {
  const server = await fixture(t);
  const cookie = await server.login("host");
  const urls = {}, files = {};
  for (const name of ["us", "jp", "replay", "chat"]) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: name === "chat" ? "pvp" : "ai", side: name === "jp" ? "jp" : "us", speed: 4 }, 201);
    urls[name] = "/pilot/partida/" + id + "?scenarioId=" + midway;
    if (name === "chat") continue;
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    files[name] = path.join(server.saves, id + ".bin");
  }
  await server.stop();
  for (const [name, file] of Object.entries(files)) {
    const save = v8.deserialize(fs.readFileSync(file));
    const s = save.state;
    save.paused = true;
    save.pauseReason = "manual";
    s.time = 12;
    s.bases.yorktown.pos = { x: 125, y: 94 };
    s.bases.hornet.pos = { x: 274, y: 85 };
    s.bases.akagi.pos = { x: 110, y: 100 };
    s.events.us.unshift({ key: "evHitClosed", args: ["Yorktown", 1], side: "us", unit: "yorktown", time: 12 });
    if (name === "replay") {
      const first = { ...save.history[0], time: 12, ships: Object.values(s.bases) };
      const last = structuredClone(first);
      last.time = 13;
      last.ships.find(ship => ship.id === "yorktown").hp = 0;
      save.history = [first, last];
      Object.assign(s, { phase: "end", time: 13, results: { winner: "draw", us: 20, jp: 20 } });
    }
    fs.writeFileSync(file, v8.serialize(save));
  }
  await server.start();
  return { urls, server, cookie: await server.login("host") };
}

// Observe the unmodified page, including native status semantics in Chrome.
async function accessibility(page, cdp) {
  const { nodes } = await cdp.send("Accessibility.getFullAXTree");
  const description = await page.locator("#map-view").textContent();
  const keys = await page.locator("#map-keys").textContent();
  const canvas = nodes.find(n => n.role.value === "image" && n.description?.value === description + " " + keys);
  assert(canvas, description);
  const live = nodes.find(n => n.role.value === "status" && n.childIds.some(id =>
    nodes.some(child => child.nodeId === id && child.name?.value?.startsWith("Marker centered"))));
  assert(live);
  const properties = Object.fromEntries(live.properties.map(p => [p.name, p.value.value]));
  assert.equal(properties.live, "polite");
  assert.equal(properties.atomic, true);
  return { name: canvas.name.value, description: canvas.description.value, properties };
}

async function audit(page) {
  await page.evaluate(require("axe-core").source);
  const result = await page.evaluate(async () => {
    const { violations, incomplete, passes } = await window.axe.run({
      include: [".map-navigation", "#map", "#map-status", "#replay-controls"]
    });
    return { violations: violations.map(v => v.id), incomplete: incomplete.map(v => v.id), passes: passes.length };
  });
  assert.deepEqual(result.violations, []);
  return result;
}

test("Midway describes the current chart and announces only settled navigation in the active perspective",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { urls, server, cookie } = await rooms(t);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [], evidence = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      const touch = width < 600;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
        deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
      await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
      context.on("weberror", e => errors.push(e.error().message));
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.pathname.endsWith("/orden")) errors.push("unexpected order");
        return url.origin === server.origin ? route.continue() : route.abort();
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const map = page.locator("#map");
      const view = page.locator("#map-view");
      const status = page.locator("#map-status");
      const activate = selector => touch ? page.locator(selector).tap() : page.locator(selector).press("Enter");
      const messages = () => page.evaluate(() => window.messages.splice(0));
      const open = async name => {
        await page.goto(server.origin + urls[name]);
        await map.waitFor();
        await page.locator("#language").selectOption("en");
        assert.equal(await status.textContent(), "");
        await status.evaluate(node => {
          window.messages = [];
          new MutationObserver(records => {
            for (const record of records) for (const child of record.addedNodes) {
              if (child.textContent) window.messages.push(child.textContent);
            }
          }).observe(node, { childList: true });
        });
      };
      const expectOne = async (label, expected) => {
        await page.waitForFunction(() => window.messages.length, null, { timeout: 3000 });
        const actual = await messages();
        assert.equal(actual.length, 1, JSON.stringify(actual));
        if (typeof expected === "string") assert.equal(actual[0], expected);
        else assert.match(actual[0], expected);
        evidence.push({ width, label, actual, description: await view.textContent() });
      };
      const quiet = async () => {
        // Longer than the live region's settling interval.
        await page.waitForTimeout(320);
        assert.deepEqual(await messages(), []);
      };

      await open("us");
      assert.equal(await view.textContent(), "United States · Map overview");
      await page.waitForResponse(r => r.url().includes("/estado?"));
      await quiet();
      await activate("#zoom-in");
      await expectOne("zoom in", `${zoomAtStep(1)} · center`);
      await activate("#zoom-out");
      await expectOne("zoom out", "Map overview");
      await page.locator("#zoom-in").focus();
      await page.keyboard.down("Enter");
      await quiet();
      for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
      await quiet();
      await page.keyboard.up("Enter");
      await expectOne("held zoom", `${zoomAtStep(7)} · center`);
      await map.focus();
      await page.keyboard.down("ArrowRight");
      await quiet();
      for (let i = 0; i < 5; i++) await page.keyboard.down("ArrowRight");
      await quiet();
      await page.keyboard.up("ArrowRight");
      await expectOne("held pan", `View moved · ${zoomAtStep(7)} · east`);
      await activate("#map-center");
      await expectOne("center", `Marker centered · ${zoomAtStep(7)} · center`);
      assert(await page.locator('[data-pan="ArrowLeft"]').isDisabled());
      await map.press("ArrowLeft");
      await expectOne("pan", `View moved · ${zoomAtStep(7)} · center`);
      assert.equal(await page.locator(".map-return").count(), 0);
      await activate("#map-center");
      await expectOne("recenter", /^Marker centered · /);
      await map.focus();
      assert(await map.evaluate(node => document.activeElement === node));
      const tree = await accessibility(page, cdp);
      evidence.push({ width, tree, axe: output && await audit(page) });
      if (output) await page.screenshot({ path: path.join(output, "center-" + width + ".png") });
      await activate('#fleet [data-key="hornet"]');
      await activate("#map-center");
      await expectOne("clamped center", /^Map edge limits centering · /);
      await map.press("ArrowRight");
      await expectOne("pan limit", `Pan limit reached · ${zoomAtStep(7)} · east`);
      await activate("#urgent-locate");
      await expectOne("locate without alert text", `Marker centered · ${zoomAtStep(7)} · center`);
      await map.press("Home");
      await expectOne("overview", "Map overview");
      assert.equal(await page.locator(".map-return").count(), 0);

      if (!touch) {
        await map.scrollIntoViewIfNeeded();
        const box = await map.boundingBox();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -100);
        await expectOne("wheel burst", `${zoomAtStep(6)} · center`);
        await page.mouse.down();
        await page.mouse.move(x - 100, y + 50, { steps: 10 });
        await quiet();
        await page.mouse.up();
        await expectOne("drag end", `View moved · ${zoomAtStep(6)} · center`);
      }
      await open("jp");
      assert.equal(await view.textContent(), "Japan · Map overview");
      await activate("#zoom-in");
      await expectOne("Japan", `${zoomAtStep(1)} · center`);
      await open("replay");
      await activate("#replay-toggle");
      await expectOne("open replay", "Replay · United States");
      const perspective = page.locator("#replay-view");
      const time = page.locator("#replay-time");
      assert.equal(await time.getAttribute("aria-live"), "off");
      assert.equal(await time.textContent(), await page.locator("#replay-position").getAttribute("aria-valuetext"));
      for (const [locale, overview] of Object.entries({ de: "Kartenübersicht", "zh-CN": "地图全览",
        "pt-BR": "Visão geral do mapa", es: "Vista general del mapa", en: "Map overview" })) {
        await page.locator("#language").selectOption(locale);
        assert.equal(await status.textContent(), "");
        for (const side of ["jp", "all", "us"]) {
          await perspective.selectOption(side);
          const title = await page.locator("#map-mode").textContent();
          assert(title.endsWith(" · " + await page.locator("#replay-view option:checked").textContent()));
          assert.equal(await view.textContent(), title + " · " + overview);
          await expectOne(locale + " " + side, title);
          if (locale === "es" && side === "all" && output) {
            evidence.push({ width, label: "Replay controls", axe: await audit(page) });
          }
        }
      }
      await perspective.focus();
      await page.keyboard.down("ArrowDown");
      await quiet();
      await page.keyboard.down("ArrowUp");
      await page.keyboard.up("ArrowUp");
      await page.keyboard.up("ArrowDown");
      await expectOne("keyboard perspective", "Replay · United States");
      // Queue a wheel update and replace the perspective in the same task.
      await page.evaluate(() => {
        document.querySelector("#map").dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
        const selector = document.querySelector("#replay-view");
        selector.value = "jp";
        selector.dispatchEvent(new Event("change"));
      });
      await expectOne("replace pending feedback", "Replay · Japan");
      assert.match(await view.textContent(), new RegExp(`^Replay · Japan · ${zoomAtStep(1)}`));
      await quiet();
      await activate("#zoom-reset");
      await expectOne("reset", "Map overview");
      await perspective.selectOption("us");
      await expectOne("switch back", "Replay · United States");
      await activate('#fleet [data-key="yorktown"]');
      await activate("#zoom-in");
      await expectOne("replay zoom", `${zoomAtStep(1)} · center`);
      const firstTime = await time.textContent();
      await page.locator("#replay-position").press("ArrowRight");
      await quiet();
      assert.notEqual(await time.textContent(), firstTime);
      assert.equal(await time.textContent(), await page.locator("#replay-position").getAttribute("aria-valuetext"));
      await page.locator("#map-center").press("Enter");
      await expectOne("center without marker", /^No marker to center · /);
      await activate("#replay-play");
      await quiet();
      assert.equal(await status.textContent(), "");
      assert.equal(await time.textContent(), firstTime);
      await activate("#replay-toggle");
      await quiet();
      assert.equal(await status.textContent(), "");
      assert.equal(await view.textContent(), `United States · ${zoomAtStep(1)} · center`);

      if (!touch) {
        await open("chat");
        await page.locator("#chat-toggle").click();
        const input = page.locator("#chat-input");
        await input.fill("abcd");
        for (const key of ["Home", "ArrowRight", "x"]) await input.press(key);
        assert.equal(await input.inputValue(), "axbcd");
        await quiet();
        // Queue feedback just before the next poll revokes this session.
        await page.route(/\/estado\?/, async route => {
          await page.evaluate(() => {
            document.querySelector("#zoom-in").click();
            const observer = new MutationObserver(() => {
              if (document.body.hidden) sessionStorage.setItem("revoked", JSON.stringify([
                document.querySelector("#map-view").textContent, document.querySelector("#map-status").textContent
              ]));
            });
            observer.observe(document.body, { attributes: true, attributeFilter: ["hidden"] });
          });
          await route.fulfill({ status: 401, json: { error: "session_changed" } });
        }, { times: 1 });
        await page.waitForURL(url => !url.pathname.includes("/partida/"), { timeout: 5000 });
        assert.deepEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem("revoked"))), ["", ""]);
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
    if (output) fs.writeFileSync(path.join(output, "feedback.json"),
      JSON.stringify({ chrome: browser.version(), axe: require("axe-core").version, evidence }, null, 2));
  });
