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
const { chartFlightFields, copyMidwayContent, fixture, library, localServer, midway, temporary } = require("./scenario-fixture.cjs");
const { observeChart } = require("./fixtures/g03/chart.cjs");
const { instrument } = require("./fixtures/t06f/canvas.cjs");

const palettes = require(path.join(library, "scenarios/midway-1942/colors.json")).counterPalettes;
const airInk = (side, id) => palettes?.[side === "jp" ? "jpAir" : "usAir"].ink ??
  require(path.join(library, "units/air", id + ".json")).colors.ink;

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

test("Map symbol metrics use fixed pixels and the resolved family at each zoom level", t => {
  const source = fs.readFileSync(path.join(__dirname, "../interface/web/interface.js"), "utf8");
  const { mapSymbolMetrics } = vm.runInNewContext(source + "\nEskivoskiInterface");

  const root = copyMidwayContent(path.join(temporary(t), "library"));
  const file = path.join(root, scenarioPath, filename);
  const load = () => createCatalog({ library: root }).main.current.scenario.mapRepresentation;
  write(file, { ...synthetic, families: { ...synthetic.families, orbital: [range(6, 9, "counter")] } });
  const configured = load();
  for (let level = 1; level <= 9; level++) {
    const metrics = mapSymbolMetrics({ representation: configured, level, legacyCounter: true });
    assert.equal(metrics.modeFor("naval"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("land"), level <= 5 ? "counter" : "icon");
    assert.equal(metrics.modeFor("air"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("orbital"), level <= 5 ? "icon" : "counter");
    assert.equal(metrics.modeFor("other"), "icon");
    assert.equal(metrics.silhouetteExtent, 20);
    assert.equal(metrics.tokenWidth, 46);
  }
  const smallerIcon = mapSymbolMetrics({ level: 1, sizes: { icon: 10 } });
  assert.equal(smallerIcon.silhouetteExtent, 10);
  assert.equal(smallerIcon.tokenWidth, 46);
  assert.equal(smallerIcon.modeFor("air"), "icon");
  const smallerToken = mapSymbolMetrics({ level: 9, sizes: { counter: 30 }, legacyCounter: true });
  assert.equal(smallerToken.silhouetteExtent, 20);
  assert.equal(smallerToken.tokenWidth, 30);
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
  write(file, { ...synthetic, symbolSizes: { icon: 18, counter: 40 } });
  const resized = load();
  assert.deepEqual(resized.format.metadata, definition);
  assert.match(resized.clientScript, /"mapSymbolSizes":\{"icon":18,"counter":40\}/);

  write(file, representation({ naval: [range(6, 9, "counter")] }));
  assert.equal(load().scenario.mapRepresentation.air, undefined);

  for (const [invalid, error] of [
    [{ ...synthetic, schemaVersion: 2 }, /Unsupported map representation schema/],
    [{ ...synthetic, scenarioId: "another-scenario" }, /scenario ID/],
    [null, /Invalid map representation/],
    [{ ...synthetic, symbolSizes: null }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { icon: 0 } }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { counter: "46" } }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { other: 12 } }, /Invalid map symbol/],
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

test("A room reopens with only the configured catalog and keeps its replay",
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
    const expected = createCatalog({ library }).main.current.format.metadata;
    assert.deepEqual(initial.scenario, expected.scenario);
    assert.deepEqual(initial.definition, expected.definition);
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
  us: { shipId: "yorktown", peerShipId: "hornet", flightId: "yorktown-wildcat-1" },
  jp: { shipId: "akagi", peerShipId: "kaga", flightId: "akagi-zero-1" }
};

function observeCardboard() {
  const { drawImage, stroke } = CanvasRenderingContext2D.prototype;
  const samples = new WeakMap();
  CanvasRenderingContext2D.prototype.drawImage = function (tile, x, y) {
    if (this.canvas.id === "map" && tile.width === 68 && tile.height === 65) {
      if (!samples.has(tile)) {
        const { data } = tile.getContext("2d").getImageData(4, 4, 60, 54);
        const linear = value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
        const luminance = ([r, g, b]) => .2126 * linear(r / 255) + .7152 * linear(g / 255) + .0722 * linear(b / 255);
        let lightest = 0;
        for (let i = 0; i < data.length; i += 4) {
          const light = luminance(data.subarray(i, i + 3));
          lightest = Math.max(lightest, light);
        }
        samples.set(tile, lightest);
      }
      if (window.paintingCard) window.paintingCard.stockLight = samples.get(tile);
    }
    return drawImage.apply(this, arguments);
  };
  CanvasRenderingContext2D.prototype.stroke = function () {
    if (this.canvas.id === "map" && window.paintingCard && this.lineWidth === 2) {
      window.paintingCard.outline = this.strokeStyle;
    }
    return stroke.apply(this, arguments);
  };
}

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
    for (const flight of Object.values(state.flights)) if (flight.state === "air") {
      Object.assign(flight, { state: "ready", elements: [] });
    }
    Object.assign(ship, { pos: { x: 137.5, y: 90 }, route: [] });
    const airborne = (flight, pos) => Object.assign(flight, { state: "air", sorties: 1, elements: [
      { id: flight.id + "-1", group: flight.id, status: "air", ...chartFlightFields(saved, flight), pos, heading: 0,
        count: flight.count, fuel: 80, kind: "patrol", route: [], returning: false, engagement: null }
    ] });
    airborne(state.flights[flightId], { x: 137.5, y: 110 });
    if (side === "us") {
      const marauder = state.flights["midway-marauder-1"];
      airborne(marauder, { x: 151, y: 108 });
      // Keep a second counter profile in view without adding the Marauder
      // to the single-marker Wildcat's visual group.
      const [lead] = marauder.elements;
      const count = Math.floor(lead.count / 2);
      lead.count -= count;
      marauder.elements.push({ ...lead, id: marauder.id + "-2", count, pos: { x: 160, y: 108 } });
    }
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
      .filter(e => /^bold (11|13|18|19)px Arial$/.test(e.font)).map(e => e.text));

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
          await check({ Yorktown: true, "VF-3": false, Midway: false });
        }
        for (let level = 1; level < 5; level++) await zoomIn.press("Enter");
        await check({ Yorktown: publishedModes, "VF-3": false, Midway: !publishedModes });
        await zoomIn.press("Enter");
        await check({ Yorktown: true, "VF-3": !publishedModes, Midway: false });
        await zoomOut.press("Enter");
        await check({ Yorktown: publishedModes, "VF-3": false, Midway: !publishedModes });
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

test("The Library modes scale and layer selectable symbols in play and replay",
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
    async function openContext(width, height) {
      const context = await browser.newContext({ viewport: { width, height }, locale: "en-US" });
      context.on("weberror", error => errors.push(error.error().message));
      context.on("request", request => {
        if (new URL(request.url()).pathname.endsWith("/orden")) orders.push(request.method());
      });
      await context.route(url => url.origin !== server.origin, route => route.abort());
      await context.route("**/game.js", async route => {
        const response = await route.fetch();
        const source = instrument(await response.text()).replace("return observe(ctx, paths, sprite, box, layout, () => originalCounter(sprite, box, layout));", `
          return observe(ctx, paths, sprite, box, layout, () => {
            window.paintingCard = window.t06fCards.at(-1);
            try { return originalCounter(sprite, box, layout); }
            finally { window.paintingCard = null; }
          });`).replace("state.taskForces ?? []", "window.mapForce ?? state.taskForces ?? []")
          .replace("return extent / silhouetteSizes.get(shape);", `
            const factor = extent / silhouetteSizes.get(shape);
            window.mapMetrics.icons.push(factor * silhouetteSizes.get(shape));
            return factor;`)
          .replace("const naval = sprites.filter", `
            if (window.mapForce) {
              const [lead, peer] = window.mapForce[0].memberIds.map(id => sprites.find(sprite => sprite.id === id));
              peer.p = lead.p;
            }
            const naval = sprites.filter`)
          .replace("function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {", `$&
          window.mapPaint = [];
          window.navalGuides = guides.filter(g => g.sprite.family === "naval").length;
          for (const sprite of visible) {
            if (!sprite.draw) continue;
            const draw = sprite.draw;
            sprite.draw = () => {
              window.mapPaint.push({ id: sprite.id, p: sprite.p, onAnchor: sprite.onAnchor, bounds: sprite.bounds });
              draw();
            };
          }`).replace("const markers = paintOperationalMarkers(furniture, symbolMetrics);", `
          window.mapMetrics = { counterWidth: symbolMetrics.tokenWidth, icons: [] };
          if (window.mapCrossing) {
            const { shipId, flightId, offset = 0 } = window.mapCrossing;
            const { x, y } = sprites.find(sprite => sprite.id === shipId).p;
            sprites.find(sprite => sprite.id === flightId).p = { x: x + offset, y };
          }
          window.setAirMode = mode => {
            MidwayUnitConfiguration.mapRepresentation.air.fill(mode);
            renderMap();
          };
          window.redrawMap = renderMap;
          const markers = paintOperationalMarkers(furniture, symbolMetrics);`);
        await route.fulfill({ response, body: source });
      });
      const [name, value] = cookie.split("=");
      await context.addCookies([{ name, value, url: server.origin }]);
      await context.addInitScript(observeCardboard);
      return context;
    }

    for (const { id, side, replay } of rooms) for (const [width, height] of [[1440, 900], [1280, 900]]) {
      await t.test([side, replay ? "replay" : "play", width].join(" "), async () => {
        const context = await openContext(width, height);
        t.after(() => context.close());
        const page = await context.newPage();
        await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
        await page.locator("#game-area").waitFor();
        if (replay) {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption(side);
          await page.locator("#replay-position").press("End");
        }
        const { shipId, peerShipId, flightId } = mapUnits[side];
        // Selection changes marker priority on the next map paint.
        const read = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve({
          ...window.t06f(), paints: window.mapPaint, metrics: window.mapMetrics, navalGuides: window.navalGuides
        }))));
        const map = page.locator("#map");
        async function clickMarker({ width: bitmapWidth, height: bitmapHeight }, bounds) {
          const rect = await map.boundingBox();
          await map.click({
            position: { x: (bounds.x + bounds.width / 2) * rect.width / bitmapWidth,
              y: (bounds.y + bounds.height / 2) * rect.height / bitmapHeight }
          });
        }
        for (let level = 1; level <= 9; level++) {
          const view = await read();
          const ship = view.cards.find(card => card.id === shipId);
          assert.ok(view.metrics.icons.length > 0);
          for (const extent of view.metrics.icons) assert.ok(Math.abs(extent - 20) < 1e-8);
          assert.ok(ship, "Expected naval counter at level " + level);
          assert.equal(ship.width, view.metrics.counterWidth);
          assert.equal(ship.width, 46);
          assert.deepEqual(ship.lines.map(line => line.text), side === "us" ?
            ["Yorktown", "1", "TF 17"] : ["Akagi", "CarDiv 1"]);
          assert.ok(!ship.lines.some(line => /\d+:\d\d/.test(line.text)));
          assert.ok(!view.cards.some(card => card.id === flightId), "Air counters are disabled");
          for (const unitId of [flightId, shipId]) {
            const painted = await read();
            const bounds = painted.marks.find(mark => mark.id === unitId)?.bounds;
            assert.ok(bounds, "Expected visible map marker for " + unitId);
            await clickMarker(painted, bounds);
            assert.deepEqual((await read()).selected, [unitId]);
          }
          await page.evaluate(ids => {
            window.mapCrossing = ids;
            window.redrawMap();
          }, { shipId, flightId });
          const crossing = await read();
          const shipIndex = crossing.paints.findIndex(mark => mark.id === shipId);
          const flightIndex = crossing.paints.findIndex(mark => mark.id === flightId);
          assert.ok(shipIndex >= 0 && flightIndex > shipIndex, "Air paints above the ship");
          const air = crossing.paints[flightIndex];
          assert.deepEqual(air.p, crossing.paints[shipIndex].p);
          assert.equal(air.onAnchor, true);
          assert.equal(air.bounds.x + air.bounds.width / 2, air.p.x);
          assert.equal(air.bounds.y + air.bounds.height / 2, air.p.y);
          await clickMarker(crossing, air.bounds);
          assert.deepEqual((await read()).selected, [flightId]);

          const screenshots = process.env.MAP_SCREENSHOTS;
          const panel = page.locator("#selection-title .unit-counter");
          assert.equal(await panel.evaluate(card => card.offsetWidth), 46);
          const panelBefore = await panel.evaluate(card => card.outerHTML);
          await page.evaluate(() => window.setAirMode("counter"));
          const alternate = await read();
          const airCard = alternate.cards.find(card => card.id === flightId);
          assert.ok(airCard);
          assert.equal(airCard.width, alternate.metrics.counterWidth);
          assert.ok(Math.abs(airCard.x + airCard.width / 2 - air.p.x) < 1e-8);
          assert.ok(Math.abs(airCard.y + airCard.height / 2 - air.p.y) < 1e-8);
          assert.equal(airCard.silhouette, airInk(side, side === "us" ? "wildcat" : "zero"));
          assert.equal(airCard.outline, airCard.silhouette);
          const contrastRatio = card => {
            const [r, g, b] = card.silhouette.slice(1).match(/../g).map(hex => ((parseInt(hex, 16) / 255 + .055) / 1.055) ** 2.4);
            return (.2126 * r + .7152 * g + .0722 * b + .05) / (card.stockLight + .05);
          };
          assert.ok(contrastRatio(airCard) >= 4.5);
          if (side === "us") {
            const marauder = alternate.cards.find(card => card.id === "midway-marauder-1");
            assert.equal(marauder?.silhouette, airInk("us", "marauder"));
            assert.ok(contrastRatio(marauder) >= 4.5);
          }
          assert.ok(!airCard.lines.some(line => /\d+:\d\d/.test(line.text)));
          assert.ok(alternate.paints.findIndex(mark => mark.id === flightId) >
            alternate.paints.findIndex(mark => mark.id === shipId));
          // At overview scale a Marauder element can cover the center of the
          // Wildcat face. Hit its exposed left side in that crossing.
          await clickMarker(alternate, { ...airCard, width: airCard.width * .4 });
          assert.deepEqual((await read()).selected, [flightId]);
          assert.equal(await panel.evaluate(card => card.outerHTML), panelBefore);
          assert.equal(await panel.evaluate(card => card.offsetWidth), 46);
          if (level === 6) {
            const shot = mode => screenshots && map.screenshot({
              path: path.join(screenshots, [replay ? "replay" : "play", side, width, mode].join("-") + ".png")
            });
            await page.evaluate(() => {
              window.mapCrossing.offset = window.mapMetrics.counterWidth * .4;
              window.redrawMap();
            });
            await shot("counters");
            const contrast = page.locator("#map-contrast");
            await contrast.click();
            const accessible = (await read()).cards.find(card => card.id === flightId);
            assert.equal(accessible.stockLight, undefined);
            assert.equal(accessible.silhouette, airCard.silhouette);
            assert.equal(accessible.outline, airCard.outline);
            await shot("contrast");
            await contrast.click();
            await page.evaluate(({ side, shipId, peerShipId }) => {
              window.mapForce = [{ side, number: 1, flagshipId: shipId, memberIds: [shipId, peerShipId] }];
              window.redrawMap();
            }, { side, shipId, peerShipId });
            const grouped = await read();
            const group = grouped.cards.find(card => card.id === shipId);
            assert.ok(group.lines.some(line => line.text === "TF·1"));
            assert.ok(group.lines.some(line => line.text === "2"));
            const groupedAir = grouped.cards.find(card => card.id === flightId);
            assert.ok(grouped.paints.findIndex(mark => mark.id === flightId) >
              grouped.paints.findIndex(mark => mark.id === shipId));
            await shot("task-force");
            await clickMarker(grouped, { ...groupedAir, width: groupedAir.width * .4 });
            assert.deepEqual((await read()).selected, [flightId]);
            const picker = page.locator("#stack-picker");
            assert.equal(await picker.evaluate(dialog => dialog.open), false);
            await clickMarker(grouped, { ...group, width: group.width * .4 });
            await picker.waitFor({ timeout: 5000 });
            const members = picker.locator("#stack-members button");
            assert.deepEqual((await members.evaluateAll(rows => rows.map(row => row.dataset.key))).sort(),
              [shipId, peerShipId].sort());
            await picker.locator('#stack-members button[data-key="' + peerShipId + '"]').click();
            assert.deepEqual((await read()).selected, [peerShipId]);
            await page.evaluate(() => {
              window.mapForce = null;
              window.setAirMode("icon");
            });
            await shot("icons");
          }
          await page.evaluate(() => {
            window.mapCrossing = null;
            window.setAirMode("icon");
          });
          assert.ok(!(await read()).cards.some(card => card.id === flightId), "Restoring the icon removes the air counter");
          if (level < 9) await page.locator("#zoom-in").press("Enter");
        }
        // Pan the ship into the left edge. The canvas should crop the face
        // instead of sliding it into the viewport and drawing a leader.
        await map.scrollIntoViewIfNeeded();
        const rect = await map.boundingBox();
        const before = await read();
        const start = before.paints.find(mark => mark.id === shipId).p;
        const x = rect.x + rect.width * .85;
        const y = rect.y + rect.height * .55;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + (9 - start.x) * rect.width / before.width, y, { steps: 6 });
        await page.mouse.up();
        for (const force of [false, true]) {
          if (force) await page.evaluate(({ side, shipId, peerShipId }) => {
            window.mapForce = [{ side, number: 1, flagshipId: shipId, memberIds: [shipId, peerShipId] }];
            window.redrawMap();
          }, { side, shipId, peerShipId });
          const edge = await read();
          const mark = edge.paints.find(m => m.id === shipId);
          const card = edge.cards.find(c => c.id === shipId);
          assert.ok(Math.abs(mark.p.x - 9) < 2, "The ship reached the left edge");
          assert.equal(card.lines.some(line => line.text === "TF·1"), force);
          assert.ok(card.x < 0 && mark.bounds.x === 0);
          assert.ok(Math.abs(card.x + card.width / 2 - mark.p.x) < 1e-6);
          assert.ok(Math.abs(card.y + card.height / 2 - mark.p.y) < 1e-6);
          assert.equal(mark.onAnchor, true);
          assert.equal(edge.navalGuides, 0);
          await clickMarker(edge, mark.bounds);
          if (force) await page.locator("#stack-picker[open]").waitFor({ timeout: 5000 });
          else assert.deepEqual((await read()).selected, [shipId]);
        }
      });
    }
    assert.deepEqual(orders, []);
    assert.deepEqual(errors, []);
  });
