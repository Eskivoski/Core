"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { chartFlightFields, fixture, midway } = require("./scenario-fixture.cjs");

const output = process.env.B03_OUTPUT;
const parent = "yorktown-wildcat-1", child = parent + "d1";
const service = "yorktown-sbd-1", launch = "midway-buffalo-1";
const delayed = "yorktown-wildcat-2";

// Keep the same offsets from Midway when the scenario chart grows.
function scenePoint(s, x, y) {
  const center = s.bases.midway.pos;
  return { x: center.x + x - 137.5, y: center.y + y - 100 };
}

async function rooms(t) {
  const server = await fixture(t, { legacyPresentation: true });
  const cookie = await server.login("host");
  const ids = [];
  for (const phase of ["play", "replay"]) {
    const { data: { id, scenario } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    ids.push({ phase, id, rulesVersion: scenario.rulesVersion, url: "/pilot/partida/" + id + "?scenarioId=" + midway });
  }
  await server.stop();
  for (const { id, phase } of ids) {
    const file = path.join(server.saves, id + ".bin");
    const save = v8.deserialize(fs.readFileSync(file));
    const s = save.state;
    s.time = 12;
    save.paused = true;
    save.pauseReason = "manual";
    Object.assign(s.bases.yorktown, { pos: scenePoint(s, 125, 94), deck: 82, disabledUntil: 22.25 });
    Object.assign(s.bases.akagi, { pos: scenePoint(s, 128, 108), deck: 64, disabledUntil: 35 });
    // Keep the legacy deadline scene independent of the opening patrol paths.
    for (const flight of Object.values(s.flights)) if (flight.state === "air") {
      Object.assign(flight, { state: "ready", elements: [] });
    }
    Object.assign(s.flights[service], { state: "service", until: 15.5, serviceRemaining: 3.5 });
    Object.assign(s.flights[launch], { state: "launching", until: 14.25, launchReadyAt: 14 });
    s.flights[delayed].firstLaunchAt = 30;
    const g = s.flights[parent];
    // An old launch deadline must not appear on an airborne counter.
    Object.assign(g, { state: "air", count: 7, until: 42, sorties: 1 });
    g.elements = [{ id: parent + "-1", group: parent, status: "air", ...chartFlightFields(save, g), pos: scenePoint(s, 149, 106),
      heading: .8, count: 7, fuel: 80, kind: "patrol", route: [], returning: false, engagement: null }];
    s.flights[child] = { ...g, id: child, name: { ...g.name, diverted: true }, home: "hornet", base: "hornet",
      initial: 6, count: 6, elements: [{ ...g.elements[0], id: child + "-1", group: child, count: 6, pos: scenePoint(s, 152, 87) }] };
    if (phase === "replay") {
      const frame = {
        ...save.history[0], time: s.time, ships: Object.values(s.bases),
        flights: Object.values(s.flights).map(({ id, type, name, side, base, home, origin, state, until, count, initial, elements }) => ({
          id, type, name, side, base, home, origin, state, until, count, initial, airborne: elements,
          pos: elements[0]?.pos ?? null, heading: elements[0]?.heading ?? 0
        }))
      };
      const next = structuredClone(frame);
      next.time = 13;
      next.flights.find(g => g.id === child).home = "enterprise";
      const closed = structuredClone(next);
      closed.time = 14;
      Object.assign(closed.ships.find(b => b.island), { runways: [0, 0, 0], disabledUntil: 16.5 });
      closed.flights.find(g => g.id === service).serviceBlocked = true;
      Object.assign(closed.flights.find(g => g.id === delayed), { state: "launching", base: "hornet" });
      delete closed.flights.find(g => g.id === delayed).until;
      const expired = structuredClone(next);
      expired.time = 22.25;
      save.history = [frame, next, closed, expired];
      s.phase = "end";
      s.time = expired.time;
      s.results = { winner: "draw", us: 20, jp: 20 };
    }
    fs.writeFileSync(file, v8.serialize(save));
  }
  await server.start();
  return { ids, server, cookie: await server.login("host") };
}

// Observe the actual glyphs, transforms, ink and hit regions. Only the
// threshold probes request exact factors between interactive levels.
function instrument(source) {
  return source.replaceAll("\r\n", "\n").replace("function renderMap() {", "$&\n    window.cards = [];")
    .replace("function paintCounter(sprite, box, layout) {", `$&
    const card = { id: sprite.id, ...box, width: layout.width, height: layout.height,
      p: sprite.p, bounds: sprite.bounds, text: [], profile: sprite.unit.counter.profile };
    window.cards.push(card);
    const { fillText, fill } = ctx;
    ctx.fillText = function (text, x, y, ...args) {
      const m = this.measureText(text);
      card.text.push({ text, x, y, font: this.font, ink: this.fillStyle, horizontal: !this.getTransform().b,
        left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight,
        top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent });
      return fillText.call(this, text, x, y, ...args);
    };
    ctx.fill = function (path) {
      if (!path) card.face = this.fillStyle;
      if (path && path === paths[sprite.unit.island ? "island" : sprite.unit.counter.silhouetteKey]) card.silhouette = this.fillStyle;
      return fill.apply(this, arguments);
    };
    try { drawCounter(sprite, box, layout); }
    finally { delete ctx.fillText; delete ctx.fill; }
  }
  function drawCounter(sprite, box, layout) {`)
    .replace("  function paintOperationalMarkers(furniture, symbolMetrics) {",
      "$&\n    window.furniture = furniture;\n    window.symbolMetrics = symbolMetrics;")
    .replace("    const scaleLabel = tr(\"mapScale\", scaleBar.miles);",
      `    const scaleLabel = window.scaleLabelOverride ?? tr("mapScale", scaleBar.miles);
    window.scaleBar = { miles: scaleBar.miles, width: endX - 18, label: scaleLabel };`)
    .replace("\n  localizePage();", `
  window.zoomTo = target => viewport.zoomWithButton(target / camera.zoom, resetZoom, renderMap);
  window.setScaleLabel = label => { window.scaleLabelOverride = label; renderMap(); };
  window.cameraAt = cursor => ({
    ...camera, anchor: mapPosition(cursor ? cursorPosition(cursor) : { x: canvas.width / 2, y: canvas.height / 2 })
  });
  window.readScale = () => {
    const t = projection();
    const start = t.to({ x: 100, y: 80 });
    const end = t.to({ x: 150, y: 80 });
    const barStart = { x: 18, y: canvas.height - 24 };
    const barEnd = { ...barStart, x: barStart.x + window.scaleBar.width };
    return {
      ...window.scaleBar, canvasWidth: canvas.width,
      silhouetteExtent: window.symbolMetrics.silhouetteExtent,
      tokenWidth: window.symbolMetrics.tokenWidth,
      fiftyPixels: end.x - start.x, fiftyMiles: mapPosition(end).x - mapPosition(start).x,
      barMiles: mapPosition(barEnd).x - mapPosition(barStart).x
    };
  };
  window.showTestPlayWarning = () => showPlayWarning({ status: "warning", now: 0, closesAt: 754000 });
  window.selectedOrder = () => game.flights[first()]?.order?.kind ?? null;
  window.snapshot = () => ({
    zoom: camera.zoom, selected: [...selection], time: (replayFrame() || game).time, paused,
    width: canvas.width, height: canvas.height, cards, furniture,
    marks: sprites.map(({ id, kind, bounds, p }) => ({ id, kind, bounds, world: mapPosition(p) }))
  });
  localizePage();`);
}

const read = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(window.snapshot()))));
const button = (page, id) => page.locator('#fleet button[data-key="' + id + '"]');
const card = (view, id) => view.cards.find(item => item.id === id);
const lines = item => {
  assert(item, "expected a visible counter");
  return item.text.map(entry => entry.text);
};
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

function checkLayout(view) {
  const occupied = [...view.furniture];
  for (const { id, bounds } of view.marks) if (bounds) {
    assert(!occupied.some(box => overlap(box, bounds)), JSON.stringify({ id, bounds, other: occupied.find(box => overlap(box, bounds)) }));
    occupied.push(bounds);
  }
  for (const c of view.cards) {
    assert(c.x >= 1 && c.y >= 1 && c.x + c.width + 1 <= view.width && c.y + c.height + 4 <= view.height);
    assert.deepEqual(c.bounds, { x: c.x - 1, y: c.y - 1, width: c.width + 2, height: c.height + 5 });
    assert(!overlap(c.bounds, { ...c.p, width: 1, height: 1 }), "the guide anchor stays outside its face");
    assert.equal(c.face, c.profile.face.toLowerCase());
    assert.equal(c.silhouette, c.profile.ink.toLowerCase());
    for (const [i, line] of c.text.entries()) {
      assert(line.horizontal && line.ink === c.silhouette);
      assert(line.left > c.x && line.right < c.x + c.width && line.top > c.y && line.bottom < c.y + c.height);
      assert(!c.text.slice(0, i).some(l => line.left < l.right && line.right > l.left && line.top < l.bottom && line.bottom > l.top));
      if (/^\d+\/\d+$/.test(line.text)) {
        assert.equal(line.y, c.text[0].y);
        assert(line.x > c.text[0].x && line.left > c.text[0].right);
      }
    }
  }
}

async function zoom(page, target) {
  await page.evaluate(target => window.zoomTo(target), target);
  const view = await read(page);
  assert(Math.abs(view.zoom - target) < .00001);
  return view;
}

async function checkZoomControls(page, touch) {
  const map = page.locator("#map");
  await map.scrollIntoViewIfNeeded();
  const box = await map.boundingBox();
  const cursor = { clientX: Math.round(box.x + box.width * .35), clientY: Math.round(box.y + box.height * .6) };
  const levels = Array.from({ length: 9 }, (_, i) => 8.58 ** (i / 8));
  const camera = point => page.evaluate(point => window.cameraAt(point), point);
  const initial = await camera();
  assert.equal(initial.zoom, 1);
  const size = page.viewportSize();
  async function checkScale(index) {
    assert.equal(await page.locator("#map-zoom-level").textContent(), `${index + 1}/9`);
    const bar = await page.evaluate(() => window.readScale());
    assert(Math.abs(bar.fiftyMiles - 50) < 1e-8);
    assert(Math.abs(bar.barMiles - bar.miles) < 1e-8);
    assert(Math.abs(bar.width - bar.fiftyPixels * bar.miles / 50) < 1e-8);
    assert.equal(bar.silhouetteExtent, 20);
    assert.equal(bar.tokenWidth, 46);
    assert.equal(bar.label, bar.miles + " mn");
    const round = [1, 2, 5, 10, 20, 50, 100, 200];
    assert(round.includes(bar.miles));
    for (const miles of round) {
      assert(Math.abs(bar.width - 93) <= Math.abs(bar.fiftyPixels * miles / 50 - 93) + 1e-8);
    }
    return bar;
  }
  const initialBar = await checkScale(0);
  const plus = await page.locator("#zoom-in").boundingBox();
  const level = await page.locator("#map-zoom-level").boundingBox();
  const minus = await page.locator("#zoom-out").boundingBox();
  assert(plus && level && minus && plus.x + plus.width <= level.x && level.x + level.width <= minus.x &&
    plus.y === minus.y && level.y > plus.y && level.y + level.height < plus.y + plus.height,
    "Zoom in (+), the level and zoom out (−) appear in that order on the same row");
  const longLabel = "Nautical miles along the current chart scale";
  await page.evaluate(label => window.setScaleLabel(label), longLabel);
  assert.deepEqual(await page.evaluate(() => window.readScale()), { ...initialBar, label: longLabel });
  await page.evaluate(() => window.setScaleLabel(undefined));
  for (const mode of touch ? ["touch"] : ["buttons", "wheel", "mixed"]) {
    let index = 0, wheel = mode === "wheel";
    for (const direction of [1, -1]) {
      // Include a redundant input at both limits, then reverse immediately.
      for (let i = 0; i < levels.length; i++) {
        if (mode === "mixed") wheel = !wheel;
        const point = wheel ? cursor : null;
        const before = await camera(point);
        if (wheel) {
          await page.mouse.move(cursor.clientX, cursor.clientY);
          await map.evaluate(canvas => {
            window.wheeled = false;
            canvas.addEventListener("wheel", e => { window.wheeled = e.defaultPrevented; }, { once: true });
          });
          await page.mouse.wheel(0, -100 * direction);
          await page.waitForFunction(() => window.wheeled);
        } else {
          const button = page.locator(direction > 0 ? "#zoom-in" : "#zoom-out");
          if (touch) await button.tap();
          else await button.click();
        }
        index = Math.max(0, Math.min(levels.length - 1, index + direction));
        const after = await camera(point);
        assert.equal(after.zoom, levels[index], mode + " at level " + index);
        if (index === 0) assert.deepEqual(await camera(), initial);
        else assert(Math.hypot(after.anchor.x - before.anchor.x, after.anchor.y - before.anchor.y) < 1e-8,
          wheel ? "wheel preserves pointer" : "buttons preserve center");
        const bar = await checkScale(index);
        if (mode === "buttons" || mode === "touch") {
          await page.setViewportSize({ width: size.width + 90, height: size.height + 70 });
          await page.waitForFunction(width => window.readScale().canvasWidth !== width, bar.canvasWidth);
          await checkScale(index);
          await page.setViewportSize(size);
          await page.waitForFunction(width => window.readScale().canvasWidth === width, bar.canvasWidth);
        }
      }
    }
  }
  await page.locator("#zoom-in")[touch ? "tap" : "click"]();
  const before = await camera();
  for (const modifier of ["ctrlKey", "metaKey"]) {
    assert(await map.evaluate((el, key) => el.dispatchEvent(new WheelEvent("wheel",
      { deltaY: -120, cancelable: true, [key]: true })), modifier));
    assert.deepEqual(await camera(), before);
  }
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1.5 });
    await page.waitForFunction(() => window.visualViewport.scale > 1);
    assert.deepEqual(await camera(), before);
    await checkScale(1);
  } finally {
    await cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
    await cdp.detach();
  }
  await page.locator("#zoom-reset")[touch ? "tap" : "click"]();
  assert.deepEqual(await camera(), initial);
}

async function select(page, id) {
  await button(page, id).press("Enter");
  await page.waitForFunction(id => window.snapshot().selected[0] === id, id);
  assert.equal(await button(page, id).evaluate(el => el === document.activeElement), true);
  return read(page);
}

test("Midway zoom keeps projected counters and simulation deadlines legible in play and replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { server, cookie, ids } = await rooms(t);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [], metrics = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[320, 740], [390, 844], [1440, 900]]) {
      const touch = width < 600, near = touch ? 7 : 6;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
        deviceScaleFactor: touch ? 2 : 1, locale: "es-ES", serviceWorkers: "block" });
      context.setDefaultTimeout(7500);
      await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
      context.on("weberror", e => errors.push(e.error().message));
      await context.route("**/*", async route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        if (url.pathname !== "/pilot/game.js") return route.continue();
        const response = await route.fetch();
        await route.fulfill({ response, body: instrument(await response.text()) });
      });
      const page = await context.newPage();
      for (const { phase, url, id: roomId, rulesVersion } of ids) {
        const replay = phase === "replay";
        const missionDeadline = page.locator("#selection-mission-deadline");
        const checkMissionDeadline = async () => {
          await missionDeadline.filter({ hasText: /^Sin plazo de misión conocido$/ }).waitFor();
        };
        const capture = async (label, view) => {
          checkLayout(view);
          metrics.push({ phase, viewportWidth: width, label, ...view });
          if (output) await page.locator("#map").screenshot({ path: path.join(output, phase + "-" + width + "-" + label + ".png") });
        };
        await page.goto(server.origin + url);
        await page.locator("#game-area").waitFor();
        await page.locator("#language").selectOption("es");
        if (replay) {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption("us");
        }
        await checkZoomControls(page, touch);
        await select(page, "yorktown");
        await checkMissionDeadline();
        for (const target of [2.99, 3.01, near - .01, near + .01]) {
          const view = await zoom(page, target);
          await capture(target.toFixed(2), view);
          assert.deepEqual(view.selected, ["yorktown"]);
          assert.equal(view.time, 12);
          assert(!view.marks.some(m => m.id === "akagi"));
          const ship = card(view, "yorktown");
          if (target < 3) assert.equal(view.cards.length, 0);
          else if (target < near) {
            assert.equal(ship.height, 62);
            assert.deepEqual(lines(ship), ["CV-5", "TF 17"]);
          } else {
            assert(ship.height >= 100);
            assert.deepEqual(lines(ship), ["CV-5", "TF 17", "Cubierta 10:15"]);
          }
          assert(Math.abs(view.marks.find(m => m.id === "yorktown").world.x - (rulesVersion === 4 ? 180 : 125)) < 1e-8);
          assert(!view.cards.some(c => c.id !== "yorktown" && lines(c).some(l => l.includes(":"))));
        }
        const deck = card(await select(page, service), "yorktown");
        assert(deck, "the deck remains selectable beside the service counter");
        const canvas = page.locator("#map");
        const position = { x: deck.x + 10, y: deck.y + 10 };
        if (touch) await canvas.tap({ position }); else await canvas.click({ position });
        assert.deepEqual((await read(page)).selected, ["yorktown"]);
        assert.match(await button(page, "yorktown").locator(".unit-counter").getAttribute("aria-label"), /Cubierta 10 min 15 s/);
        for (const [id, clock] of [[service, "Rearme 03:30"], [launch, "Salida 02:15"]]) {
          const view = await select(page, id);
          await checkMissionDeadline();
          await capture(id, view);
          // Edition 1 suspends live service on a closed carrier deck.
          // Replay uses the recorded serviceBlocked flag of each frame.
          if (!replay && rulesVersion >= 3 && id === service) {
            assert.equal(card(view, id), undefined);
            assert.doesNotMatch(await button(page, id).locator(".unit-counter").getAttribute("aria-label"), /min|NaN/);
            continue;
          }
          assert(lines(card(view, id)).includes(clock));
          const base = view.marks.find(m => m.id === (id === service ? "yorktown" : "midway"));
          assert.deepEqual(view.marks.find(m => m.id === id).world, base.world);
        }
        const air = await select(page, parent);
        await checkMissionDeadline();
        await capture("air", air);
        assert(card(air, parent).height >= 100);
        assert.deepEqual(lines(card(air, parent)), ["VF-3", "Yorktown"]);
        if (!await button(page, child).isVisible()) await button(page, "expand-hornet").press("Enter");
        const diverted = await select(page, child);
        await capture("diversion", diverted);
        assert.deepEqual(lines(card(diverted, child)), ["VF-3", "Hornet"]);
        if (replay) {
          const track = page.locator("#replay-position");
          await track.press("ArrowRight");
          await checkMissionDeadline();
          assert.deepEqual(lines(card(await read(page), child)), ["VF-3", "Enterprise"]);
          const next = await select(page, "yorktown");
          assert(lines(card(next, "yorktown")).includes("Cubierta 09:15"));
          await track.press("ArrowRight");
          const closed = await select(page, "midway");
          await capture("closed", closed);
          assert(lines(card(closed, "midway")).includes("Pista 02:30"));
          for (const id of [service, launch, delayed]) {
            assert(!card(await select(page, id), id), "no clock on suspended, blocked or undated operations");
            assert.doesNotMatch(await button(page, id).locator(".unit-counter").getAttribute("aria-label"), /min|NaN/);
          }
          await page.locator("#replay-view").selectOption("jp");
          assert(!card(await read(page), "midway"));
          assert.equal(await button(page, "midway").count(), 0);
          await page.locator("#replay-view").selectOption("us");
          await select(page, "yorktown");
          await track.press("End");
          assert.deepEqual(lines(card(await read(page), "yorktown")), ["CV-5", "TF 17"]);
          await track.press("Home");
          assert(lines(card(await read(page), "yorktown")).includes("Cubierta 10:15"));
          await page.locator("#replay-view").selectOption("jp");
          const other = await select(page, "akagi");
          await checkMissionDeadline();
          await capture("jp", other);
          assert(!other.marks.some(m => m.id === "yorktown"));
          assert(lines(card(other, "akagi")).includes("Cubierta 23:00"));
          assert(!other.cards.some(c => c.id === "midway" || c.id === "yorktown"));
        } else {
          assert(lines(card(await select(page, delayed), delayed)).includes("Lista en 18:00"));
          await select(page, "yorktown");
          for (const [locale, text] of [["de", "Deck"], ["zh-CN", "甲板"], ["pt-BR", "Convés"], ["en", "Deck"], ["es", "Cubierta"]]) {
            await page.locator("#language").selectOption(locale);
            const view = await read(page);
            checkLayout(view);
            assert(lines(card(view, "yorktown")).includes(text + " 10:15"));
          }
          if (width === 1440) {
            const api = "/pilot/api/partida/" + roomId;
            const state = async () => (await server.request(api + "/estado", cookie)).data;
            const order = async cmd => {
              const { epoch, revision } = await state();
              return (await server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() })).data;
            };
            const before = await read(page);
            await page.locator("#live-speed").selectOption("2");
            await page.waitForFunction(() => document.getElementById("live-speed").value === "2" &&
              !document.getElementById("live-speed").disabled);
            assert.equal((await state()).speed, 2);
            assert.deepEqual(card(await read(page), "yorktown"), card(before, "yorktown"));
            await checkMissionDeadline();
            await page.locator("#pause").click();
            await page.waitForFunction(() => window.snapshot().time > 12);
            await page.locator("#pause").click();
            await page.waitForFunction(() => window.snapshot().paused);
            const frozen = await read(page);
            const seconds = (22.25 - frozen.time) * 60;
            const fmt = n => String(n).padStart(2, "0");
            assert(lines(card(frozen, "yorktown")).includes("Cubierta " + fmt(Math.floor(seconds / 60)) + ":" + fmt(seconds % 60)));
            await page.waitForTimeout(1100);
            assert.deepEqual(card(await read(page), "yorktown"), card(frozen, "yorktown"));
            await checkMissionDeadline();
            await capture("paused", frozen);
            await select(page, delayed);
            for (const mission of [{ kind: "patrol" }, { kind: "route", route: [{ x: 130, y: 95 }] }]) {
              await order({ kind: "order", ids: [delayed], order: mission });
              assert.equal((await state()).game.flights[delayed].order.kind, mission.kind);
              await page.waitForFunction(kind => window.selectedOrder() === kind, mission.kind);
              await checkMissionDeadline();
            }
            await order({ kind: "cancel", ids: [delayed] });
            assert.equal((await state()).game.flights[delayed].order, null);
            await page.waitForFunction(() => window.selectedOrder() === null);
            await select(page, "yorktown");
            await page.evaluate(() => window.showTestPlayWarning());
            assert.match(await page.locator("#play-session-time").textContent(), /^12:34$/);
            await checkMissionDeadline();
            assert.deepEqual(card(await read(page), "yorktown"), card(frozen, "yorktown"));
          }
        }
      }
      await context.close();
    }
    assert.deepEqual(errors, []);
    if (output) fs.writeFileSync(path.join(output, "zoom.json"), JSON.stringify({ chrome: browser.version(), metrics }, null, 2));
  });
