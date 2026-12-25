"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { chartFlightFields, fixture, midway } = require("./scenario-fixture.cjs");

const root = path.join(__dirname, "..");
const output = process.env.B02_OUTPUT;
const baseline = process.env.B02_BASELINE;
const parentId = "yorktown-wildcat-1";
const childId = parentId + "d1";
const sizes = [[320, 740], [390, 844], [1440, 900]];

async function denseRooms(t) {
  const server = await fixture(t, { legacyPresentation: true });
  const cookie = await server.login("host");
  async function create() {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    return { api, file: path.join(server.saves, id + ".bin"), url: "/pilot/partida/" + id + "?scenarioId=" + midway };
  }
  const live = await create();
  const review = await create();
  await server.stop();
  for (const room of [live, review]) {
    const saved = v8.deserialize(fs.readFileSync(room.file));
    const s = saved.state;
    const point = (x, y) => ({ x, y });
    const parent = s.flights[parentId];
    const childCount = Math.floor(parent.count / 2);
    parent.count -= childCount;
    s.flights[childId] = { ...parent, id: childId, base: "hornet", home: "hornet", count: childCount,
      initial: childCount, name: { ...parent.name, diverted: true } };
    Object.assign(s.bases.yorktown, { pos: point(274, 85), route: [point(245, 100)], disabledUntil: 22 });
    s.bases.hornet.pos = point(139, 103);
    s.bases.enterprise.pos = point(137, 103);
    Object.values(s.bases).filter(b => b.side === "jp").forEach((b, i) => { b.pos = point(125 + i * 2, 105); });
    Object.values(s.flights).forEach((g, i) => {
      const pos = g.id === parentId ? point(105, 78) : g.id === childId ? point(170, 114) :
        point(137 + (i % 5) * 2, 99 + i % 4);
      g.state = "air";
      g.order = null;
      g.elements = [{ id: g.id + "e1", group: g.id, status: "air", ...chartFlightFields(saved, g), pos, heading: i * .38, count: g.count,
        fuel: 80, kind: "patrol", route: [], returning: false, engagement: g.id === parentId ? {} : null }];
    });
    s.intel.us = {
      "naval-test": { id: "naval-test", kind: "naval", label: "Crucero observado", unitType: "cruiser",
        pos: point(140, 101), live: false, seen: 10, heading: .2, source: "visual" },
      "radar-test": { id: "radar-test", kind: "air", pos: point(142, 100), live: true, seen: 12, number: 7, source: "radar" }
    };
    const alert = { key: "evHitClosed", args: ["Yorktown", 1], side: "us", unit: "yorktown", time: 12 };
    s.events.us.unshift(alert);
    s.reports.push(alert);
    const frame = {
      ...saved.history[0], time: 12, ships: Object.values(s.bases),
      flights: Object.values(s.flights).map(g => ({ ...g, pos: g.elements[0].pos, heading: g.elements[0].heading,
        airborne: g.elements.map(e => ({ ...e, engaged: Boolean(e.engagement) })) })),
      contacts: { us: Object.values(s.intel.us), jp: [] }
    };
    saved.history = [frame];
    s.time = 12;
    saved.paused = true;
    saved.pauseReason = "manual";
    if (room === review) {
      s.phase = "end";
      s.time++;
      s.results = { winner: "draw", us: 20, jp: 20 };
      saved.history.push({ ...frame, time: 13, flights: frame.flights.map(g => ({ ...g, pos: { ...g.pos, x: g.pos.x + 1 } })) });
    }
    fs.writeFileSync(room.file, v8.serialize(saved));
  }
  await server.start();
  return { server, live, review, cookie: await server.login("host") };
}

// Test-only probes read the canvas and the hit rectangles used by the browser.
// Baseline and revised paint operations use the same silhouette and glyph bounds.
function observeCanvas() {
  const prototype = CanvasRenderingContext2D.prototype;
  const fillText = prototype.fillText;
  const roundRect = prototype.roundRect;
  prototype.fillText = function (text, x, y, ...args) {
    if (this.canvas.id === "map" && window.mapDraw && (/^600 \d+px system-ui$/.test(this.font) ||
        ["Midway", "Carta de prueba"].includes(text))) {
      const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
        actualBoundingBoxAscent: top, actualBoundingBoxDescent: bottom } = this.measureText(text);
      window.mapDraw.labels.push({ text, x: x - left - 2, y: y - top - 2, width: left + right + 4, height: top + bottom + 4 });
    }
    return fillText.call(this, text, x, y, ...args);
  };
  prototype.roundRect = function (x, y, width, height, ...args) {
    if (this.canvas.id === "map" && window.mapDraw && width === 68 && height === 62) {
      const shadow = window.mapDraw.shadow;
      window.mapDraw.shadow = !shadow;
      if (!shadow) window.mapDraw.cards.push({ x: x - 1, y: y - 4, width: width + 2, height: height + 5 });
    }
    return roundRect.call(this, x, y, width, height, ...args);
  };
}

function instrument(source) {
  return source.replaceAll("\r\n", "\n").replace("function paintIcon(type, p, heading, color, scale = 1, outline = oceanColor) {", `$&
    const silhouette = paths[profileFor(type)];
    if (window.mapDraw && silhouette) {
      const key = [type, heading, scale].join(":");
      const box = window.iconBoxes[key] ??= window.measureIcon(silhouette, heading ?? 0, scale, M.TYPES[type]?.scout);
      window.mapDraw.icons.push({ ...box, x: box.x + p.x, y: box.y + p.y });
    }`)
    .replace("function renderMap() {", "$&\n    window.mapDraw = { icons: [], labels: [], cards: [] };")
    .replace("function paintOperationalMarkers(furniture, symbolMetrics) {", "$&\n    window.mapDraw.furniture = [...furniture];")
    .replace("  localizePage();\n  connect();", `  window.iconBoxes = {};
  window.measureIcon = (silhouette, heading, scale, scout) => {
    const probe = new OffscreenCanvas(80, 80).getContext("2d", { willReadFrequently: true });
    probe.translate(40, 40);
    probe.save();
    probe.rotate(heading);
    probe.scale(scale, scale);
    probe.lineJoin = "round";
    probe.lineWidth = 1.5 / scale;
    probe.stroke(silhouette);
    probe.fill(silhouette);
    probe.restore();
    if (scout) {
      const offset = Math.max(14.5 * scale, (17 * scale + 4.5) / Math.SQRT2);
      probe.arc(offset, -offset, 3.1, 0, Math.PI * 2);
      probe.fill();
    }
    const { data } = probe.getImageData(0, 0, 80, 80);
    let left = 80, right = 0, top = 80, bottom = 0;
    for (let y = 0; y < 80; y++) for (let x = 0; x < 80; x++) {
      if (data[(y * 80 + x) * 4 + 3] < 64) continue;
      left = Math.min(left, x); right = Math.max(right, x + 1);
      top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
    }
    return { x: left - 40, y: top - 40, width: right - left, height: bottom - top };
  };
  window.zoomTo = target => viewport.zoomWithButton(target / camera.zoom, resetZoom, renderMap);
  window.readMap = () => ({ ...window.mapDraw, zoom: camera.zoom, replayView,
      width: canvas.width, height: canvas.height, selected: [...selection], marked,
      sprites: sprites.map(({ id, p, bounds, onAnchor, fixed, kind }) => ({ id, p, bounds, onAnchor, fixed, kind, world: mapPosition(p) })) });
  let originalChart;
  window.setChartProbe = mode => {
    if (originalChart === undefined) originalChart = chart;
    if (mode === "common") chart = null;
    else if (mode === "none") chart = { paint: () => null };
    else if (mode === "named") chart = {
      paint(ctx, t) {
        const label = "Carta de prueba";
        const p = t.to(MidwayUnitConfiguration.map.anchor);
        const y = p.y + 36;
        ctx.save();
        ctx.font = "bold 14px Arial";
        ctx.textAlign = "center";
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = oceanColor;
        ctx.strokeText(label, p.x, y);
        ctx.fillText(label, p.x, y);
        const { actualBoundingBoxLeft: left, actualBoundingBoxRight: right,
          actualBoundingBoxAscent: top, actualBoundingBoxDescent: bottom } = ctx.measureText(label);
        ctx.restore();
        return { x: p.x - left - 2, y: y - top - 2, width: left + right + 4, height: top + bottom + 4 };
      }
    };
    else chart = originalChart;
    renderMap();
  };
  localizePage();
  connect();`);
}

const read = page => page.evaluate(() => window.readMap());
const map = page => page.locator("#map");
const fleetButton = (page, id) => page.locator('#fleet button[data-key="' + id + '"]');
const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const pairs = boxes => boxes.reduce((count, box, i) => count + boxes.slice(0, i).filter(other => overlap(box, other)).length, 0);

function measure(frame) {
  const labels = frame.labels.filter(label => !["N", "20 mn", "10 mn", "5 mn"].includes(label.text));
  const marks = [...frame.icons, ...frame.cards];
  const clipped = boxes => boxes.filter(box => box.x < 0 || box.y < 0 || box.x + box.width > frame.width || box.y + box.height > frame.height).length;
  const midwayLabel = labels.find(label => label.text === "Midway");
  return { viewport: [frame.width, frame.height], markPairs: pairs(marks), labelPairs: pairs(labels),
    markLabelPairs: labels.reduce((count, label) => count + marks.filter(mark => overlap(mark, label)).length, 0),
    midwayCollisions: midwayLabel ? marks.filter(box => overlap(box, midwayLabel)).length : 0,
    clippedMarks: clipped(marks), clippedLabels: clipped(labels),
    rendered: baseline ? null : frame.sprites.filter(sprite => sprite.bounds || sprite.fixed).length,
    anchors: frame.sprites.filter(({ p }) => p.x >= 0 && p.y >= 0 && p.x <= frame.width && p.y <= frame.height).length };
}

function assertMidwayAndAkagi(frame) {
  const midway = frame.labels.find(label => label.text === "Midway");
  const akagi = frame.labels.find(label => label.text === "Akagi");
  assert(midway && akagi, "the overview draws both Midway and Akagi");
  assert(!overlap(midway, akagi), "Akagi must not cover the Midway toponym");
}

async function checkChartContract(page) {
  const setChart = async mode => {
    await page.evaluate(mode => window.setChartProbe(mode), mode);
    return read(page);
  };
  const named = await setChart("named");
  const caption = named.labels.find(label => label.text === "Carta de prueba");
  assert(caption);
  const { text, ...bounds } = caption;
  assert(named.furniture.some(box => Object.keys(bounds).every(key => box[key] === bounds[key])));
  assert(![...named.icons, ...named.cards, ...named.labels.filter(label => label !== caption)].some(box => overlap(box, bounds)));

  const empty = await setChart("none");
  assert.deepEqual(empty.furniture, named.furniture.filter(box => !overlap(box, bounds)));
  assert(!empty.labels.some(label => ["Midway", text].includes(label.text)));

  const common = await setChart("common");
  assertMidwayAndAkagi(common);
  assert.equal(measure(common).markLabelPairs, 0, "the common-frame island must stay clear of its own caption");
  await setChart("restore");
}

async function clickSprite(page, id, touch, useLabel = false) {
  await map(page).scrollIntoViewIfNeeded();
  const frame = await read(page);
  const { bounds } = frame.sprites.find(sprite => sprite.id === id && sprite.bounds);
  const target = useLabel ? frame.labels.find(label => label.text === "Crucero observado" && overlap(bounds, label)) : bounds;
  const canvas = await map(page).boundingBox();
  const x = canvas.x + target.x + target.width / 2;
  const y = canvas.y + target.y + target.height / 2;
  if (touch) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
  await page.waitForFunction(id => window.readMap().selected.includes(id) || window.readMap().marked === id, id);
}

async function zoomTo(page, target) {
  await map(page).scrollIntoViewIfNeeded();
  await page.evaluate(target => window.zoomTo(target), target);
  assert(Math.abs((await read(page)).zoom - target) < .00001);
}

test("dense Midway map stays legible and selectable in play and replay", { skip: !process.env.CHROME_BIN }, async t => {
  const { chromium } = require("playwright");
  const { server, live, review, cookie } = await denseRooms(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const source = baseline ? execFileSync("git", ["show", baseline + ":interface/web/game.js"], { cwd: root, encoding: "utf8" }) :
    fs.readFileSync(path.join(root, "interface/web/game.js"), "utf8");
  const styles = /<style>[\s\S]*?<\/style>/;
  const baselineStyles = baseline && execFileSync("git", ["show", baseline + ":interface/web/index.html"],
    { cwd: root, encoding: "utf8" }).match(styles)[0];
  const errors = [];
  const metrics = [];
  if (output) fs.mkdirSync(output, { recursive: true });
  const screenshot = async (page, phase, width) => {
    if (output) await page.locator(".map-shell").screenshot({ path: path.join(output, `${baseline ? "antes" : "despues"}-${phase}-${width}.png`) });
  };
  t.diagnostic("Chrome " + browser.version());
  for (const [width, height] of sizes) {
    const touch = width < 600;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      deviceScaleFactor: touch ? 2 : 1, locale: "es-ES", serviceWorkers: "block" });
    context.setDefaultTimeout(7500);
    await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
    context.on("weberror", e => errors.push(e.error().message));
    await context.route("**/*", async route => {
      const url = new URL(route.request().url());
      if (url.origin !== server.origin) return route.abort();
      if (url.pathname === "/pilot/game.js") return route.fulfill({ contentType: "text/javascript", body: instrument(source) });
      if (baselineStyles && route.request().isNavigationRequest()) {
        const response = await route.fetch();
        const html = (await response.text()).replace(styles, () => baselineStyles);
        return route.fulfill({ response, body: html });
      }
      return route.continue();
    });
    await context.addInitScript(observeCanvas);
    const page = await context.newPage();
    try {
      for (const [phase, room] of [["juego", live], ["repeticion", review]]) {
        await page.goto(server.origin + room.url);
        await page.locator("#game-area").waitFor();
        await page.locator("#language").selectOption("es");
        if (phase === "repeticion") {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption("all");
        } else {
          await page.locator("#urgent-report").waitFor();
          assert.equal((await context.request.get(server.origin + room.api + "/repeticion")).status(), 403);
        }
        await page.waitForFunction(() => window.mapDraw?.labels.some(label => label.text === "Midway"));
        const initial = await read(page);
        const current = measure(initial);
        metrics.push({ phase, width, ...current });
        await screenshot(page, phase, width);
        if (baseline) continue;

        assert.deepEqual([current.markPairs, current.labelPairs, current.markLabelPairs, current.midwayCollisions,
          current.clippedMarks, current.clippedLabels], [0, 0, 0, 0, 0, 0]);
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
        const footprints = initial.sprites.flatMap(sprite => sprite.bounds ? [sprite.bounds] : []);
        assert.equal(pairs(footprints), 0);
        assert(Math.abs(initial.sprites.find(s => s.id === "yorktown").world.x - 274) < 1e-8);
        assert.deepEqual((await read(page)).sprites, initial.sprites);
        assert(initial.sprites.some(s => s.bounds && !s.onAnchor && s.id !== "yorktown"));
        if (phase === "juego") {
          assert(!initial.sprites.some(s => s.id === "akagi"));
          const caption = initial.labels.find(label => label.text === "Crucero observado");
          const observed = initial.sprites.find(s => s.kind === "enemy" && s.bounds && overlap(s.bounds, caption));
          assert(observed);
          await clickSprite(page, observed.id, touch, true);
          assert.equal(await page.locator(`#contacts button[data-key="${observed.id}"]`).getAttribute("aria-pressed"), "true");
          await clickSprite(page, "yorktown", touch);
          const hidden = initial.sprites.find(s => s.kind === "own" && !s.fixed && !s.bounds && s.id !== childId);
          if (width === 320) assert(hidden, "the dense overview exercises the overflow path");
          if (hidden) {
            const button = fleetButton(page, hidden.id);
            if (!await button.isVisible()) {
              const keys = await page.locator('#fleet [aria-expanded="false"]').evaluateAll(buttons => buttons.map(button => button.dataset.key));
              for (const key of keys) await fleetButton(page, key).press("Enter");
            }
            await button.press("Enter");
            assert.equal(await button.getAttribute("aria-pressed"), "true");
            assert.equal(await button.evaluate(node => node === document.activeElement), true);
            // The panel updates synchronously, but the chart places the selected marker on the next paint.
            await page.waitForFunction(id => window.readMap().sprites.some(s => s.id === id && s.bounds),
              hidden.id, { polling: "raf", timeout: 2000 });
            assert((await read(page)).sprites.some(s => s.id === hidden.id && s.bounds));
          }
          await page.locator("#urgent-locate").click();
          assert.match(await page.locator("#selection-title").textContent(), /Yorktown/);
          await page.locator("#zoom-reset").click();
          await page.locator("#close-selection").click();
          await zoomTo(page, 2.99);
          assert.equal((await read(page)).cards.length, 0);
          await zoomTo(page, 3.01);
          assert((await read(page)).cards.length > 0);
          if (!await fleetButton(page, childId).isVisible()) await fleetButton(page, "expand-hornet").press("Enter");
          await fleetButton(page, childId).press("Enter");
          const title = page.locator("#selection-title");
          assert.equal(await title.locator(".counter-part").count(), 0);
          assert.equal(await title.locator(".counter-assignment").textContent(), "CV-8");
          assert.equal(await title.locator(".counter-assignment").getAttribute("title"), "Hornet");
          const [child] = (await read(page)).sprites.filter(s => s.id === childId);
          assert(Math.abs(child.world.x - 170) < 1e-8);
          await clickSprite(page, parentId, touch);
          assert.equal(await title.locator(".counter-part").count(), 0);
          await screenshot(page, "detalle", width);
        } else {
          assert(initial.sprites.some(s => s.id === "akagi"));
          if (width === 320) {
            assertMidwayAndAkagi(initial);
            await checkChartContract(page);
            assert.deepEqual((await read(page)).sprites, initial.sprites);
          }
          const track = page.locator("#replay-position");
          await track.press("End");
          assert.notDeepEqual((await read(page)).sprites, initial.sprites);
          await track.press("Home");
          assert.deepEqual((await read(page)).sprites, initial.sprites);
          await clickSprite(page, "yorktown", touch);
          assert.match(await page.locator("#selection-title").textContent(), /Yorktown/);
          await page.locator("#replay-view").selectOption("us");
          let visible = (await read(page)).sprites;
          assert(!visible.some(s => s.id === "akagi"));
          assert(visible.some(s => s.kind === "enemy"));
          await page.locator("#replay-view").selectOption("jp");
          visible = (await read(page)).sprites;
          assert(!visible.some(s => s.id === "yorktown"));
          assert(visible.some(s => s.id === "midway" && s.kind === "enemy"));
          await page.locator("#tab-contacts").press("Enter");
          const island = page.locator('#contacts button[data-key="midway"]');
          await island.press("Enter");
          assert.equal(await island.getAttribute("aria-pressed"), "true");
        }
      }
    } finally { await context.close(); }
  }
  assert.deepEqual(errors, []);
  if (output) fs.writeFileSync(path.join(output, `${baseline ? "antes" : "despues"}.json`), JSON.stringify(metrics, null, 2) + "\n");
  t.diagnostic(JSON.stringify(metrics));
});
