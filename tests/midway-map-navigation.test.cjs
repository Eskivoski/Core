"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { chartFlightFields, fixture, midway } = require("./scenario-fixture.cjs");

const output = process.env.B05_OUTPUT;
const flight = "yorktown-wildcat-1";

async function rooms(t) {
  const server = await fixture(t);
  const cookie = await server.login("host");
  const urls = {};
  for (const phase of ["play", "replay", "chat"]) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: phase === "chat" ? "pvp" : "ai", side: "us", speed: 4 }, 201);
    urls[phase] = "/pilot/partida/" + id + "?scenarioId=" + midway;
    if (phase === "chat") continue;
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    await server.stop();
    const file = path.join(server.saves, id + ".bin");
    const save = v8.deserialize(fs.readFileSync(file));
    const s = save.state;
    save.paused = true;
    save.pauseReason = "manual";
    s.time = 12;
    Object.assign(s.bases.yorktown, { pos: { x: 125, y: 94 }, deck: 82, disabledUntil: 22.25 });
    s.bases.hornet.pos = { x: 274, y: 85 };
    s.bases.akagi.pos = { x: 180, y: 112 };
    const f = s.flights[flight];
    f.state = "air";
    f.elements = [{ id: flight + "-1", group: flight, status: "air", ...chartFlightFields(save, f), pos: { x: 149, y: 106 },
      heading: .8, count: f.count, fuel: 80, kind: "patrol", route: [], returning: false, engagement: null }];
    if (phase === "replay") {
      const frame = {
        ...save.history[0], time: 12, ships: Object.values(s.bases),
        flights: Object.values(s.flights).map(g => ({ ...g, airborne: g.elements,
          pos: g.elements[0]?.pos ?? null, heading: g.elements[0]?.heading ?? 0 }))
      };
      const next = structuredClone(frame);
      next.time = 13;
      next.ships.find(b => b.id === "yorktown").pos = { x: 110, y: 82 };
      const last = structuredClone(next);
      last.time = 14;
      last.ships.find(b => b.id === "yorktown").hp = 0;
      save.history = [frame, next, last];
      s.phase = "end";
      s.time = 14;
      s.results = { winner: "draw", us: 20, jp: 20 };
    }
    fs.writeFileSync(file, v8.serialize(save));
    await server.start();
  }
  return { urls, server, cookie: await server.login("host") };
}

// Observe the real camera, projected anchors and pending orders without moving focus or scrolling.
function observe(source) {
  return source.replace("function renderMap() {", `
  const fillText = ctx.fillText;
  ctx.fillText = function (text, x, y, ...args) {
    if (text === "Midway" && this.font === "bold 14px Arial") {
      const m = this.measureText(text), halo = this.lineWidth / 2;
      window.nameInk = { left: x - m.actualBoundingBoxLeft - halo, right: x + m.actualBoundingBoxRight + halo,
        top: y - m.actualBoundingBoxAscent - halo, bottom: y + m.actualBoundingBoxDescent + halo };
    }
    return fillText.call(this, text, x, y, ...args);
  };
  $&
    window.nameInk = null;
    window.snapshot = () => ({
      nameInk: window.nameInk, heading: $("map-mode").textContent,
      camera: { ...camera }, width: canvas.width, height: canvas.height, scale: projection().scale,
      bounds: viewport.cameraBounds(projection().scale), selected: [...selection], mode, draft,
      marks: sprites.map(({ id, kind, p, bounds }) => ({ id, kind, p, bounds })),
      center: mapPosition({ x: canvas.width / 2, y: canvas.height / 2 }),
      top: canvas.getBoundingClientRect().top, bottom: canvas.getBoundingClientRect().bottom
    });`);
}
const read = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(window.snapshot()))));
const row = (page, id) => page.locator('#fleet button[data-key="' + id + '"]');
const close = (x, y) => assert(Math.abs(x - y) < 1e-6, x + " != " + y);
function centered(view, id, x, y) {
  assert.deepEqual(view.selected, [id]);
  close(view.center.x, x);
  close(view.center.y, y);
  const mark = view.marks.find(s => s.kind === "own" && s.id === id);
  close(mark.p.x, view.width / 2);
  close(mark.p.y, view.height / 2);
}
async function focusVisible(locator) {
  assert(await locator.evaluate(el => el === document.activeElement && el.matches(":focus-visible") &&
    parseFloat(getComputedStyle(el).outlineWidth) >= 2));
}
async function edit(page, field) {
  const before = await read(page);
  const input = page.locator(field);
  await input.fill("abcd");
  await input.press("Home");
  await input.press("ArrowRight");
  await input.press("x");
  assert.equal(await input.inputValue(), "axbcd");
  assert.deepEqual((await read(page)).camera, before.camera);
  await input.press("Escape");
}

async function perspectives(page) {
  const failures = [];
  for (const [lang, prefix] of Object.entries({ en: "Replay", de: "Wiedergabe", "zh-CN": "回放", "pt-BR": "Reprodução", es: "Repaso" })) {
    await page.locator("#language").selectOption(lang);
    for (const side of ["all", "jp", "us"]) {
      await page.locator("#replay-view").selectOption(side);
      const { heading, marks } = await read(page);
      const title = await page.locator("#replay-view option:checked").textContent();
      if (heading !== prefix + " · " + title) failures.push({ lang, side, title, heading });
      assert.equal(marks.some(m => m.id === "yorktown"), side !== "jp");
      assert.equal(marks.some(m => m.id === "akagi"), side !== "us");
    }
  }
  assert.deepEqual(failures, []);
}

function checkName(view, required = false) {
  const { nameInk: box, width, height, marks, center, scale } = view;
  if (required) assert(box, "the atoll has room for a complete name");
  if (!box) return;
  const island = marks.find(m => m.id === "midway");
  close(island.p.x, width / 2 + (137.5 - center.x) * scale);
  close(island.p.y, height / 2 + (100 - center.y) * scale);
  assert(box.left >= 0 && box.right <= width && box.top >= 0 && box.bottom <= height, JSON.stringify(box));
  for (const { id, bounds: b } of marks) {
    if (b && b.height >= 67) assert(box.right <= b.x || box.left >= b.x + b.width ||
      box.bottom <= b.y || box.top >= b.y + b.height, "chart name overlaps " + id);
  }
}

async function languages(page) {
  const names = [];
  for (const lang of ["en", "de", "zh-CN", "pt-BR", "es"]) {
    await page.locator("#language").selectOption(lang);
    const labels = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll(".map-navigation button:not(:disabled):not([hidden])")];
      return {
        width: document.documentElement.scrollWidth,
        labels: buttons.map(b => b.ariaLabel || b.textContent).concat(document.querySelector("#map-keys").textContent),
        valid: buttons.every(b => {
          const r = b.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && r.left >= 0 && r.right <= innerWidth &&
            (b.title && b.title === (b.ariaLabel || b.textContent));
        })
      };
    });
    assert.equal(labels.width, page.viewportSize().width);
    assert(labels.valid, lang);
    assert.equal(new Set(labels.labels).size, 5);
    names.push(labels.labels);
  }
  for (const i of [0, 4]) assert.equal(new Set(names.map(n => n[i])).size, 5);
}

test("Midway keyboard and touch navigation preserve selection, orders, zoom and replay perspective",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { urls, server, cookie } = await rooms(t);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [], orders = [], metrics = [], moves = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[320, 740], [390, 844], [1440, 900]]) {
      const touch = width < 600;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
        deviceScaleFactor: touch ? 2 : 1, locale: "es-ES", serviceWorkers: "block" });
      await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
      context.on("weberror", e => errors.push(e.error().message));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname.endsWith("/orden")) orders.push(route.request().postData());
        if (url.pathname !== "/pilot/game.js") return route.continue();
        const response = await route.fetch();
        await route.fulfill({ response, body: observe(await response.text()) });
      });
      const page = await context.newPage();
      const map = page.locator("#map");
      const activate = locator => touch ? locator.tap() : locator.click();
      const back = page.locator(".map-return");
      const center = page.locator("#map-center");
      for (const phase of ["play", "replay"]) {
        const capture = async label => {
          metrics.push({ width, phase, label, view: await read(page) });
          if (output) await page.screenshot({ path: path.join(output, phase + "-" + width + "-" + label + ".png") });
        };
        await page.goto(server.origin + urls[phase]);
        await map.waitFor();
        if (phase === "replay") {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-view").selectOption("us");
          if (width === 390) await t.test("the replay heading follows the filtered perspective in five locales",
            () => perspectives(page));
        }
        await row(page, "yorktown").press("Enter");
        await languages(page);
        for (let n = 0; n < 7; n++) await page.locator("#zoom-in").press("Enter");
        const zoom = (await read(page)).camera.zoom;
        close(zoom, 8.58 ** (7 / 8));
        const right = page.locator('[data-pan="ArrowRight"]');
        assert(await right.isDisabled());
        for (let n = 0; n < 3; n++) await map.press("ArrowRight");
        await row(page, "yorktown").press("Enter");
        await focusVisible(row(page, "yorktown"));
        const away = await read(page);
        assert(away.marks.find(s => s.id === "yorktown").p.x < 0);
        await page.keyboard.press("Tab");
        assert.equal(await back.count(), 0);
        await capture("list");
        await activate(center);
        await map.evaluate(el => el.scrollIntoView({ block: "center" }));
        await map.press("Tab");
        await map.focus();
        await focusVisible(map);
        const start = await read(page);
        assert(start.top >= 0 && start.bottom <= height);
        centered(start, "yorktown", 125, 94);
        close(start.camera.zoom, zoom);
        assert(!start.marks.some(s => s.id === "akagi"));
        await capture("center");
        moves.push({ view: start, required: true });
        for (const [key, x, y] of [["ArrowRight", 1, 0], ["ArrowDown", 0, 1], ["ArrowLeft", -1, 0], ["ArrowUp", 0, -1]]) {
          for (const target of [map, center]) {
            const before = await read(page);
            await target.press(key);
            const after = await read(page);
            moves.push({ view: after });
            close((after.center.x - before.center.x) * after.scale, x * after.width / 4);
            close((after.center.y - before.center.y) * after.scale, y * after.height / 4);
            assert.deepEqual(after.selected, start.selected);
            close(after.camera.zoom, zoom);
          }
        }
        await map.press("ArrowRight");
        await capture("pan");
        await activate(center);
        centered(await read(page), "yorktown", 125, 94);
        if (width === 320) {
          // Approach the top and left edges, then move the atoll fully out of view.
          for (const key of ["ArrowDown", "ArrowDown", "ArrowRight", "ArrowRight", "ArrowRight", "ArrowRight"]) {
            await map.press(key);
            const view = await read(page);
            const { x, y } = view.marks.find(m => m.id === "midway").p;
            moves.push({ view, required: x >= 0 && y >= 0 && x < view.width && y < view.height });
          }
          moves.at(-1).offscreen = true;
          await activate(center);
        }
        await activate(row(page, flight));
        await activate(center);
        centered(await read(page), flight, 149, 106);
        await activate(row(page, "hornet"));
        await activate(center);
        const edge = await read(page);
        close(edge.camera.x, -edge.bounds.x);
        await map.press("ArrowRight");
        assert.deepEqual((await read(page)).camera, edge.camera);
        await page.keyboard.press("Home");
        const overview = await read(page);
        assert.deepEqual(overview.camera, { zoom: 1, x: 0, y: 0 });
        assert.deepEqual(overview.selected, ["hornet"]);
        await capture("overview");
        await activate(page.locator("#zoom-in"));
        await activate(page.locator("#zoom-reset"));
        assert.deepEqual((await read(page)).camera, overview.camera);

        for (let n = 0; n < 5; n++) await page.locator("#zoom-in").press("Enter");
        await row(page, "yorktown").press("Enter");
        if (phase === "play") {
          await page.locator('#actions [data-key="route"]').press("Enter");
          await map.click({ position: { x: 60, y: 70 } });
          const route = await read(page);
          assert.equal(route.mode, "route");
          assert.equal(route.draft.length, 1);
          await activate(center);
          await map.press("ArrowLeft");
          await page.keyboard.press("Home");
          const restored = await read(page);
          assert.equal(restored.mode, route.mode);
          assert.deepEqual(restored.draft, route.draft);
          assert.deepEqual(restored.selected, route.selected);
          await page.locator('#actions [data-key="back"]').press("Enter");
          await row(page, "enterprise").press("Shift+Enter");
          await page.locator("#zoom-in").press("Enter");
          const multi = await read(page);
          assert.deepEqual(multi.selected, ["yorktown", "enterprise"]);
          assert.equal(await center.getAttribute("aria-disabled"), "true");
          await center.press("Enter");
          assert.deepEqual((await read(page)).camera, multi.camera);
          assert.deepEqual((await read(page)).selected, multi.selected);
        } else {
          const track = page.locator("#replay-position");
          await track.press("ArrowRight");
          await activate(center);
          centered(await read(page), "yorktown", 110, 82);
          await track.press("ArrowRight");
          const sunk = await read(page);
          assert.equal(await center.getAttribute("aria-disabled"), "true");
          await center.press("Enter");
          assert.deepEqual((await read(page)).camera, sunk.camera);
          await page.locator("#replay-view").selectOption("jp");
          assert.equal(await row(page, "yorktown").count(), 0);
          assert.equal(await center.getAttribute("aria-disabled"), "true");
          await row(page, "akagi").press("Enter");
          await activate(center);
          const japan = await read(page);
          centered(japan, "akagi", 180, 112);
          assert(!japan.marks.some(s => s.id === "yorktown"));
        }
      }
      if (!touch) {
        await page.goto(server.origin + urls.chat);
        await page.locator("#zoom-in").press("Enter");
        await page.locator("#chat-toggle").click();
        await edit(page, "#chat-input");
        await page.locator("#toggle-map-notes").click();
        await page.locator("#place-map-note").click();
        await map.click({ position: { x: 140, y: 210 } });
        await edit(page, "#note-input");
      }
      await context.close();
    }
    assert.deepEqual(orders, []);
    assert.deepEqual(errors, []);
    if (output) fs.writeFileSync(path.join(output, "navigation.json"), JSON.stringify({ chrome: browser.version(), metrics }, null, 2));
    await t.test("the chart name stays whole when returning to Yorktown and panning", () => {
      for (const { view, required, offscreen } of moves) {
        checkName(view, required);
        if (offscreen) assert.equal(view.nameInk, null);
      }
    });
  });
