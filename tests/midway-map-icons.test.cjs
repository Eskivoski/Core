"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { openRoom, pair } = require("./fixtures/g01/midway.cjs");
const { chartFlightFields, library } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const squads = {
  jp: [...pair, "akagi-zero-1"],
  us: ["yorktown-sbd-1", "yorktown-sbd-2", "yorktown-wildcat-1"]
};
const center = { x: 137.5, y: 100 };

function observeMap(source) {
  assert.ok(source.includes("function paintCounter(sprite, box, layout) {"));
  return source
    .replace("function paintCounter(sprite, box, layout) {", "$& throw Error('Unexpected map counter');")
    .replace(
      "function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {",
      `$&
    if (guides.length || ordered.some(m => !m.covered && !m.fixed && !m.onAnchor)) {
      throw Error("Unexpected displaced marker");
    }
    const markers = [];
    for (const sprite of visible) {
      if (!sprite.draw || !sprite.unit) continue;
      const paint = sprite.paint;
      if (paint) sprite.paint = (at, ...args) => {
        if (at.x !== sprite.p.x || at.y !== sprite.p.y) throw Error("Unexpected icon offset");
        paint(at, ...args);
      };
      const draw = sprite.draw;
      sprite.draw = () => {
        draw();
        markers.push({ id: sprite.id, family: sprite.family, p: sprite.p, number: sprite.stack?.number,
          members: sprite.stack?.members.map(member => member.id) });
      };
    }
    window.iconProbe = { markers, level: viewport.zoomLevel() };
  `
    );
}

test(
  "Midway charts use icons and retain counter cards, group pickers and Task Force identities",
  { skip: !process.env.CHROME_BIN },
  async (t) => {
    const room = await openRoom(t);
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const output = process.env.ICONS_OUTPUT;
    if (output) fs.mkdirSync(output, { recursive: true });
    await room.advance(7);
    await room.server.stop();
    const saved = room.read();
    for (const flight of Object.values(saved.state.flights))
      if (flight.state === "air") {
        Object.assign(flight, { state: "ready", elements: [], order: null });
      }
    for (const ids of Object.values(squads)) {
      for (const [index, id] of ids.entries()) {
        const flight = saved.state.flights[id];
        assert.ok(flight, id);
        const pos = { x: center.x + 33 + [0, 6, -9][index], y: center.y - 36 };
        Object.assign(flight, {
          state: "air",
          package: 3,
          spent: false,
          order: { kind: "attack", target: "midway" },
          elements: [
            {
              id: id + "-1",
              group: id,
              status: "air",
              ...chartFlightFields(saved, flight),
              pos,
              heading: 0,
              count: flight.count,
              fuel: 80,
              kind: "attack",
              target: "midway",
              route: [],
              returning: false,
              engagement: null
            }
          ]
        });
      }
    }
    const set = (id, x, y) => {
      saved.state.bases[id].pos = { x, y };
    };
    set("yorktown", 102, 68);
    set("enterprise", 111, 68);
    set("hornet", 175, 133);
    set("akagi", 117, 70);
    set("kaga", 150, 131);
    set("tone", 117, 70);
    set("hiryu", 159, 131);
    set("soryu", 83, 142);
    set("chikuma", 83, 142);
    // Record the exact crossing before the clock moves these flights.
    if (saved.history.at(-1)?.time === saved.state.time) saved.history.pop();
    const catalog = createCatalog({ library });
    serverOperations().capture(catalog.context)(saved);
    fs.writeFileSync(room.file, v8.serialize(saved));
    await room.restart();
    await room.resume();

    const route = [
      { x: 188, y: 96 },
      { x: 213, y: 75 }
    ];
    await room.act(room.us, { kind: "taskForce", action: "create", ids: ["enterprise", "yorktown"], route });
    await room.act(room.jp, { kind: "taskForce", action: "create", ids: ["kaga", "hiryu"], route });
    async function visit(side, replayIndex) {
      for (const [width, height] of [
        [1440, 900],
        [390, 844]
      ]) {
        const mobile = width === 390;
        const context = await browser.newContext({
          viewport: { width, height },
          hasTouch: mobile,
          isMobile: mobile,
          locale: "es-ES"
        });
        try {
          const { origin } = room.server;
          const errors = [];
          context.on("weberror", (error) => errors.push(error.error().message));
          await context.route(
            (url) => url.origin !== origin,
            (route) => route.abort()
          );
          await context.route(
            (url) => url.pathname === "/pilot/game.js",
            async (route) => {
              const response = await route.fetch();
              await route.fulfill({ response, body: observeMap(await response.text()) });
            }
          );
          const [name, value] = room[side].split("=");
          await context.addCookies([{ name, value, url: origin }]);
          const page = await context.newPage();
          page.setDefaultTimeout(4500);
          await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
          await page.locator("#game-area").waitFor();
          const replay = replayIndex !== undefined;
          if (replay) {
            await page.locator("#replay-toggle").click();
            await page.locator("#replay-view").selectOption(side);
            await page.locator("#replay-position").fill(String(replayIndex));
          }
          const enemy = squads[side === "us" ? "jp" : "us"];
          const read = () => page.evaluate(() => window.iconProbe);
          await page.locator("#language").selectOption("es");
          const shot = async (name) => {
            if (output && !replay)
              await page.screenshot({ path: path.join(output, [name, side, width].join("-") + ".png") });
          };
          await page.waitForFunction(() => window.iconProbe?.markers.length);

          const tf = page.locator('#map-stacks button[aria-label*="TF 1"]');
          if (!replay) {
            await page.locator("#map").focus();
            await shot("start");
            if (side === "jp") {
              const mark = await read();
              const g = mark.markers.find((m) => m.members?.includes("akagi"));
              assert.deepEqual([...g.members].sort(), ["akagi", "tone"]);
              assert.equal(mark.markers.filter((m) => m.id === "akagi" || m.id === "tone").length, 1);
              const map = page.locator("#map");
              if (mobile) await map.tap({ position: g.p });
              else await map.click({ position: g.p });
              await page.locator("#stack-picker[open]").waitFor();
              const buttons = page.locator("#stack-members button");
              assert.deepEqual((await buttons.evaluateAll((rows) => rows.map((b) => b.dataset.key))).sort(), [
                "akagi",
                "tone"
              ]);
              await shot("stack");
              await page.locator("#stack-close").click();
            }
            await tf.waitFor({ state: "attached" });
            await tf.press("Enter");
            await page.locator("#stack-picker[open]").waitFor();
            const ships = await page
              .locator("#stack-members button")
              .evaluateAll((bs) => bs.map((b) => b.dataset.key).sort());
            assert.deepEqual(ships, side === "jp" ? ["hiryu", "kaga"] : ["enterprise", "yorktown"]);
            await page.locator("#stack-members button").first().click();
            await page.locator("#selection-title .unit-counter").waitFor({ state: "attached" });
            await page.locator("#map").focus();
            await shot("panel");
          }
          for (let level = 1; level <= 9; level++) {
            await page.waitForFunction((l) => window.iconProbe?.level === l, level);
            const probe = await read();
            const air = probe.markers.filter((m) => m.family === "air");
            if (level === 1) assert.ok(air.length);
            assert.ok(!air.some((m) => enemy.includes(m.id)));
            if (level === 1) {
              const fleet = probe.markers.filter((m) => m.family === "naval");
              assert.ok(
                fleet.some((m) => m.number === 1 && m.members?.length === 2),
                JSON.stringify(fleet)
              );
              if (side === "jp") assert.ok(fleet.some((m) => !m.number && m.members?.length === 2));
            }
            if ([2, 4, 6, 9].includes(level)) await shot("level" + level);
            if (level < 9) await page.locator("#zoom-in").press("Enter");
          }
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }
    for (const side of ["us", "jp"]) await visit(side);
    await room.advance();
    await room.restart();
    const { frames } = await room.replay();
    const index = frames.findLastIndex((f) => f.time === 7);
    assert.ok(index > 0);
    for (const side of ["us", "jp"]) await visit(side, index);
  }
);
