"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fixture, library, midway } = require("./scenario-fixture.cjs");
const { order } = require("./fixtures/l04/remote.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");

// Observe actual canvas paint order and the hit target without changing the map state.
function observe(source) {
  return source.replace("function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {", `$&
    window.chart = { phase: game.phase, level: viewport.zoomLevel(), ships: [], guides: guides.filter(g => g.sprite.family === "naval").length };
  `).replace("function paintCounter(sprite, box, layout) {", `$&
    if (sprite.family === "naval") {
      const { x, y, width, height } = canvas.getBoundingClientRect();
      window.chart.ships.push({ id: sprite.id, selected: sprite.selected, anchor: sprite.onAnchor,
        p: sprite.p, center: { x: box.x + box.width / 2, y: box.y + box.height / 2 },
        hit: spritesAt(sprite.p)[0]?.id, members: sprite.stack?.members.map(m => m.id),
        client: { x: x + sprite.p.x * width / canvas.width, y: y + sprite.p.y * height / canvas.height } });
    }
  `);
}

test("Overlapping setup ships follow panel selection and drag priority until both players start",
  { skip: !process.env.CHROME_BIN, timeout: 90000 }, async t => {
    const { engine } = createCatalog({ library }).main.current;
    const server = await fixture(t);
    const jp = await server.login("host");
    const us = await server.login("one");
    const { data: { id } } = await server.request("/pilot/api/partidas", jp,
      { scenarioId: midway, mode: "pvp", side: "jp", speed: .5 }, 201);
    const api = "/pilot/api/partida/" + id;
    const view = async cookie => (await server.request(api + "/estado", cookie)).data;
    await server.request(api + "/entrar", us, { invite: (await view(jp)).invite });
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [];
    const clients = [];
    for (const [side, cookie, pair] of [["us", us, ["enterprise", "hornet"]], ["jp", jp, ["akagi", "kaga"]]]) {
      const pos = engine.sectorPoint(side, .45, 80);
      for (const ship of pair) {
        await server.request(api + "/orden", cookie, order(await view(cookie), { kind: "deploy", id: ship, pos }));
      }
      const touch = side === "jp";
      const context = await browser.newContext({ isMobile: touch, hasTouch: touch, locale: "en",
        viewport: touch ? { width: 390, height: 844 } : { width: 1600, height: 960 } });
      const [name, value] = cookie.split("=");
      await context.addCookies([{ name, value, url: server.origin }]);
      await context.route(url => url.origin !== server.origin, route => route.abort());
      await context.route(url => url.pathname === "/pilot/game.js", async route => {
        const response = await route.fetch();
        await route.fulfill({ response, body: observe(await response.text()) });
      });
      const page = await context.newPage();
      page.setDefaultTimeout(7000);
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
      await page.locator("#game-area").waitFor();
      const read = () => page.evaluate(() => window.chart);
      const click = selector => touch ? page.locator(selector).tap() : page.locator(selector).click();
      const checkSetup = async () => {
        const { phase, ships, guides } = await read();
        assert.equal(phase, "setup");
        assert.equal(guides, 0);
        for (const ship of ships) {
          assert.equal(ship.anchor, true, ship.id);
          assert.equal(ship.members, undefined);
          assert.ok(Math.hypot(ship.center.x - ship.p.x, ship.center.y - ship.p.y) < 1e-6);
        }
        const same = ships.filter(s => pair.includes(s.id));
        assert.equal(same.length, 2);
        assert.deepEqual(same[0].center, same[1].center);
        return ships;
      };
      for (const ship of pair) {
        await click('#fleet [data-key="' + ship + '"]');
        await page.waitForFunction(id => window.chart.ships.some(s => s.id === id && s.selected), ship);
        const top = (await checkSetup()).at(-1);
        assert.equal(top.id, ship);
        assert.equal(top.hit, ship);
      }
      if (!touch) {
        const ships = await checkSetup();
        const from = ships.find(s => s.id === "yorktown").client;
        const to = ships.at(-1).client;
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 6 });
        const preview = (await checkSetup()).at(-1);
        assert.equal(preview.id, "yorktown");
        assert.equal(preview.hit, preview.id);
        assert.ok(Math.hypot(preview.client.x - to.x, preview.client.y - to.y) < 2);
        const sent = page.waitForRequest(r => new URL(r.url()).pathname === api + "/orden");
        await page.mouse.up();
        const request = await sent;
        assert.equal(request.postDataJSON().cmd.kind, "deploy");
        assert.equal(request.postDataJSON().cmd.id, preview.id);
        assert.equal((await request.response()).status(), 200);
      }
      for (let level = 2; level <= 9; level++) {
        await page.locator("#zoom-in").press("Enter");
        await page.locator("#map-center").press("Enter");
        assert.equal((await read()).level, level);
        await checkSetup();
      }
      await click("#zoom-reset");
      clients.push({ page, pair, click, read, checkSetup });
    }
    const ready = clients[0].page.waitForResponse(r => new URL(r.url()).pathname === api + "/orden");
    await clients[0].click("#start");
    assert.equal((await ready).status(), 200);
    assert.equal((await view(us)).ready.us, true);
    await clients[0].checkSetup();
    await clients[1].click("#start");
    for (const { page, pair, read } of clients) {
      await page.waitForFunction(() => window.chart.phase === "play");
      const { ships } = await read();
      const groups = ships.filter(s => s.members?.some(id => pair.includes(id)));
      assert.equal(groups.length, 1);
      assert.ok(pair.every(id => groups[0].members.includes(id)));
      assert.equal(ships.filter(s => pair.includes(s.id) && !s.members).length, 0);
      await page.locator("#map").scrollIntoViewIfNeeded();
      const { x, y } = (await read()).ships.find(s => s.id === groups[0].id).client;
      await page.mouse.click(x, y);
      await page.locator("#stack-picker[open]").waitFor();
      const ids = await page.locator("#stack-members button").evaluateAll(nodes => nodes.map(n => n.dataset.key));
      assert.ok(pair.every(id => ids.includes(id)));
    }
    assert.deepEqual(errors, []);
  });
