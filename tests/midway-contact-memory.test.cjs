"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { copyMidwayContent, localServer, midway, temporary } = require("./scenario-fixture.cjs");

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
    for (const language of ["en", "es", "de", "pt-BR", "zh-CN"]) {
      await page.locator("#language").selectOption(language);
      const help = await page.locator("#help-ops").textContent();
      assert.match(help, /(?:^|\D)5\D+17\D/);
      assert.doesNotMatch(help, /\{\d+\}/);
    }
  });
