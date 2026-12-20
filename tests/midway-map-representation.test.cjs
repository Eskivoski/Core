"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const vm = require("node:vm");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { copyMidwayContent, fixture, library, localServer, midway, temporary } = require("./scenario-fixture.cjs");
const { observeChart } = require("./fixtures/g03/chart.cjs");
const { instrument } = require("./fixtures/t06f/canvas.cjs");

const filename = "map-representation.json";
const scenarioPath = "scenarios/" + midway + "/";
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const range = (from, through, mode) => ({ from, through, mode });
const representation = families => ({ schemaVersion: 1, scenarioId: midway, families });
const synthetic = representation({
  naval: [range(1, 5, "icon"), range(6, 9, "counter")],
  land: [range(1, 5, "counter")],
  air: [range(6, 9, "counter")]
});
const published = representation({
  naval: [range(1, 9, "counter")], land: [range(1, 9, "icon")], air: [range(1, 9, "icon")]
});

test("Map symbol metrics use the bar span and the resolved family at each zoom level", t => {
  const source = fs.readFileSync(path.join(__dirname, "../interface/web/interface.js"), "utf8");
  const { mapScaleBar, mapSymbolMetrics } = vm.runInNewContext(source + "\nEskivoskiInterface");
  const bar = mapScaleBar({ scale: .93 });
  assert.equal(bar.width, 93);

  const root = copyMidwayContent(path.join(temporary(t), "library"));
  const file = path.join(root, scenarioPath, filename);
  const load = () => createCatalog({ library: root }).main.current.scenario.mapRepresentation;
  write(file, { ...synthetic, families: { ...synthetic.families, orbital: [range(6, 9, "counter")] } });
  const configured = load();
  for (let level = 1; level <= 9; level++) {
    const metrics = mapSymbolMetrics(bar, { representation: configured, level, legacyCounter: true });
    assert.equal(metrics.modeFor("naval"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("land"), level <= 5 ? "counter" : "icon");
    assert.equal(metrics.modeFor("air"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("orbital"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("other"), "icon");
    assert.equal(metrics.silhouetteExtent, 18.6);
    assert.equal(metrics.tokenWidth, 43.71);
  }
  const smallerIcon = mapSymbolMetrics(bar, { level: 1, silhouetteScaleBarPercent: 10 });
  assert.equal(smallerIcon.silhouetteExtent, 9.3);
  assert.equal(smallerIcon.tokenWidth, 43.71);
  assert.equal(smallerIcon.modeFor("air"), "icon");
  const smallerToken = mapSymbolMetrics(bar, { level: 9, tokenScaleBarPercent: 30, legacyCounter: true });
  assert.equal(smallerToken.silhouetteExtent, 18.6);
  assert.equal(smallerToken.tokenWidth, 27.9);
  assert.equal(smallerToken.modeFor("air"), "counter");
});

test("Map representation loads independently of the exact simulation definition", t => {
  const root = copyMidwayContent(path.join(temporary(t), "library"));
  const file = path.join(root, scenarioPath, filename);
  const load = () => createCatalog({ library: root }).main.current;
  const legacy = load();
  const definition = legacy.format.metadata;
  assert.equal(legacy.scenario.mapRepresentation, undefined);
  assert.doesNotMatch(legacy.clientScript, /mapRepresentation/);

  write(file, synthetic);
  const configured = load();
  assert.deepEqual(configured.format.metadata, definition);
  assert.deepEqual(configured.scenario.mapRepresentation, {
    naval: [...Array(5).fill("icon"), ...Array(4).fill("counter")],
    land: [...Array(5).fill("counter"), ...Array(4).fill("icon")],
    air: [...Array(5).fill("icon"), ...Array(4).fill("counter")]
  });
  assert.match(configured.clientScript, /mapRepresentation/);

  write(file, representation({ naval: [range(6, 9, "counter")] }));
  assert.equal(load().scenario.mapRepresentation.air, undefined);

  for (const [invalid, error] of [
    [{ ...synthetic, schemaVersion: 2 }, /Unsupported map representation schema/],
    [{ ...synthetic, scenarioId: "another-scenario" }, /scenario ID/],
    [null, /Invalid map representation/],
    [representation([]), /families/],
    [representation({ "Bad Family": [] }), /family/],
    [representation({ naval: [range(1, 5, "icon"), range(5, 9, "counter")] }), /Overlapping/],
    [representation({ land: [range(1, 9, "tile")] }), /mode/],
    [representation({ air: [range(6, 5, "icon")] }), /endpoints/],
    [representation({ naval: [range(0, 10, "icon")] }), /endpoints/]
  ]) {
    write(file, invalid);
    assert.throws(load, error);
  }
  fs.writeFileSync(file, "{");
  assert.throws(load, SyntaxError);
});

test("A v1 room reopens with only the configured catalog and keeps its replay",
  async t => {
    const server = await localServer(t, { prepare({ root }) {
      const current = copyMidwayContent(path.join(root, "midway"));
      const catalogFile = path.join(root, "catalog.json");
      write(catalogFile, [{ id: midway, launchBase: "./", libraryDir: current }]);
      return { catalogFile };
    } });
    const cookie = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const state = () => server.request(api + "/estado", cookie).then(r => r.data);
    const config = () => server.request(api + "/midway-configuration.js", cookie).then(r => r.data);
    const order = async cmd => {
      const { epoch, revision } = await state();
      return server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() });
    };
    const initial = await state();
    assert.equal(initial.scenario.version, 1);
    assert.doesNotMatch(await config(), /mapRepresentation/);
    await order({ kind: "ready" });
    await server.stop();

    const savedFile = path.join(server.saves, id + ".bin");
    const saved = v8.deserialize(fs.readFileSync(savedFile));
    saved.state.time = 419.75;
    fs.writeFileSync(savedFile, v8.serialize(saved));
    const bytes = fs.readFileSync(savedFile);
    write(path.join(server.root, "midway", scenarioPath, filename), published);
    await server.start();
    assert.deepEqual((await state()).definition, initial.definition);
    assert.deepEqual(fs.readFileSync(savedFile), bytes);
    assert.match(await config(), /"mapRepresentation":\{"naval":\["counter"/);
    await order({ kind: "pause", paused: true });
    for (let retry = 0; retry < 80 && (await state()).game.phase !== "end"; retry++) await delay(50);

    const replay = () => server.request(api + "/repeticion", cookie).then(r => r.data);
    const finished = await replay();
    assert.deepEqual(finished.definition, initial.definition);
    assert.ok(finished.frames.length > 1);
    await server.start();
    assert.deepEqual(await replay(), finished);
  });

const mapUnits = {
  us: { shipId: "yorktown", flightId: "yorktown-wildcat-1" },
  jp: { shipId: "akagi", flightId: "akagi-zero-1" }
};

async function chartRooms(server, cookie, cases) {
  const rooms = [];
  for (const { side, replay } of cases) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side, speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    rooms.push({ id, side, replay });
  }
  await server.stop();

  for (const { id, side, replay } of rooms) {
    const file = path.join(server.saves, id + ".bin");
    const saved = v8.deserialize(fs.readFileSync(file));
    const state = saved.state;
    const { shipId, flightId } = mapUnits[side];
    const ship = state.bases[shipId];
    const flight = state.flights[flightId];
    const pos = { x: 137.5, y: 110 };
    Object.assign(ship, { pos: { x: 137.5, y: 90 }, route: [] });
    Object.assign(flight, { state: "air", count: 7, sorties: 1, elements: [
      { id: flight.id + "-1", group: flight.id, status: "air", pos, heading: 0,
        count: 7, fuel: 80, kind: "patrol", route: [], returning: false, engagement: null }
    ] });
    state.time = 12;
    if (replay) {
      const frame = {
        ...saved.history[0], time: 12, ships: Object.values(state.bases),
        flights: Object.values(state.flights).map(({ elements, ...unit }) =>
          ({ ...unit, airborne: elements, pos: elements[0]?.pos ?? null, heading: 0 }))
      };
      saved.history.push(frame);
      state.phase = "end";
      state.results = { winner: "draw", us: 20, jp: 20 };
    }
    saved.paused = true;
    saved.pauseReason = "manual";
    fs.writeFileSync(file, v8.serialize(saved));
  }
  await server.start();
  return rooms;
}

test("Chrome paints scenario modes in play and replay at the same zoom levels",
  { skip: !process.env.CHROME_BIN }, async t => {
    const server = await localServer(t, { prepare({ root }) {
      const current = copyMidwayContent(path.join(root, "midway"));
      write(path.join(current, scenarioPath, filename), synthetic);
      const catalogFile = path.join(root, "catalog.json");
      write(catalogFile, [{ id: midway, launchBase: "./", libraryDir: current }]);
      return { catalogFile };
    } });
    const cookie = await server.login("host");
    const rooms = await chartRooms(server, cookie, [{ side: "us", replay: false }, { side: "us", replay: true }]);

    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    context.on("weberror", error => errors.push(error.error().message));
    await context.route(url => url.origin !== server.origin, route => route.abort());
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: server.origin }]);
    await context.addInitScript(observeChart);
    const page = await context.newPage();
    const zoomIn = page.locator("#zoom-in");
    const zoomOut = page.locator("#zoom-out");
    const faces = () => page.evaluate(() => g03Chart.labels
      .filter(e => /^bold (13|18|19)px Arial$/.test(e.font)).map(e => e.text));

    async function inspect(publishedModes) {
      for (const { id, replay } of rooms) {
        await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
        await page.locator("#game-area").waitFor();
        if (replay) {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption("us");
          const track = page.locator("#replay-position");
          await track.focus();
          await track.press("End");
        }
        const check = async expected => {
          const labels = await faces();
          for (const [prefix, shown] of Object.entries(expected)) {
            assert.equal(labels.some(label => label.startsWith(prefix)), shown, JSON.stringify({ replay, prefix, labels }));
          }
        };
        if (publishedModes) {
          await check({ "CV-5": true, "VF-3": false, Midway: false });
        }
        for (let level = 1; level < 5; level++) await zoomIn.press("Enter");
        await check({ "CV-5": publishedModes, "VF-3": false, Midway: !publishedModes });
        await zoomIn.press("Enter");
        await check({ "CV-5": true, "VF-3": !publishedModes, Midway: false });
        await zoomOut.press("Enter");
        await check({ "CV-5": publishedModes, "VF-3": false, Midway: !publishedModes });
      }
    }

    await inspect(false);
    await server.stop();
    write(path.join(server.root, "midway", scenarioPath, filename), published);
    await server.start();
    await context.clearCookies();
    const [nextName, nextValue] = (await server.login("host")).split("=");
    await context.addCookies([{ name: nextName, value: nextValue, url: server.origin }]);
    await inspect(true);
    assert.deepEqual(errors, []);
  });

test("The Library modes paint selectable naval counters and air icons for both sides",
  { skip: !process.env.CHROME_BIN || !fs.existsSync(path.join(library, scenarioPath, filename)) }, async t => {
    const server = await fixture(t);
    const cookie = await server.login("host");
    const cases = ["us", "jp"].flatMap(side => [false, true].map(replay => ({ side, replay })));
    const rooms = await chartRooms(server, cookie, cases);
    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [];
    const orders = [];
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
    context.on("weberror", error => errors.push(error.error().message));
    context.on("request", request => {
      if (new URL(request.url()).pathname.endsWith("/orden")) orders.push(request.method());
    });
    await context.route(url => url.origin !== server.origin, route => route.abort());
    await context.route("**/game.js", async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: instrument(await response.text()) });
    });
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: server.origin }]);
    const page = await context.newPage();

    for (const { id, side, replay } of rooms) {
      await t.test(side + (replay ? " replay" : " play"), async () => {
        await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
        await page.locator("#game-area").waitFor();
        if (replay) {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption(side);
          await page.locator("#replay-position").press("End");
        }
        const { shipId, flightId } = mapUnits[side];
        // Selection changes marker priority on the next map paint.
        const read = () => page.evaluate(() => new Promise(resolve =>
          requestAnimationFrame(() => resolve(window.t06f()))));
        const map = page.locator("#map");
        for (let level = 1; level <= 9; level++) {
          const view = await read();
          assert.ok(view.cards.some(card => card.id === shipId), "Expected naval counter at level " + level);
          assert.ok(!view.cards.some(card => card.id === flightId), "Air counters are disabled");
          for (const unitId of [shipId, flightId]) {
            const painted = await read();
            const bounds = painted.marks.find(mark => mark.id === unitId)?.bounds;
            assert.ok(bounds, "Expected visible map marker for " + unitId);
            const rect = await map.boundingBox();
            await map.click({ position: { x: (bounds.x + bounds.width / 2) * rect.width / painted.width,
              y: (bounds.y + bounds.height / 2) * rect.height / painted.height } });
            assert.deepEqual((await read()).selected, [unitId]);
          }
          if (level < 9) await page.locator("#zoom-in").press("Enter");
        }
      });
    }
    assert.deepEqual(orders, []);
    assert.deepEqual(errors, []);
  });
