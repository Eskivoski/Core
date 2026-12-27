"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, copyMidwayContent, fixture, localServer, midway, temporary } = require("./scenario-fixture.cjs");
const contactColors = require(path.join(library, 'scenarios/midway-1942/colors.json')).contacts;

function configure(root, contactMemoryMinutes) {
  const file = path.join(root, "scenarios", midway, "deployment/balance.json");
  const balance = JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify({ ...balance, contactMemoryMinutes }));
  return createCatalog({ library: root }).main.current;
}

test("Scenario contact lifetimes validate per family and preserve the original save definition at 30 minutes", t => {
  const root = copyMidwayContent(temporary(t));
  const legacy = configure(root, undefined);
  const defaults = configure(root, { air: 30, naval: 30 });
  assert.deepEqual(defaults.format.metadata.definition, legacy.format.metadata.definition);
  const alternate = configure(root, { air: 5 });
  assert.notDeepEqual(alternate.format.metadata.definition, legacy.format.metadata.definition);
  assert.equal(alternate.engine.contactMinutes("air"), 5);
  assert.equal(alternate.engine.contactMinutes("naval"), 30);
  assert.equal(legacy.engine.contactMinutes("air"), 30);
  const oldFrame = [{ kind: "naval", seen: 1 }, { kind: "air", seen: 28 }];
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 31), [oldFrame[1]]);
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 30), oldFrame);
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 20), [oldFrame[0]]);
  for (const invalid of [null, [], 3, { air: 0 }, { naval: -1 }, { air: "5" }, { naval: 1.5 }, { sea: 10 }]) {
    assert.throws(() => configure(root, invalid), /contactMemoryMinutes/);
  }
});

test("A fresh radar fix extends a ship track and visual reacquisition after expiry produces another report", t => {
  const { engine } = configure(copyMidwayContent(temporary(t)), { naval: 2 });
  const game = engine.create();
  game.randomState = 17;
  assert.ok(engine.start(game));
  const ship = game.bases.akagi;
  const far = ship.pos;
  const near = { x: game.bases.midway.pos.x - 35, y: game.bases.midway.pos.y };
  const reports = () => game.reports.filter(r => r.side === "us" && ["evShipRadar", "evShipSighted"].includes(r.key));
  const known = () => engine.known(game, "us").some(c => c.id === ship.id);
  ship.route = [];
  ship.pos = near;
  engine.tick(game);
  const first = reports()[0];
  assert.equal(first.key, "evShipRadar");
  assert.ok(known());
  engine.tick(game);
  assert.equal(reports().length, 1);
  const last = game.intel.us.akagi.seen;
  assert.ok(last > first.time);
  ship.pos = far;
  while (game.time < last + 1.75) engine.tick(game);
  assert.ok(known());
  engine.tick(game);
  assert.equal(game.time, last + 2);
  assert.equal(known(), false);
  assert.equal(engine.contactFor(game, "us", ship.id), undefined);
  assert.equal(reports()[0], first);
  assert.ok(engine.navalStrikeUnlocked(game, "us"));
  ship.pos = { ...game.bases.midway.pos };
  engine.tick(game);
  assert.ok(known());
  assert.equal(reports()[1].key, "evShipSighted");
  assert.deepEqual(reports().map(r => r.time), [first.time, game.time]);
});

test("Continuous visual observation reveals a ship class before its identity, without advancing target identification", t => {
  const { engine } = configure(copyMidwayContent(temporary(t)), { naval: 30 });
  for (const [id, category] of [["akagi", "carrier"], ["tone", "cruiser"]]) {
    const game = engine.create();
    assert.ok(engine.start(game));
    const ship = game.bases[id];
    const track = () => game.intel.us[id];
    const near = game.bases.midway.pos;
    ship.route = [];
    ship.pos = { x: near.x - 35, y: near.y };
    engine.tick(game);
    assert.equal(track().source, "radar");
    assert.equal(track().observedClass, undefined);
    ship.pos = { ...near };
    engine.tick(game);
    const first = game.time;
    while (game.time < first + 2) {
      assert.equal(track().observedClass, game.time - first < 1 ? "vessel" : category);
      assert.equal(track().unitType, undefined);
      assert.equal(track().label, undefined);
      assert.equal(track().damage, undefined);
      engine.tick(game);
    }
    assert.equal(track().label, ship.name);
    assert.equal(track().unitType, category);
  }
});

test("Both seats see anchored naval counters with reported silhouettes, independent freshness and no hidden names",
  { skip: !process.env.CHROME_BIN }, async t => {
    const server = await fixture(t);
    const host = await server.login("host");
    const rooms = {};
    for (const side of ["us", "jp"]) {
      const { data: { id } } = await server.request("/pilot/api/partidas", host,
        { scenarioId: midway, mode: "ai", side, speed: 1 }, 201);
      rooms[side] = id;
      const api = "/pilot/api/partida/" + id;
      const { data: { epoch, revision } } = await server.request(api + "/estado", host);
      await server.request(api + "/orden", host, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    }
    await server.stop();
    for (const [side, id] of Object.entries(rooms)) {
      const file = path.join(server.saves, id + ".bin");
      const save = v8.deserialize(fs.readFileSync(file));
      save.paused = true;
      save.pauseReason = "manual";
      save.state.time = 60;
      const intel = save.state.intel[side] = {};
      const examples = [{ source: "radar" }, { observedClass: "vessel" }, { observedClass: "carrier" },
        { unitType: "carrier", label: side === "us" ? "Akagi" : "Yorktown" }];
      if (side === "us") examples.push({ observedClass: "cruiser" });
      for (const [i, info] of examples.entries()) {
        const key = "test-" + i;
        intel[key] = { id: key, source: "visual", kind: "naval", live: i === 0, seen: 60 - i * 5,
          pos: { x: 36 + i * 49, y: 144 }, heading: 1, velocity: { x: 0, y: 0 }, ...info };
      }
      fs.writeFileSync(file, v8.serialize(save));
    }
    await server.start();
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ locale: "es", viewport: { width: 1440, height: 900 } });
    const [name, value] = (await server.login("host")).split("=");
    await context.addCookies([{ name, value, url: server.origin }]);
    await context.route(url => url.origin !== server.origin, route => route.abort());
    await context.route("**/game.js", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("function renderMap() {", `
        window.contactCards = () => sprites.filter(s => s.navalCounter && s.kind === "enemy")
          .sort((a,b) => a.p.x - b.p.x).map(s => ({ ...s.symbol, p: s.p, bounds: s.bounds, anchored: s.onAnchor,
            palette: MidwayUnitConfiguration.surfacePalettes[s.enemy] }));
        window.centerOnMarked = () => {
          const pos = game.intel[game.human][marked].pos;
          camera.x = M.MAP.width / 2 - pos.x;
          camera.y = M.MAP.height / 2 - pos.y;
          renderMap();
        };
        function renderMap() {`);
      await route.fulfill({ response, body });
    });
    const errors = [];
    for (const [side, id] of Object.entries(rooms)) {
      const page = await context.newPage();
      page.setDefaultTimeout(5000);
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
      await page.locator("#language").selectOption("es");
      await page.locator("#tab-contacts").click();
      for (const width of [1440, 1024]) {
        await page.setViewportSize({ width, height: 900 });
        await page.waitForFunction(() => {
          const map = document.getElementById("map");
          return map.width === map.clientWidth;
        });
        const cards = await page.evaluate(() => window.contactCards());
        const icons = side === "us" ? ["unknownTrack", "vessel", "cvContact", "akagi", "caContact"] :
          ["unknownTrack", "vessel", "cvContact", "yorktown"];
        assert.deepEqual(cards.map(c => c.icon), icons);
        assert.deepEqual(cards.map(c => c.percent), [100, 83, 67, 50, 33].slice(0, icons.length));
        assert.equal(cards[2].title, "CV");
        if (side === "us") assert.equal(cards[4].title, "CA");
        for (const [i, c] of cards.entries()) {
          assert.ok(c.anchored);
          assert.ok(Math.abs(c.bounds.width - 46) < .001 && Math.abs(c.bounds.height - 46) < .001);
          assert.ok(Math.hypot(c.bounds.x + 23 - c.p.x, c.bounds.y + 23 - c.p.y) < .001);
          assert.equal(c.palette.ink, contactColors[side === "us" ? "jp" : "us"].ink);
          if (i) assert.ok(c.opacity < cards[i - 1].opacity && c.saturation < cards[i - 1].saturation);
          if (i !== 3) assert.doesNotMatch(c.name, /Akagi|Yorktown|Tone/);
        }
        if (process.env.CONTACT_OUTPUT) await page.locator("#map").screenshot({
          path: path.join(process.env.CONTACT_OUTPUT, side + "-" + width + ".png") });
      }
      const position = await page.evaluate(() => window.contactCards()[2].p);
      await page.locator("#map").click({ position });
      const detail = await page.locator("#contact-detail").innerText();
      assert.match(detail, /Portaaviones · 67% de vigencia/);
      assert.doesNotMatch(detail, /Akagi|Yorktown|Tone/);
      for (let level = 2; level <= 9; level++) {
        await page.locator("#zoom-in").press("Enter");
        const cv = await page.evaluate(() => {
          window.centerOnMarked();
          return window.contactCards().find(c => c.title === "CV");
        });
        assert.ok(cv.anchored && Math.abs(cv.bounds.width - 46) < .001);
        assert.equal(cv.percent, 67);
      }
      await page.close();
    }
    assert.deepEqual(errors, []);
  });

test("Radar and visual tracks leave both the map and panel at the scenario deadline",
  { skip: !process.env.CHROME_BIN }, async t => {
    const root = copyMidwayContent(temporary(t));
    const minutes = { air: 5, naval: 17 };
    const { engine } = configure(root, minutes);
    const server = await localServer(t, { prepare({ root: work }) {
      const catalogFile = path.join(work, "catalog.json");
      fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: root }]));
      return { catalogFile };
    } });
    const host = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", host,
      { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", host);
    await server.request(api + "/orden", host, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    await server.stop();
    const file = path.join(server.saves, id + ".bin");
    const save = v8.deserialize(fs.readFileSync(file));
    save.paused = true;
    save.pauseReason = "manual";
    save.state.time = 60;
    const intel = save.state.intel.us = {};
    let i = 0;
    for (const [kind, lifetime] of Object.entries(minutes)) for (const source of ["radar", "visual"]) {
      for (const age of [lifetime - .25, lifetime, lifetime + 1]) {
        const key = "test-" + i;
        intel[key] = { id: key, source, kind, live: false, seen: save.state.time - age,
          pos: { x: 40 + i % 4 * 52, y: 38 + Math.floor(i / 4) * 48 }, heading: 0, velocity: { x: 0, y: 0 } };
        i++;
      }
    }
    assert.deepEqual(engine.known(save.state, "us").map(c => c.id), ["test-0", "test-3", "test-6", "test-9"]);
    fs.writeFileSync(file, v8.serialize(save));
    await server.start();
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ locale: "en", viewport: { width: 1600, height: 960 } });
    const cookie = await server.login("host");
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: server.origin }]);
    await context.route(url => url.origin !== server.origin, route => route.abort());
    await context.route("**/game.js", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("function renderMap() {", `
        window.drawnContacts = () => sprites.filter(s => s.kind === "enemy" && s.draw).map(s => s.id);
        function renderMap() {`);
      await route.fulfill({ response, body });
    });
    const page = await context.newPage();
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#tab-contacts").click();
    const { data: { game } } = await server.request(api + "/estado", cookie);
    const expected = Object.values(game.intel.us).filter(c => game.time - c.seen < minutes[c.kind]).map(c => c.id).sort();
    assert.equal(expected.length, 4);
    assert.deepEqual((await page.evaluate(() => window.drawnContacts())).sort(), expected);
    assert.deepEqual((await page.locator("#contact-list button").evaluateAll(rows => rows.map(r => r.dataset.key))).sort(), expected);
    for (const key of expected) {
      const percent = game.intel.us[key].kind === "air" ? 5 : 1;
      assert.ok((await page.locator('#contact-list [data-key="' + key + '"] .state').textContent()).endsWith(" · " + percent + "%"));
    }
    for (const language of ["en", "es", "de", "pt-BR", "zh-CN"]) {
      await page.locator("#language").selectOption(language);
      const help = await page.locator("#help-ops").textContent();
      assert.match(help, /(?:^|\D)5\D+17\D/);
      assert.doesNotMatch(help, /\{\d+\}/);
    }
  });
