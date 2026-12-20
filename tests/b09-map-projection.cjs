"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const v8 = require("node:v8");
const { chromium } = require("playwright");
const { library, localServer, midway } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const air = "battle-of-britain-1940";
const output = process.env.B09_OUTPUT;
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
const near = (a, b, tolerance = .01) => assert.ok(Math.abs(a - b) <= tolerance, a + " vs " + b);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function inputs(root, changed) {
  const dir = path.join(root, "content");
  for (const part of ["units", "scenarios/" + midway, "scenarios/" + air]) {
    fs.cpSync(path.join(library, part), path.join(dir, part), { recursive: true, dereference: true });
  }
  const file = (id, name = "map.json") => path.join(dir, "scenarios", id, name);
  const sea = read(file(midway)), sky = read(file(air));
  assert.equal(sea.schemaVersion, 1);
  assert.equal(sky.schemaVersion, 1);
  if (changed) {
    Object.assign(sea, { width: 310, height: 230, anchor: { x: 146, y: 120 } });
    sea.chart.label = "Test Atoll";
    sea.zones.us.axisDegrees += 5;
    write(file(midway), sea);
    // The fixed island is a separate deployment entry in the current scenario.
    const units = file(midway, "deployment/units.json");
    const deployment = read(units);
    deployment.surface.find(b => b.id === "midway").fixed = sea.anchor;
    write(units, deployment);
    Object.assign(sky.bases.find(b => b.side === "raf"), { lon: -.48, lat: 51.56 });
    Object.assign(sky.bases.find(b => b.side === "lw"), { lon: 2.26, lat: 50.99 });
    Object.assign(sky.sectors.find(s => s.id === "kent"), { lon: .84, lat: 51.18 });
    write(file(air), sky);
  }
  return { dir, sea, sky };
}

// Observe the canvas calls used by both unmodified clients. Keep only the
// current draw. The air canvas is reset on resize, Midway clears each frame.
function observe() {
  const proto = CanvasRenderingContext2D.prototype;
  const frames = new WeakMap();
  window.drawing = canvas => frames.get(canvas);
  for (const name of ["scale", "fillRect", "strokeRect", "beginPath", "moveTo", "lineTo", "arc", "fillText", "roundRect"]) {
    const original = proto[name];
    proto[name] = function (...args) {
      const [x, y, w, h] = args;
      const canvas = this.canvas;
      if ((name === "scale" && canvas.closest(".surface")) ||
          (name === "fillRect" && canvas.id === "map" && !x && !y && w === canvas.width && h === canvas.height)) {
        frames.set(canvas, { lines: [], dots: [], labels: [], cards: [] });
      }
      const frame = frames.get(canvas);
      if (frame) {
        if (name === "beginPath") frame.start = null;
        if (name === "moveTo") frame.start = { x, y };
        if (name === "lineTo" && frame.start) frame.lines.push([frame.start, { x, y }]);
        if (name === "arc") frame.dots.push({ x, y, radius: w });
        if (name === "fillText") frame.labels.push({ text: x, x: y, y: w });
        if (name === "strokeRect") frame.edge = { x, y, w, h };
        if (name === "roundRect") frame.cards.push({ x, y, w, h });
      }
      return original.apply(this, args);
    };
  }
}

async function open(browser, server, cookie, url, touch) {
  const width = touch ? 390 : 1440;
  const page = await browser.newPage({ viewport: { width, height: touch ? 844 : 900 },
    isMobile: touch, hasTouch: touch, deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
  page.setDefaultTimeout(9000);
  const [name, value] = cookie.split("=");
  await page.context().addCookies([{ name, value, url: server.origin }]);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => {
    const req = route.request();
    if (new URL(req.url()).origin === server.origin && req.method() === "GET") return route.continue();
    errors.push(req.method() + " " + req.url());
    return route.abort();
  });
  await page.addInitScript(observe);
  await page.goto(server.origin + url);
  return { page, press: locator => touch ? locator.tap() : locator.press("Enter"),
    async close() {
      await page.context().close();
      assert.deepEqual(errors, []);
    } };
}

async function sample(locator, key, metrics) {
  const view = await locator.evaluate(async canvas => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const surface = canvas.parentElement;
    const region = surface.closest(".viewport");
    const pins = [...surface.querySelectorAll(".pin")].map(node => ({
      title: node.title, x: node.offsetLeft, y: node.offsetTop, w: node.offsetWidth, h: node.offsetHeight,
      selectedSector: node.matches(".sector[aria-pressed=true]")
    }));
    return { ...window.drawing(canvas), width: canvas.clientWidth, height: canvas.clientHeight, pins,
      viewport: region && { left: region.scrollLeft, top: region.scrollTop,
        right: region.scrollLeft + region.clientWidth, bottom: region.scrollTop + region.clientHeight },
      fits: document.documentElement.scrollWidth <= innerWidth };
  });
  assert.ok(view.fits, key);
  if (output) {
    await locator.page().locator(".map-shell, .panel.map").screenshot({
      path: path.join(output, key + ".png"), scale: "css"
    });
  }
  metrics.push({ key, width: view.width, height: view.height });
  return view;
}

function checkAir({ pins, lines, dots, width, height, viewport }, points, zoom, key) {
  // Check the geographic fit independently of where the DOM labels fit.
  const west = Math.min(-.36, ...points.map(p => p.lon)), east = Math.max(2.15, ...points.map(p => p.lon));
  const north = Math.max(51.62, ...points.map(p => p.lat)), south = Math.min(50.65, ...points.map(p => p.lat));
  const aspect = Math.cos(51 * Math.PI / 180);
  const scale = Math.min((width - 72 * zoom) / ((east - west) * aspect), (height - 72 * zoom) / (north - south));
  assert.equal(pins.length, points.length);
  assert.equal(dots.length, pins.length);
  assert.ok(pins.some(pin => pin.selectedSector));
  let error = 0;
  for (const [i, pin] of pins.entries()) {
    const p = points.find(p => pin.title === p.label + " · " + p.lat + "°, " + p.lon + "°");
    assert.ok(p, pin.title);
    const center = { x: pin.x + pin.w / 2, y: pin.y + pin.h / 2 };
    const [start] = lines.find(([, end]) => distance(center, end) < .01) ?? [];
    const dot = start && dots.find(d => distance(start, d) < .01);
    assert.ok(dot, pin.title);
    if (pin.selectedSector) {
      const { left, right, top, bottom } = viewport;
      assert.ok(pin.x >= left && pin.y >= top && pin.x + pin.w <= right && pin.y + pin.h <= bottom,
        key + " clipped the selected sector");
      assert.ok(dot.x - dot.radius >= left && dot.y - dot.radius >= top &&
        dot.x + dot.radius <= right && dot.y + dot.radius <= bottom, key + " clipped the sector anchor");
    }
    error = Math.max(error, distance(start, {
      x: width / 2 + (p.lon - (west + east) / 2) * aspect * scale,
      y: height / 2 - (p.lat - (north + south) / 2) * scale
    }));
    assert.ok(pin.w >= 44 && pin.h >= 44 && pin.x >= 0 && pin.y >= 0 &&
      pin.x + pin.w <= width && pin.y + pin.h <= height);
    for (const other of pins.slice(i + 1)) assert.ok(pin.x + pin.w <= other.x || other.x + other.w <= pin.x ||
      pin.y + pin.h <= other.y || other.y + other.h <= pin.y, "Overlapping pins");
  }
  near(error, 0);
  return { zoom, scale, error, anchors: dots.map(({ x, y }) => ({ x, y })) };
}

async function checkBritain(browser, server, sky, metrics, name) {
  const root = "/pilot/britain", query = "?scenarioId=" + air;
  const lw = await server.login("one");
  const { data: { id } } = await server.request(root + "/api/partidas" + query, lw, { scenarioId: air, mode: "local" }, 201);
  const api = root + "/api/partida/" + id;
  for (const seat of ["lw", "raf"]) {
    const cookie = seat === "lw" ? lw : await server.login("host");
    const state = async () => (await server.request(api + "/estado" + query, cookie)).data;
    const { game, revision, epoch } = await state();
    assert.equal(game.active, seat);
    assert.deepEqual(game.sectors, sky.sectors);
    assert.deepEqual(game.bases, sky.bases.filter(b => b.side === seat));
    const points = [...game.units.map(u => game.bases.find(b => b.id === u.base)), ...game.sectors];
    for (const touch of [false, true]) {
      const { page, press, close } = await open(browser, server, cookie, root + "/partida/" + id + query, touch);
      const group = page.locator(".pin.group");
      await press(group);
      await press(page.locator(".pin.sector").last());
      assert.equal(await page.getByText(sky.bases.find(b => b.side !== seat).label, { exact: true }).count(), 0);
      const key = name + "-air-" + seat + (touch ? "-touch" : "-desktop");
      await press(page.locator("#contrast"));
      let initial;
      for (const step of [1, 2, 3, "resize"]) {
        const resized = step === "resize";
        const z = resized ? 3 : step;
        if (resized) await page.setViewportSize(touch ? { width: 320, height: 740 } : { width: 1024, height: 768 });
        else if (z > 1) await press(page.locator('[data-focus="in"]'));
        assert.equal(await page.getAttribute(".surface", "data-zoom"), String(z));
        const view = await sample(page.locator(".surface canvas"), key + "-" + z + (resized ? "-resized" : ""), metrics);
        const result = checkAir(view, points, z, metrics.at(-1).key);
        Object.assign(metrics.at(-1), result);
        initial ??= result.scale;
        if (!resized) near(result.scale / initial, z, .03);
        assert.equal(await group.getAttribute("aria-pressed"), "true");
        assert.equal(await page.getAttribute("[data-unit-id][aria-pressed=true]", "data-unit-id"), game.units[0].id);
        assert.equal(await page.getAttribute("[data-sector-id][aria-pressed=true]", "data-sector-id"), game.sectors.at(-1).id);
        assert.ok((await group.getAttribute("aria-description")).includes(game.bases[0].label));
      }
      const region = page.locator(".viewport");
      await region.evaluate(node => node.scrollTo(0, 0));
      await press(page.locator("#contrast"));
      assert.deepEqual(await region.evaluate(node => [node.scrollLeft, node.scrollTop]), [0, 0]);
      await close();
    }
    assert.deepEqual((await state()).game, game);
    if (seat === "lw") await server.request(api + "/orden" + query, cookie, { epoch, revision, order: game.actions[0] });
  }
}

// Continue a stopped, disposable room through the same engine and capture
// routines as H06. A moving ship distinguishes the replay frame from live data.
async function finish(server, source, id) {
  await server.stop();
  const catalog = createCatalog({ library: source.dir });
  const room = v8.deserialize(fs.readFileSync(path.join(server.saves, id + ".bin")));
  catalog.recover(room, id);
  const { engine } = catalog.context(room);
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  room.paused = false;
  room.pauseReason = null;
  const nextFrame = room.history.length;
  assert.ok(engine.setCourse(room.state, room.state.bases.yorktown, [source.sea.anchor]));
  let ticks = 0;
  while (room.state.phase === "play") {
    assert.ok(++ticks <= engine.LIMIT * 4);
    engine.tick(room.state);
    room.version++;
    if (room.state.phase === "end" || room.state.time % 1 === 0) capture(room);
  }
  ops.persist(room, server.saves, fs, v8, path);
  await server.start();
  return nextFrame;
}

function checkScale(view, sea, zoom, metric) {
  const { edge, width, height, labels, lines } = view;
  const scale = edge.w / sea.width;
  near(edge.h / sea.height, scale);
  near(scale, zoom * Math.min((width - 24) / (sea.width + 16), (height - 16) / (sea.height + 14)));
  const label = labels.find(l => l.x === 18 && l.y === height - 9);
  assert.match(label.text, /^\d+ nmi$/);
  const [a, b] = lines.find(([p, q]) => p.x === 18 && p.y === height - 24 && p.y === q.y);
  near(distance(a, b) / scale, parseInt(label.text, 10));
  Object.assign(metric, { zoom, scale, bar: label.text });
  return p => ({ x: edge.x + p.x * scale, y: edge.y + p.y * scale });
}

function checkCard(view, ship, expected, metric) {
  const label = view.labels.find(l => l.text === ship.counter.designation);
  assert.ok(label, ship.id + " counter missing in " + metric.key);
  const card = view.cards.find(b => b.x < label.x && label.x < b.x + b.w && b.y < label.y && label.y < b.y + b.h);
  assert.ok(card && card.x >= 0 && card.y >= 0 && card.x + card.w <= view.width && card.y + card.h <= view.height);
  const center = { x: card.x + card.w / 2, y: card.y + card.h / 2 };
  const [start] = view.lines.find(([, end]) => distance(end, center) <= 2) ?? [];
  assert.ok(start && (Math.abs(start.x - center.x) > card.w / 2 || Math.abs(start.y - center.y) > card.h / 2),
    "Expected a displaced counter with a guide");
  const error = distance(start, expected);
  near(error, 0);
  assert.ok(view.dots.some(d => distance(d, start) < .01));
  Object.assign(metric, { id: ship.id, position: ship.pos, start, center, error });
  return center;
}

async function measure(page, canvas, scale) {
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x - 24, y - 18);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x + 24, y + 18);
  await page.mouse.up({ button: "right" });
  const amount = await canvas.evaluate(el => window.drawing(el).labels.find(l => /^\d+\.\d nmi$/.test(l.text))?.text);
  near(parseFloat(amount), 60 / scale, .15);
  return amount;
}

async function navalView(browser, server, metrics, { cookie, id, sea, ships, side, touch, key, frame }) {
  const { page, press, close } = await open(browser, server, cookie, "/pilot/partida/" + id + "?scenarioId=" + midway, touch);
  const canvas = page.locator("#map");
  await canvas.waitFor();
  if (frame !== undefined) {
    await press(page.locator("#replay-toggle"));
    await page.selectOption("#replay-view", side);
    for (let i = 0; i < frame; i++) await page.locator("#replay-position").press("ArrowRight");
    assert.equal(await page.inputValue("#replay-position"), String(frame));
  }
  const fleet = page.locator("#fleet .base-button");
  const visible = ships.filter(s => side === "all" || s.side === side);
  assert.deepEqual((await fleet.evaluateAll(nodes => nodes.map(n => n.dataset.key))).sort(), visible.map(b => b.id).sort());
  const ship = ships.find(b => b.id === (side === "jp" ? "akagi" : "yorktown"));
  const row = page.locator('#fleet button[data-key="' + ship.id + '"]');
  await press(row);
  const overview = await sample(canvas, key + "-overview", metrics);
  const project = checkScale(overview, sea, 1, metrics.at(-1));
  near(distance(project({ x: sea.width / 2, y: sea.height / 2 }), { x: overview.width / 2, y: overview.height / 2 }), 0);
  assert.deepEqual(ships.find(s => s.island).pos, sea.anchor);
  assert.ok(overview.dots.some(d => d.radius === 4 && distance(d, project(sea.anchor)) < .01));
  assert.ok(overview.labels.some(l => l.text === sea.chart.label));
  assert.ok(overview.labels.some(l => l.text.includes("°")));
  for (let i = 0; i < 5; i++) await press(page.locator("#zoom-in"));
  await press(page.locator("#map-center"));
  let measured;
  for (const step of ["detail", "resize", "zoom"]) {
    if (step === "resize") {
      await page.setViewportSize(touch ? { width: 320, height: 740 } : { width: 1024, height: 768 });
      await press(page.locator("#map-contrast"));
    } else if (step === "zoom") await press(page.locator("#zoom-in"));
    const view = await sample(canvas, key + "-" + step, metrics);
    const metric = metrics.at(-1);
    const to = checkScale(view, sea, 8.58 ** ((step === "zoom" ? 6 : 5) / 8), metric);
    checkCard(view, ship, to(ship.pos), metric);
    assert.equal(await row.getAttribute("aria-pressed"), "true");
    if (step === "resize") {
      await press(page.locator("#close-selection"));
      assert.equal(await row.getAttribute("aria-pressed"), "false");
      const cleared = await canvas.evaluate(el => ({ ...window.drawing(el), width: el.width, height: el.height }));
      const position = checkCard(cleared, ship, to(ship.pos), { key });
      if (touch) await canvas.tap({ position }); else await canvas.click({ position });
      assert.equal(await row.getAttribute("aria-pressed"), "true");
    }
    if (!touch) {
      if (!measured) measured = await measure(page, canvas, metric.scale);
      else assert.ok(view.labels.some(label => label.text === measured), "The same segment must retain its length");
      metric.measure = measured;
    }
  }
  await close();
}

async function checkMidway(browser, server, source, metrics, name) {
  let cookie = await server.login("host");
  let replayId;
  for (const side of ["us", "jp"]) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side, speed: 4 }, 201);
    replayId ??= id;
    const api = "/pilot/api/partida/" + id;
    const state = async () => (await server.request(api + "/estado", cookie)).data;
    let snapshot = await state();
    for (const cmd of [{ kind: "ready" }, { kind: "pause", paused: false }]) {
      const { epoch, revision } = snapshot;
      snapshot = (await server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() })).data;
    }
    assert.ok(snapshot.paused);
    const ships = Object.values(snapshot.game.bases);
    assert.ok(ships.every(b => b.side === side || b.island));
    for (const touch of [false, true]) {
      await navalView(browser, server, metrics, { cookie, id, sea: source.sea, ships, side, touch,
        key: name + "-play-" + side + (touch ? "-touch" : "-desktop") });
    }
    assert.deepEqual((await state()).game, snapshot.game);
  }
  const frame = await finish(server, source, replayId);
  cookie = await server.login("host");
  const { data: { frames } } = await server.request("/pilot/api/partida/" + replayId + "/repeticion", cookie);
  const yorktown = frame => frame.ships.find(b => b.id === "yorktown").pos;
  assert.notDeepEqual(yorktown(frames[0]), yorktown(frames[frame]));
  for (const side of ["us", "jp", "all"]) {
    await navalView(browser, server, metrics, { cookie, id: replayId, sea: source.sea, ships: frames[frame].ships,
      side, touch: side === "jp", key: name + "-replay-" + side, frame });
  }
}

for (const changed of [false, true]) {
  const name = changed ? "varied" : "current";
  test("B09 " + name + " v1 maps keep counters anchored to the authorized projection", async t => {
    let source;
    const server = await localServer(t, { prepare({ root, users, host, store }) {
      source = inputs(root, changed);
      const players = { raf: "supabase:" + users["host@example.test"], lw: "supabase:" + users["one@example.test"] };
      host.subscriptions[air] = host.subscriptions[midway];
      store.accounts[players.lw] = { enabled: true, subscriptions: { [air]: host.subscriptions[air] } };
      const catalogFile = path.join(root, "catalog.json");
      write(catalogFile, [{ id: midway, launchBase: "./", libraryDir: source.dir },
        { id: air, launchBase: "britain/", libraryDir: source.dir }]);
      const roster = path.join(root, "players.json");
      write(roster, players);
      return { catalogFile, settings: { HISTORICAL_PILOT_PLAYERS_FILE: roster } };
    } });
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const metrics = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    await checkBritain(browser, server, source.sky, metrics, name);
    await checkMidway(browser, server, source, metrics, name);
    t.diagnostic(browser.version() + " · " + metrics.length + " views");
    if (output) write(path.join(output, name + ".json"), { chrome: browser.version(), metrics });
  });
}
