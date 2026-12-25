"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { openRoom, pair } = require("./fixtures/g01/midway.cjs");

function observeCounters() {
  const sources = new WeakMap();
  window.Path2D = class extends Path2D {
    constructor(shape) {
      super(shape);
      sources.set(this, shape);
    }
  };
  const ctx = CanvasRenderingContext2D.prototype;
  const { fillRect, fillText, fill, roundRect, rect, arc, drawImage } = ctx;
  const stock = new WeakMap();
  let stockCount = 0;
  window.navalPaint = [];
  ctx.fillRect = function (x, y, width, height) {
    if (this.canvas.id === "map" && x === 0 && y === 0 &&
        width === this.canvas.width && height === this.canvas.height) window.navalPaint = [];
    return fillRect.apply(this, arguments);
  };
  ctx.fillText = function (text, x, y) {
    if (this.canvas.id === "map") window.navalPaint.push({ text: String(text), x, y });
    return fillText.apply(this, arguments);
  };
  ctx.fill = function (shape) {
    if (this.canvas.id === "map" && sources.has(shape)) {
      const { a, b, e, f } = this.getTransform();
      window.navalPaint.push({ shape: sources.get(shape), a, b, e, f });
    }
    return fill.apply(this, arguments);
  };
  ctx.rect = function (x, y, width, height) {
    if (this.canvas.id === "map" && x === 30.5 && y === 28 && width === 13 && height === 13) {
      window.navalPaint.push({ indicator: "square" });
    }
    return rect.apply(this, arguments);
  };
  ctx.arc = function (x, y, radius, start, end) {
    if (this.canvas.id === "map" && x === 37 && y === 9 && radius === 6.45 && start === 0 && end === Math.PI * 2) {
      window.navalPaint.push({ indicator: "circle" });
    }
    return arc.apply(this, arguments);
  };
  ctx.roundRect = function (x, y, width, height, radius) {
    if (this.canvas.id === "map" && width === 68 && height === 62 && radius === 4) {
      window.navalPaint.push({ face: [x, y] });
    }
    return roundRect.apply(this, arguments);
  };
  ctx.drawImage = function (source, x, y) {
    if (this.canvas.id === "map" && source.width === 68 && source.height === 65 && x === 0 && y === 0) {
      if (!stock.has(source)) {
        const { data } = source.getContext("2d").getImageData(0, 0, 68, 65);
        const red = (x, y) => data[(y * 68 + x) * 4];
        const mean = (x, y) => Array.from({ length: 8 }, (_, i) => red(x + i, y))
          .reduce((sum, value) => sum + value, 0) / 8;
        const grain = Math.max(...Array.from({ length: 8 }, (_, i) => Math.abs(red(27 + i, 28) - red(28 + i, 28))));
        stock.set(source, { id: ++stockCount, grain, lit: mean(9, 12), shaded: mean(50, 49), edge: mean(27, 63) });
      }
      const { a, e, f } = this.getTransform();
      window.navalPaint.push({ stock: stock.get(source), center: [e + 34 * a, f + 32 * a] });
    }
    return drawImage.apply(this, arguments);
  };
}

test("Midway paints one surface counter per visible group or Task Force in live and replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const room = await openRoom(t);
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const output = process.env.SIMBOLO_OUTPUT;
    if (output) fs.mkdirSync(output, { recursive: true });

    await room.advance(7);
    await room.server.stop();
    const saved = room.read();
    const point = (x, y) => ({ x, y });
    const center = point(128, 90);
    const positions = {
      enterprise: center, hornet: point(146, 90), yorktown: point(225, 160),
      akagi: center, tone: point(130, 90), kaga: point(40, 35),
      hiryu: point(40, 145), soryu: point(125, 160), chikuma: point(60, 160)
    };
    for (const [id, pos] of Object.entries(positions)) saved.state.bases[id].pos = pos;
    for (const id of pair) saved.state.flights[id].elements[0].pos = center;
    fs.writeFileSync(room.file, v8.serialize(saved));
    await room.restart();
    await room.resume();

    const command = (side, cmd) => room.act(room[side], { kind: "taskForce", ...cmd });
    const route = [center, point(150, 90)];
    const sizes = [[1440, 900], [390, 844]];
    async function visit(side, inspect) {
      for (const [width, height] of sizes) {
        const mobile = width === 390;
        const context = await browser.newContext({ viewport: { width, height }, hasTouch: mobile, isMobile: mobile, locale: "en-US" });
        try {
          const { origin } = room.server;
          const errors = [];
          context.on("weberror", error => errors.push(error.error().message));
          await context.route(url => url.origin !== origin, route => route.abort());
          const [name, value] = room[side].split("=");
          await context.addCookies([{ name, value, url: origin }]);
          await context.addInitScript(observeCounters);
          const page = await context.newPage();
          await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
          await page.locator("#game-area").waitFor();
          await inspect(page, mobile, width);
          assert.deepEqual(errors, []);
        } finally {
          await context.close();
        }
      }
    }

    async function counter(page, label, type, count, number, highContrast = false) {
      const control = page.getByRole("button", { name: label, exact: true });
      await control.waitFor({ timeout: 5000 });
      assert.equal(await control.count(), 1);
      const draw = await page.evaluate(type => ({ paint: window.navalPaint, silhouette: MidwayUnitArt[type] }), type);
      assert.ok(draw.silhouette, "The representative uses the catalog silhouette");
      const index = draw.paint.findIndex(entry => entry.shape === draw.silhouette);
      assert.ok(index > 0, "The expected hull was drawn");
      const shadow = draw.paint.findLastIndex((entry, i) => i < index && (entry.stock || entry.face?.[1] === 3));
      assert.ok(shadow >= 0);
      const face = draw.paint.slice(shadow, index);
      if (highContrast) {
        assert.deepEqual(face.filter(entry => entry.face).map(entry => entry.face), [[0, 3], [0, 0]]);
      } else {
        const { grain, lit, shaded, edge } = face[0].stock;
        assert.ok(grain >= 5, "Adjacent pixels show fine-grained variation");
        assert.ok(lit > shaded && shaded > edge, "The upper left catches the light above the cardboard edge");
      }
      const footer = number ? "TF·" + number : label.startsWith("TF 16 ·") ? "TF 16" : null;
      assert.deepEqual(face.filter(entry => entry.indicator), [{ indicator: footer ? "square" : "circle" }]);
      const texts = face.filter(entry => entry.text);
      assert.deepEqual(texts.map(entry => entry.text), footer ?
        [label.split(" · ").at(-1), String(count), footer] : [String(count)]);
      assert.deepEqual(texts.find(entry => entry.x === 37),
        { text: String(count), x: 37, y: footer ? 38.4 : 12.6 });
      return draw.paint;
    }
    async function shot(page, name) {
      if (output) await page.locator("#map").screenshot({ path: path.join(output, name + ".png") });
    }
    async function zoomPair(page) {
      const group = "TF 16 · 2 ships · United States · Enterprise";
      const stockFor = paint => {
        const hull = paint.findIndex(entry => entry.shape === enterprise);
        return paint.findLast((entry, index) => index < hull && entry.stock)?.stock;
      };
      const enterprise = await page.evaluate(() => MidwayUnitArt.enterprise);
      const original = stockFor(await counter(page, group, "enterprise", 2));
      await shot(page, "historical-us-" + page.viewportSize().width);
      const contrast = page.locator("#map-contrast");
      await contrast.click();
      await counter(page, group, "enterprise", 2, undefined, true);
      await contrast.click();
      assert.deepEqual(stockFor(await counter(page, group, "enterprise", 2)), original);
      for (let i = 0; i < 8; i++) await page.locator("#zoom-in").press("Enter");
      assert.equal(await page.getByRole("button", { name: group, exact: true }).count(), 0);
      assert.deepEqual(await page.evaluate(() => ["enterprise", "hornet"].map(id => {
        const hull = window.navalPaint.find(entry => entry.shape === MidwayUnitArt[id]);
        const background = window.navalPaint.find(entry => entry.center &&
          Math.hypot(entry.center[0] - hull.e, entry.center[1] - hull.f) < .001);
        return background?.stock?.id;
      })), [original.id, original.id]);
      for (let i = 0; i < 8; i++) await page.locator("#zoom-out").press("Enter");
      assert.deepEqual(stockFor(await counter(page, group, "enterprise", 2)), original);
    }

    await room.act(room.us, { kind: "organization", action: "split", from: "yorktown-wildcat-1", count: 2 });
    await visit("us", zoomPair);
    await visit("jp", async (page, mobile, width) => {
      await checkAircraft(page, "2 ships · Japan · Akagi", "akagi", 2);
      await shot(page, "live-jp-visual-" + width);
    });
    await command("us", { action: "create", ids: ["yorktown", "hornet"], route });
    const joined = await command("us", { action: "join", number: 1, ids: ["enterprise"], route });
    assert.equal(joined.game.taskForces[0].representativeId, "hornet");
    const flightsBefore = (await room.view()).game.flights;
    const japanese = await command("jp", { action: "create", ids: ["tone", "akagi"], flagshipId: "tone", route });
    assert.equal(japanese.game.taskForces[0].representativeId, "akagi");
    assert.ok(!JSON.stringify(joined.game.taskForces).includes("akagi"));
    assert.deepEqual(japanese.game.flights, flightsBefore);
    await room.restart();

    const hornet = "TF 1 · 3 ships · United States · Hornet";
    const akagi = "TF 1 · 2 ships · Japan · Akagi";
    const tone = "TF 1 · 1 ship · Japan · Tone";
    await visit("us", async (page, mobile, width) => {
      await counter(page, hornet, "hornet", 3, 1);
      await shot(page, "live-us-" + width);
      const button = page.getByRole("button", { name: hornet, exact: true });
      const [card, map] = await Promise.all([button.boundingBox(), page.locator("#map").boundingBox()]);
      const position = { x: card.x - map.x + card.width / 2, y: card.y - map.y + card.height / 2 };
      if (mobile) {
        await page.locator("#map").tap({ position });
      } else {
        const preview = page.locator("#map-preview");
        await page.locator("#map").hover({ position });
        await preview.waitFor({ timeout: 3000 });
        assert.match(await preview.innerText(), /TF 1/);
        assert.deepEqual((await preview.locator(".preview-row span").allTextContents()).sort(),
          ["Enterprise", "Hornet", "Yorktown"]);
        assert.equal(await preview.evaluate(el => getComputedStyle(el).pointerEvents), "none");
        if (output) await page.locator(".map-viewport").screenshot({ path: path.join(output, "task-force-preview.png") });
        await page.locator("#map").click({ position });
        await page.locator("#stack-picker[open]").waitFor();
        assert.ok(await preview.isHidden());
        await page.locator("#stack-close").click();
        await button.focus();
        await button.press("Enter");
      }
      assert.deepEqual((await page.locator("#stack-members button").evaluateAll(rows => rows.map(row => row.dataset.key))).sort(),
        ["enterprise", "hornet", "yorktown"]);
      await page.locator("#stack-close").click();
    });
    const aircraft = new Map();
    async function checkAircraft(page, label, type, count, number) {
      const paint = await counter(page, label, type, count, number);
      const paths = await page.evaluate(() => [MidwayUnitArt.val, MidwayUnitArt.akagi, MidwayUnitArt.tone]);
      const index = paint.findLastIndex(entry => entry.shape === paths[0]);
      assert.ok(index > paint.findIndex(entry => entry.shape === paths[type === "akagi" ? 1 : 2]));
      const [width, height] = await page.locator("#map").evaluate(map => [map.width, map.height]);
      const { shape, a, b, e, f } = paint[index];
      return { shape, a, b, x: e - width / 2, y: f - height / 2 };
    }
    await visit("jp", async (page, mobile, width) => {
      const drawn = await checkAircraft(page, akagi, "akagi", 2, 1);
      assert.ok(Math.hypot(drawn.x, drawn.y) < 60);
      await shot(page, "live-jp-" + width);
      await page.locator("#zoom-in").press("Enter");
      await counter(page, akagi, "akagi", 2, 1);
      await page.locator("#zoom-out").press("Enter");
      aircraft.set(width, drawn);
    });

    await room.resume();
    const before = (await room.view()).game;
    const departed = (await room.act(room.jp, { kind: "course", ids: ["akagi"], route: [point(155, 94)] })).game;
    assert.equal(departed.taskForces[0].number, 1);
    assert.equal(departed.taskForces[0].representativeId, "tone");
    assert.deepEqual(departed.flights, before.flights);
    assert.deepEqual(departed.bases.tone.pos, before.bases.tone.pos);
    assert.equal(departed.bases.tone.heading, before.bases.tone.heading);
    await visit("jp", async (page, mobile, width) => {
      assert.deepEqual(await checkAircraft(page, tone, "tone", 1, 1), aircraft.get(width));
      await shot(page, "live-jp-tone-" + width);
    });

    await room.advance();
    await room.restart();
    const { frames } = await room.replay();
    const index = (id, count) => frames.findIndex(frame => frame.taskForces?.some(force =>
      force.representativeId === id && force.memberIds.length === count));
    await visit("jp", async (page, mobile, width) => {
      await page.locator("#replay-toggle").click();
      const slider = page.locator("#replay-position");
      await slider.waitFor();
      async function seek(side, frame) {
        assert.ok(frame > 0);
        await page.locator("#replay-view").selectOption(side);
        await slider.fill(String(frame));
        assert.equal(Number(await slider.inputValue()), frame);
      }
      const visualIndex = frames.findIndex(frame => frame.time === 7 && !frame.taskForces?.length &&
        frame.ships.some(ship => ship.id === "enterprise" && ship.pos.x === center.x));
      await seek("us", visualIndex);
      await zoomPair(page);
      await seek("us", index("hornet", 3));
      await counter(page, hornet, "hornet", 3, 1);
      assert.equal(await page.getByRole("button", { name: akagi, exact: true }).count(), 0);
      await shot(page, "replay-us-" + width);
      await seek("jp", index("akagi", 2));
      await checkAircraft(page, akagi, "akagi", 2, 1);
      assert.equal(await page.getByRole("button", { name: hornet, exact: true }).count(), 0);
      await seek("jp", index("tone", 1));
      await checkAircraft(page, tone, "tone", 1, 1);
      await shot(page, "replay-jp-tone-" + width);
    });
  });
