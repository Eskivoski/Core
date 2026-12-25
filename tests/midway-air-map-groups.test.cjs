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
const offsets = [0, 6, -11];

function observeMap(source) {
  return source.replace("function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {", `$&
    const markers = [];
    for (const sprite of visible) {
      if (!sprite.draw || !sprite.unit) continue;
      const draw = sprite.draw;
      sprite.draw = () => {
        draw();
        markers.push({ id: sprite.id, family: sprite.family, p: sprite.p, position: sprite.position,
          bounds: sprite.bounds, selected: sprite.selected, badges: sprite.badges,
          members: sprite.stack?.members.map(member => member.id) });
      };
    }
    window.airMapProbe = { markers, draft, center: projection().to({ x: 137.5, y: 100 }),
      scale: projection().scale, radius: EskivoskiInterface.mapScaleBar(projection()).miles * .45, level: viewport.zoomLevel() };
  `);
}

test("Air counts follow the chart scale while wave badges and individual selection follow their own data",
  { skip: !process.env.CHROME_BIN }, async t => {
    const room = await openRoom(t);
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const output = process.env.AIRE_OUTPUT;
    if (output) fs.mkdirSync(output, { recursive: true });
    await room.advance(7);
    await room.server.stop();
    const saved = room.read();
    for (const flight of Object.values(saved.state.flights)) if (flight.state === "air") {
      Object.assign(flight, { state: "ready", elements: [], order: null });
    }
    for (const [side, ids] of Object.entries(squads)) {
      saved.state.bases[side === "jp" ? "akagi" : "yorktown"].pos = center;
      for (const [index, id] of ids.entries()) {
        const flight = saved.state.flights[id];
        assert.ok(flight, id);
        const pos = { x: center.x + offsets[index], y: center.y };
        Object.assign(flight, {
          state: "air", package: 3, spent: false, order: { kind: "attack", target: "midway" },
          elements: [{ id: id + "-1", group: id, status: "air", ...chartFlightFields(saved, flight), pos,
            heading: 0, count: flight.count, fuel: 80, kind: "attack", target: "midway",
            route: [], returning: false, engagement: null }]
        });
      }
    }
    // Record the exact crossing before the clock moves these flights.
    if (saved.history.at(-1)?.time === saved.state.time) saved.history.pop();
    const catalog = createCatalog({ library });
    serverOperations().capture(catalog.context)(saved);
    fs.writeFileSync(room.file, v8.serialize(saved));
    await room.restart();
    await room.resume();

    async function visit(side, replayIndex) {
      for (const [width, height] of [[1440, 900], [390, 844]]) {
        const mobile = width === 390;
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, locale: "en-US" });
        try {
          const { origin } = room.server;
          const errors = [];
          context.on("weberror", error => errors.push(error.error().message));
          await context.route(url => url.origin !== origin, route => route.abort());
          await context.route(url => url.pathname === "/pilot/game.js", async route => {
            const response = await route.fetch();
            await route.fulfill({ response, body: observeMap(await response.text()) });
          });
          const [name, value] = room[side].split("=");
          await context.addCookies([{ name, value, url: origin }]);
          const page = await context.newPage();
          await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
          await page.locator("#game-area").waitFor();
          const replay = replayIndex !== undefined;
          if (replay) {
            await page.locator("#replay-toggle").click();
            await page.locator("#replay-view").selectOption(side);
            await page.locator("#replay-position").fill(String(replayIndex));
          }
          const ids = squads[side];
          const enemy = squads[side === "us" ? "jp" : "us"];
          const read = () => page.evaluate(() => window.airMapProbe);
          const screenshot = name => output && page.locator("#map").screenshot({
            path: path.join(output, [replay ? "replay" : "live", side, width, name].join("-") + ".png")
          });
          async function sample(level) {
            const probe = await read();
            assert.ok(probe, errors.join(" | ") || "No chart probe");
            assert.equal(probe.level, level);
            const aircraft = probe.markers.filter(m => ids.includes(m.id));
            const shown = aircraft.flatMap(m => m.members ?? [m.id]).sort();
            assert.equal(new Set(shown).size, shown.length);
            assert.ok(shown.every(id => ids.includes(id)));
            assert.ok(!probe.markers.some(m => enemy.includes(m.id)));
            const own = aircraft.find(m => m.id === ids[0]);
            assert.ok(own, JSON.stringify(aircraft));
            const ship = probe.markers.findIndex(m => m.family === "naval");
            assert.ok(ship >= 0 && ship < probe.markers.indexOf(own));
            const expected = ids.filter((id, i) => Math.abs(offsets[i]) <= probe.radius).sort();
            assert.deepEqual(own.members ?? [own.id], expected);
            const offset = expected.reduce((sum, id) => sum + offsets[ids.indexOf(id)], 0) / expected.length;
            assert.ok(Math.hypot(own.p.x - probe.center.x - offset * probe.scale, own.p.y - probe.center.y) < 1e-6);
            const circle = own.badges.find(b => b.circular);
            assert.equal(circle?.text, expected.length > 1 ? String(expected.length) : undefined);
            const wave = own.badges.find(b => !b.circular);
            assert.equal(wave?.text, replay ? undefined : "O·3");
            if (circle && wave) assert.ok(circle.y + circle.height <= wave.y || wave.y + wave.height <= circle.y);
            return { members: own.members, bounds: Object.fromEntries(Object.entries(own.bounds)
              .map(([key, value]) => [key, Math.round(value * 100) / 100])) };
          }
          const levels = [];
          const preview = page.locator("#map-preview");
          for (let level = 1; level <= 9; level++) {
            levels.push(await sample(level));
            if (!mobile && !replay && levels.at(-1).members?.length === 2 &&
                levels.at(-2)?.members?.length === 3) {
              const { badges } = (await read()).markers.find(m => m.id === ids[0]);
              for (const badge of badges) {
                await page.locator("#map").hover({ position: { x: badge.x + badge.width / 2, y: badge.y + badge.height / 2 } });
                await page.waitForFunction(count => document.querySelectorAll("#map-preview .preview-row").length === count,
                  badge.circular ? 2 : 3, { timeout: 3000 });
              }
              await page.mouse.move(0, 0);
            }
            if (level === 1 || level === 9) await screenshot("zoom-" + level);
            if (level < 9) await page.locator("#zoom-in").press("Enter");
          }
          assert.equal(levels[0].members.length, 3);
          if (!mobile && !replay) assert.ok(levels.some(level => level.members?.length === 2));
          assert.ok((levels[8].members?.length ?? 1) < levels[0].members.length);
          for (let level = 8; level >= 1; level--) {
            await page.locator("#zoom-out").press("Enter");
            assert.deepEqual(await sample(level), levels[level - 1]);
          }

          const b = levels[0].bounds;
          if (mobile) {
            await page.locator("#map").tap({ position: { x: b.x + b.width / 2, y: b.y + b.height / 2 } });
          } else {
            await page.locator("#map").hover({ position: { x: b.x + b.width / 2, y: b.y + b.height / 2 } });
            await preview.waitFor({ timeout: 3000 });
            assert.equal(await preview.locator(".preview-row svg.air").count(), 3);
            assert.equal(new Set(await preview.locator(".preview-row span").allTextContents()).size, 3);
            assert.equal(await preview.evaluate(el => el.style.getPropertyValue("--ink")), side === "jp" ? "#872e21" : "#123353");
            if (!replay) assert.match(await preview.innerText(), /Strike wave 3/);
            if (output) await page.locator(".map-viewport").screenshot({
              path: path.join(output, [replay ? "replay" : "live", side, "air-preview.png"].join("-"))
            });
            await page.mouse.move(0, 0);
            await preview.waitFor({ state: "hidden", timeout: 1000 });
            await page.locator("#map-stacks button")
              .and(page.getByRole("button", { name: /3 units/i })).press("Enter");
          }
          await page.locator("#stack-picker[open]").waitFor();
          assert.ok(await preview.isHidden());
          assert.deepEqual(await page.locator("#stack-members button").evaluateAll(buttons =>
            buttons.map(button => button.dataset.key).sort()), [...ids].sort());
          await page.locator('#stack-members button[data-key="' + ids[1] + '"]').click();
          assert.equal(await page.locator("#stack-picker").evaluate(dialog => dialog.open), false);
          assert.equal(await page.locator('.flight-button[data-key="' + ids[1] + '"]').getAttribute("aria-pressed"), "true");
          if (side === "jp" && !replay) {
            await page.locator('#fleet [data-key="expand-kaga"]').click();
            await page.locator('.flight-button[data-key="kaga-kate-1"]').click();
            await page.locator('#actions [data-key="plotAttack"]').press("Enter");
            const contact = page.locator('#contacts [data-key="midway"]');
            await contact.evaluate(button => button.closest("#contacts").addEventListener("click", () => {
              const canvas = document.getElementById("map");
              window.approachChartSize = {
                bitmap: [canvas.width, canvas.height], layout: [canvas.clientWidth, canvas.clientHeight]
              };
            }, { once: true }));
            await contact.press("Enter");
            const approachSize = await page.evaluate(() => window.approachChartSize);
            assert.deepEqual(approachSize.bitmap, approachSize.layout, "The approach redraws before another input");
            const map = page.locator("#map");
            await map.scrollIntoViewIfNeeded();
            const target = await map.evaluate(canvas => {
              const { center, markers } = window.airMapProbe;
              const rect = canvas.getBoundingClientRect();
              return {
                bitmap: [canvas.width, canvas.height], layout: [canvas.clientWidth, canvas.clientHeight],
                members: markers.find(marker => marker.position?.x === 137.5 && marker.position?.y === 100)?.members,
                x: rect.left + center.x * rect.width / canvas.width,
                y: rect.top + center.y * rect.height / canvas.height
              };
            });
            assert.deepEqual(target.bitmap, target.layout, "The approach chart uses the current layout");
            assert.ok(target.members?.includes(ids[1]));
            if (mobile) await page.touchscreen.tap(target.x, target.y);
            else await page.mouse.click(target.x, target.y);
            await page.waitForFunction(() => window.airMapProbe.draft.length === 1);
            const [waypoint] = (await read()).draft;
            assert.ok(Math.hypot(waypoint.x - center.x, waypoint.y - center.y) < 2, JSON.stringify(waypoint));
            assert.equal(await page.locator("#stack-picker").evaluate(dialog => dialog.open), false);
          }
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }
    for (const side of ["us", "jp"]) {
      const before = (await room.view(room[side])).game.flights;
      await visit(side);
      assert.deepEqual((await room.view(room[side])).game.flights, before);
    }

    await room.advance();
    await room.restart();
    const { frames } = await room.replay();
    const index = frames.findIndex(frame => frame.time === 7 && frame.flights.some(flight =>
      flight.id === squads.jp[0] && flight.airborne[0]));
    assert.ok(index > 0);
    for (const side of ["us", "jp"]) await visit(side, index);
  });
