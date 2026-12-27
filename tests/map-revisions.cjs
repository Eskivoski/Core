"use strict";

// Opt-in integration test. LIBRARY_DIR is the previous Midway release and
// M04_LIBRARY_DIR is the candidate with the chart (two complete roots).
// M04_B01_SERVER additionally compares the same room with the prior Core.
const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { chromium } = require("playwright");
const { library, midway, fixture } = require("./scenario-fixture.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");

assert.ok(process.env.M04_LIBRARY_DIR && process.env.MIDWAY_LEGACY_SERVER,
  "Set M04_LIBRARY_DIR to the chart release and MIDWAY_LEGACY_SERVER to IC 004");
const active = path.resolve(process.env.M04_LIBRARY_DIR);
const previous = process.env.M04_B01_SERVER;
const original = "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd";
const candidate = loadScenario(active, midway);
const current = definitionFor(candidate).sha256;
const demo = { mode: "demo", side: "us", speed: 4 };
const api = id => "/pilot/api/partida/" + id;

async function restart(p, libraryDir, ...previousLibraries) {
  fs.writeFileSync(path.join(p.root, "catalog.json"), JSON.stringify([
    { id: midway, launchBase: "./", libraryDir, previousLibraries }
  ]));
  await p.start();
}

test("the IC 004 binary needs its original Library even with the new chart active", async t => {
  const p = await fixture(t, { legacy: true });
  const { data: { id }, cookie } = await p.request("/old/api/partidas", null, demo, 201);
  p.store.legacyRooms = { [id]: { us: p.hostId } };
  p.saveStore();
  await p.stop();
  const file = path.join(p.saves, id + ".bin");
  const bytes = fs.readFileSync(file);
  await restart(p, active);
  const player = await p.login("host") + "; " + cookie.split(";")[0];
  await p.request(api(id) + "/estado", player, undefined, 409);
  assert.deepEqual(fs.readFileSync(file), bytes);
  await restart(p, active, library);
  const { data } = await p.request(api(id) + "/estado", player);
  assert.equal(data.definition.sha256, original);
  assert.equal(data.game.human, demo.side);
  assert.deepEqual(fs.readFileSync(file), bytes);
});

test("the name box follows the painted pixels and halo on narrow and desktop canvases", async t => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage();
  await page.addScriptTag({ path: path.join(__dirname, "../interface/web/interface.js") });
  const results = await page.evaluate(({ width, height, anchor, chart, colors }) => {
    const dimensions = { width, height };
    const samples = [];
    for (const [w, h, zoom, label] of [[304, 256, 1, "Midway"], [304, 256, 2, "Isla del Sur"],
      [304, 256, 8, "Midway"], [900, 600, 1, "Bahía Azul"], [900, 600, 4, "Midway"]]) {
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const ctx = canvas.getContext("2d");
      const viewport = EskivoskiInterface.createMapViewport(canvas, dimensions);
      if (zoom > 1) viewport.zoomWithButton(zoom, () => {}, () => {});
      const layer = MidwayChart.create("sample", { dimensions, anchor, chart: { ...chart, label } }, colors);
      // Mirror only the actual name calls onto a transparent canvas to
      // measure the rasterized glyphs independently of the layout code.
      const mask = canvas.cloneNode().getContext("2d");
      for (const method of ["fillText", "strokeText"]) {
        const paint = ctx[method].bind(ctx);
        ctx[method] = (text, x, y) => {
          if (text === label) {
            for (const key of ["font", "textAlign", "textBaseline", "lineJoin", "lineWidth"]) mask[key] = ctx[key];
            mask[method](text, x, y);
          }
          paint(text, x, y);
        };
      }
      const box = layer.paint(ctx, viewport.projection(), "es");
      const { data } = mask.getImageData(0, 0, w, h);
      let left = w, top = h, right = 0, bottom = 0;
      for (let i = 0; i < w * h; i++) {
        if (!data[i * 4 + 3]) continue;
        const x = i % w, y = Math.floor(i / w);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
      samples.push({ w, h, zoom, label, box, ink: [left, top, right, bottom] });
    }
    return samples;
  }, { ...candidate.map, colors: JSON.parse(fs.readFileSync(path.join(__dirname,
    "../../Library/scenarios/midway-1942/colors.json"))) });
  for (const sample of results) {
    const { box, ink } = sample;
    t.diagnostic(JSON.stringify(sample));
    assert.deepEqual(Object.keys(box).sort(), ["height", "width", "x", "y"]);
    const edges = [box.x, box.y, box.x + box.width, box.y + box.height];
    // TextMetrics is fractional. The antialiased mask covers whole pixels.
    assert.ok(edges.every((edge, i) => Math.abs(edge - ink[i]) <= 1.5), JSON.stringify(sample));
  }
  assert.ok(results[0].box.y > 128 && results[1].box.y < 128);
  assert.ok(results[1].box.width > results[0].box.width);
});

// Capture the actual canvas at the map border, before pieces and contacts.
// Both passes use the same zoom buttons and start at the overview.
async function background(page, hash) {
  const result = await page.evaluate(() => {
    const ctx = document.getElementById("map").getContext("2d");
    const labels = [];
    const outlines = [];
    const fill = ctx.fill;
    const fillText = ctx.fillText;
    const strokeRect = ctx.strokeRect;
    let pixels;
    document.getElementById("zoom-reset").click();
    for (let i = 0; i < 4; i++) document.getElementById("zoom-in").click();
    ctx.fill = function (...args) {
      if (!pixels && args[0] instanceof Path2D) outlines.push(this.fillStyle);
      return fill.apply(this, args);
    };
    ctx.fillText = function (...args) {
      if (!pixels) labels.push(args[0]);
      return fillText.apply(this, args);
    };
    ctx.strokeRect = function (...args) {
      strokeRect.apply(this, args);
      pixels ??= this.canvas.toDataURL();
    };
    document.getElementById("zoom-in").click();
    delete ctx.fill;
    delete ctx.fillText;
    delete ctx.strokeRect;
    return { pixels, labels, outlines, height: ctx.canvas.height, hash: MidwayIdentity.definition.sha256,
      chart: MidwayUnitConfiguration.map.chart };
  });
  assert.equal(result.hash, hash);
  assert.deepEqual(result.chart, hash === current ? candidate.map.chart : undefined);
  assert.equal(result.labels.filter(text => text === "Midway").length, 1);
  assert.ok(result.labels.some(text => text.endsWith(" N")));
  assert.ok(result.labels.some(text => / [WO]$/.test(text)));
  assert.deepEqual(result.outlines, ["#d6e8df", "#c2dfe8", "#d6ddb0", "#d6ddb0"]);
  const png = Buffer.from(result.pixels.split(",")[1], "base64");
  return { digest: createHash("sha256").update(png).digest("hex"), height: result.height };
}

test("play and replay keep their map across activation, missing archives and rollback", async t => {
  assert.ok(candidate.map.chart);
  assert.equal(definitionFor(loadScenario(library, midway)).sha256, original);
  assert.notEqual(current, original);
  const p = await fixture(t);
  if (previous) await p.start({ coreServer: previous });
  const host = await p.login("host");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const errors = [];
  context.on("weberror", event => errors.push(event.error().message));
  await context.route("**/*", route => new URL(route.request().url()).origin === p.origin ?
    route.continue() : route.abort());
  const [name, value] = host.split("=");
  await context.addCookies([{ name, value, url: p.origin + "/pilot/" }]);
  const create = async () => (await p.request("/pilot/api/partidas", host, demo, 201)).data.id;
  const state = async id => (await p.request(api(id) + "/estado", host)).data;
  const order = async (id, cmd) => {
    const { epoch, revision } = await state(id);
    return (await p.request(api(id) + "/orden", host, { cmd, epoch, revision, id: randomUUID() })).data;
  };
  const open = async id => {
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    await page.goto(p.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#game-area").waitFor();
    return page;
  };
  const file = id => path.join(p.saves, id + ".bin");
  const old = await create();
  await order(old, { kind: "ready" });
  await order(old, { kind: "pause", paused: false });
  const before = await open(old);
  const reference = await background(before, original);
  await before.close();
  await p.stop();
  const bytes = fs.readFileSync(file(old));
  await restart(p, active);
  await p.request(api(old) + "/estado", host, undefined, 409);
  assert.deepEqual(fs.readFileSync(file(old)), bytes);
  await restart(p, active, library);
  const fresh = await create();
  const live = new Map();
  for (const id of [old, fresh]) {
    const snapshot = id === old ? await state(id) : await order(id, { kind: "ready" });
    assert.equal(snapshot.game.phase, "play");
    assert.equal(snapshot.definition.sha256, id === old ? original : current);
    assert.equal(snapshot.game.bases.akagi, undefined);
    await p.request(api(id) + "/repeticion", host, undefined, 403);
    const page = await open(id);
    live.set(id, await background(page, snapshot.definition.sha256));
    await page.close();
  }
  // The releases can have identical pixels. Their T03 identities and the
  // presence of the descriptor in the room configuration distinguish them.
  assert.deepEqual(live.get(old), reference);
  await p.stop();
  for (const id of live.keys()) {
    // As in the T04B fixture, let Core execute the last tick of each local copy.
    const room = v8.deserialize(fs.readFileSync(file(id)));
    room.state.time = candidate.objectives.demoMinutes - 0.25;
    fs.writeFileSync(file(id), v8.serialize(room));
  }
  await restart(p, library, active);
  assert.equal((await state(await create())).definition.sha256, original);
  async function checkReplay(id, expected) {
    const page = await open(id);
    const response = page.waitForResponse(r => new URL(r.url()).pathname === api(id) + "/repeticion");
    await page.locator("#replay-toggle").click();
    const replay = await (await response).json();
    assert.equal(replay.definition.sha256, id === fresh ? current : original);
    assert.equal(replay.frames.at(-1).time, candidate.objectives.demoMinutes);
    await page.locator("#replay-position").waitFor();
    // The replay toolbar takes space from the canvas. Compare equal viewports.
    const height = await page.locator("#map").evaluate(canvas => canvas.clientHeight);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: size.height + expected.height - height });
    assert.deepEqual(await background(page, replay.definition.sha256), expected);
    await page.close();
  }
  for (const [id, expected] of live) {
    await order(id, { kind: "pause", paused: true });
    for (let n = 0; n < 80 && (await state(id)).game.phase !== "end"; n++) await delay(50);
    await checkReplay(id, expected);
  }
  if (previous) {
    await p.start({ coreServer: previous });
    await checkReplay(old, reference);
    t.diagnostic("Matched B01 on the same e908087 room in play and replay: " + reference.digest);
  }
  assert.deepEqual(errors, []);
});
