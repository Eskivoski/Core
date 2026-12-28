"use strict";

// Run after the protocol fixtures. Only the isolated Node harness has the
// engine and the replay. The browser receives one seat and public profiles.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { runInNewContext } = require("node:vm");
const { library } = require("./scenario-fixture.cjs");
const { localHost } = require("./midway-v07-host.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");

const ops = serverOperations();
const preview = createMapPreview(library);
const e01 = createCatalog({ library }).main.current;
const pby = "midway-pby-3";
const output = process.env.M07_BOARD_OUTPUT;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " != " + b);
const select = id => '[data-unit="' + id + '"]';
const guide = type => '[data-guide-type="' + type + '"]';
const index = rows => Object.fromEntries(rows.map(row => [row.id, row]));

function roomFor(context, side) {
  const state = context.engine.create({ human: side });
  state.randomState = 1642;
  return { id: "a".repeat(24), state, history: [], seats: { [side]: { revision: 1 } }, ready: {},
    activeAt: 1, secret: "local", mode: "pvp", hostSide: side };
}

function seat(context, room, replay = false) {
  const side = room.hostSide;
  const model = JSON.parse(fs.readFileSync(path.join(process.env.M07_BOARD_FIXTURES, "pvp-" + side + "-setup.json")));
  const { version, rulesVersion } = context.scenario.manifest;
  Object.assign(model.scenario, { version, rulesVersion });
  if (context === preview) model.definition = context.definition;
  const { bases, flights, time, phase } = ops.visible(() => context, projectCounters,
    projectClassifications, createHmac)(room, side);
  Object.assign(model, { bases, flights, phase, replay, roomId: room.id, map: context.engine.MAP,
    zone: context.engine.ZONES[side] });
  model.clock.time = time;
  if (replay) {
    ops.capture(() => context)(room);
    const frame = replayPayload(ops, { context: () => context }, room).frames.at(-1);
    model.flights = index(frame.flights.filter(g => g.side === side));
    model.bases = index(frame.ships.filter(b => b.side === side));
    if (side === "jp") model.bases.midway = bases.midway;
    model.clock.time = frame.time;
  }
  return model;
}

// Record the transforms of the paths actually filled on the canvas. No test
// hook in the board, no inference from the CSS size or a cached heading.
function observe() {
  const ctx = document.getElementById("map").getContext("2d");
  const paths = new WeakMap();
  window.Path2D = class extends Path2D {
    constructor(d) { super(d); paths.set(this, d); }
  };
  const { fill, fillRect, roundRect } = ctx;
  ctx.fillRect = function(x, y, w, h) {
    if (w > 100 && h > 100) window.drawn = { paths: [], cards: [] };
    fillRect.apply(this, arguments);
  };
  ctx.roundRect = function(x, y, w, h) {
    drawn.cards.push([w, h]);
    roundRect.apply(this, arguments);
  };
  ctx.fill = function(path) {
    if (paths.has(path)) {
      const m = this.getTransform();
      drawn.paths.push({ d: paths.get(path), angle: Math.atan2(m.b, m.a),
        scale: Math.hypot(m.a, m.b), x: m.e, y: m.f });
    }
    fill.apply(this, arguments);
  };
}

async function mount(browser, origin, context, model) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(4500);
  const config = runInNewContext(context.clientScript + "\nMidwayUnitConfiguration");
  await page.goto(origin + "/index.html");
  await page.evaluate(observe);
  await page.evaluate(async ({ config, model }) => {
    window.view = await (await import("./board.js")).createBoard("./midway-v07-assets/", { definition: config });
    window.paint = next => {
      window.seat = next;
      window.before = JSON.stringify(next);
      view.boardSnapshot(next);
    };
    paint(model);
  }, { config, model });
  return page;
}

async function unchanged(page) {
  assert.ok(await page.evaluate(() => before === JSON.stringify(seat)));
}

async function reference(browser, origin) {
  const ref = await browser.newPage();
  // Observe the pinned page in memory. Keep the original drawing, selection,
  // replay snapshot and profile lookup functions intact.
  await ref.route("**/reference", async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace("const shipCardSize = 36;", `
      window.cards = {
        roster(side, play) {
          $("side").value = side;
          init();
          if (play) M.start(game);
          paused = true;
          for (const id of fleetOrder) expanded.add(id);
          renderPanels();
          return Object.fromEntries([...$("fleet").querySelectorAll("button[data-key]")].flatMap(row => {
            const svg = row.querySelector("svg");
            if (!svg) return [];
            const key = row.dataset.key;
            const type = game.flights[key]?.type;
            return [[key, { path: svg.querySelector("path").getAttribute("d"),
              scout: Boolean(svg.querySelector("circle")), scale: type && airIconScale(type),
              code: row.querySelector(".roster-card-code").textContent,
              footer: row.querySelector(".roster-card-caption").textContent }]];
          }));
        },
        headings(group) {
          game.flights[group.id] = group;
          selection.clear();
          const angles = () => {
            renderMap();
            return sprites.filter(s => s.id === group.id).map(s => s.heading);
          };
          const general = angles();
          selection.add(group.id);
          const selected = angles();
          finalFrame = snapshotFrame();
          const cached = finalFrame.flights.find(g => g.id === group.id).heading;
          return { general, selected, cached, replay: angles() };
        }
      };
      const shipCardSize = 36;`);
    await route.fulfill({ response, body });
  });
  await ref.goto(origin + "/reference");
  await ref.selectOption("#language", "en");
  return ref;
}

async function compareRoster(page, ref, side, play, model) {
  const expected = await ref.evaluate(args => cards.roster(...args), [side, play]);
  const actual = await page.locator("#fleet [data-unit]").evaluateAll(rows => Object.fromEntries(rows.map(row => {
    const svg = row.querySelector("svg");
    return [row.dataset.unit, { path: svg?.querySelector("path").getAttribute("d"),
      scout: Boolean(svg?.querySelector("circle")), code: row.querySelector(".roster-card span").textContent,
      footer: row.querySelector(".roster-card span:last-child").textContent }];
  })));
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort());
  for (const [id, { scale, ...card }] of Object.entries(expected)) {
    assert.equal(actual[id].path, card.path, id);
    assert.equal(actual[id].scout, card.scout, id);
    assert.equal(actual[id].code, card.code, id);
    assert.equal(actual[id].footer, card.footer, id);
  }
  const ships = Object.values(model.bases).filter(b => !b.island);
  // Resolve the Japanese stacks before comparing every individual canvas path.
  if (side === "jp") {
    await page.click(select("akagi"));
    await page.click("#center-map-unit");
    await page.click("#zoom-in");
    await page.click("#zoom-in");
    await page.click("#close-selection");
    assert.equal(await page.locator('[data-stack-kind="naval"]').count(), 0);
  }
  const drawn = await page.evaluate(() => window.drawn);
  assert.deepEqual(drawn.cards, ships.map(() => [36, 36]));
  for (const b of ships) {
    const mark = drawn.paths.find(p => p.d === expected[b.id].path);
    near(mark.angle, 0);
    near(mark.scale, .88);
  }
  await page.click("#zoom-reset");
  return expected;
}

async function guideTest(page, context) {
  const portraits = new Set();
  await page.click("#toggle-aircraft-guide");
  assert.equal(await page.locator("[data-guide-type]").count(), 16);
  for (const [type, spec] of Object.entries(context.engine.TYPES)) {
    await page.click(guide(type));
    const data = await page.locator("#aircraft-card-data dd").allTextContents();
    const values = spec.cruise == null ? [spec.speed + " knots", spec.fuel + " min"] :
      [spec.cruise + " knots", spec.speed + " knots", spec.fuel + " nmi"];
    values.push(spec.service + " min");
    if (context === preview && spec.fighter) values.push(context.engine.fighterAmmo + " min in combat");
    assert.deepEqual(data, values, type);
    assert.equal(await page.textContent("#aircraft-card-title"),
      spec.label + (type.endsWith("Scout") ? " (Reconnaissance)" : ""));
    assert.ok(await page.textContent("#aircraft-card-role"));
    const image = page.locator("#aircraft-portrait img");
    portraits.add(await image.evaluate(async el => { await el.decode(); return el.src; }));
  }
  assert.equal(portraits.size, 14);
  await page.click("#close-aircraft-card");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.guideType), "fortress");
  await page.click("#toggle-aircraft-guide");
  await unchanged(page);
}

async function narrow(page, model) {
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 568 });
    await page.click("#toggle-aircraft-guide");
    await page.click(guide("sbd"));
    await page.click(guide("sbdScout"));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    const card = page.locator("#aircraft-card");
    assert.ok(await card.evaluate(el => el.scrollWidth === el.clientWidth));
    await page.screenshot({ path: path.join(output, "cards-" + model.side + "-" + width + ".png") });
    await page.click("#close-aircraft-card");
    await page.click("#toggle-aircraft-guide");
    for (const base of Object.values(model.bases).filter(b => b.side === model.side && !b.island)) {
      await page.click(select(base.id));
      assert.ok((await page.textContent("#selection-detail")).includes(base.name));
      const row = '[data-unit-id="' + base.id + '"]';
      assert.equal(await page.getAttribute(row + " path", "d"), await page.getAttribute(select(base.id) + " path", "d"));
      assert.equal(await page.textContent(row), base.name);
      assert.deepEqual(await page.evaluate(() => drawn.cards), [[36, 36]]);
    }
    await unchanged(page);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test("all historical faces, counters and aircraft profiles on the two private seats", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  fs.mkdirSync(output, { recursive: true });
  const ref = await reference(browser, origin);
  for (const side of ["us", "jp"]) await t.test(side + " setup and play", async () => {
    const room = roomFor(preview, side);
    const setup = seat(preview, room);
    const page = await mount(browser, origin, preview, setup);
    await compareRoster(page, ref, side, false, setup);
    if (side === "jp") assert.match(await page.textContent(select("tone-e13a-2")), /05:00/);
    await narrow(page, setup);
    if (side === "us") await guideTest(page, preview);
    const rows = page.locator(".base-row");
    const order = () => rows.evaluateAll(items => items.map(row => row.dataset.base));
    const before = await order();
    await rows.first().dragTo(rows.nth(1), { targetPosition: { x: 10, y: 55 } });
    assert.equal((await order())[1], before[0]);
    await page.locator(select(before[0])).press("Alt+ArrowUp");
    assert.deepEqual(await order(), before);
    await unchanged(page);
    await page.click("#close-selection");
    preview.engine.start(room.state);
    const live = seat(preview, room);
    await page.evaluate(data => paint(data), live);
    const expected = await compareRoster(page, ref, side, true, live);
    // Space one example per profile apart for an unobstructed scale and heading check.
    const samples = [...new Map(Object.values(live.flights).map(g => [g.type, g])).values()];
    live.flights = index(samples);
    for (const [i, g] of samples.entries()) {
      g.state = "air";
      g.elements = [{ status: "air", count: g.count, pos: { x: 80 + (i % 5) * 40, y: 120 + 40 * Math.floor(i / 5) },
        heading: i * .2 - 1, route: [] }];
    }
    await page.evaluate(data => paint(data), live);
    const paths = await page.evaluate(() => drawn.paths);
    for (const g of samples) {
      const match = paths.find(p => p.d === expected[g.id].path && Math.abs(p.angle - g.elements[0].heading) < 1e-6);
      assert.ok(match, g.type);
      near(match.scale, expected[g.id].scale * .83 * .75);
    }
    await unchanged(page);
    await page.close();
  });
  const e01Page = await mount(browser, origin, e01, seat(e01, roomFor(e01, "us")));
  await guideTest(e01Page, e01);
});

test("Catalina after a turn: live and captured headings, pair selection and route integrity", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const room = roomFor(preview, "us");
  const { engine } = preview;
  const { state } = room;
  engine.start(state);
  const g = state.flights[pby];
  g.state = "air";
  g.count = 5;
  g.elements = [{ id: pby + "-1", group: pby, count: 5, status: "air", fuel: engine.TYPES.pby.fuel,
    pos: { x: 100, y: 100 }, heading: 0, kind: "route", route: [], level: 0, levelTarget: 0 }];
  const order = { kind: "search", route: [{ x: 100, y: 50 }] };
  assert.deepEqual(engine.order(state, "us", [pby], order), [pby]);
  assert.deepEqual(g.elements.map(e => e.count), [2, 2, 1]);
  // One pair has yet to complete the turn. The other two point 10 degrees
  // either side of compass north. Keep the executable tracks exactly as issued.
  const routes = structuredClone(g.elements.map(e => e.route));
  const ref = await reference(browser, origin);
  await ref.evaluate(() => cards.roster("us", true));
  const page = await mount(browser, origin, preview, seat(preview, room));
  const id = select(pby);
  const read = () => page.evaluate(id => {
    const d = document.querySelector(id + " path").getAttribute("d");
    return drawn.paths.filter(p => p.d === d);
  }, id);
  const ten = Math.PI / 18;
  for (const [bearings, expected] of [
    [[180, 350, 10], -Math.PI / 2 - Math.atan2(Math.sin(ten), 3 * Math.cos(ten) - 2)],
    [[350, 10, 10], -Math.PI / 2 + Math.atan2(Math.sin(ten), 5 * Math.cos(ten))],
    [[260, 280, 280], -Math.PI + Math.atan2(Math.sin(ten), 5 * Math.cos(ten))]
  ]) {
    const angles = bearings.map(value => Math.atan2(-Math.cos(value * Math.PI / 180), Math.sin(value * Math.PI / 180)));
    g.elements.forEach((e, i) => { e.heading = angles[i]; });
    if (bearings[0] === 180) {
      const baseline = await ref.evaluate(group => cards.headings(group), g);
      assert.deepEqual(baseline.general, [angles[0]]);
      assert.deepEqual(baseline.selected, angles);
      assert.deepEqual(baseline.replay, angles);
      assert.equal(baseline.cached, angles[0]);
    }
    for (const replay of [false, true]) {
      const model = seat(preview, room, replay);
      // Isolate this patrol from the two unrelated airborne opening groups.
      model.flights = { [pby]: model.flights[pby] };
      if (replay) assert.equal(model.flights[pby].heading, angles[0]);
      await page.evaluate(data => paint(data), model);
      const marks = await read();
      assert.equal(marks.length, 1);
      near(marks[0].angle, expected);
      if (await page.isHidden(id)) await page.click(select("midway") + " + .base-toggle");
      const identity = await page.textContent(id);
      await page.click(id);
      const pairs = await read();
      assert.equal(pairs.length, 3);
      assert.equal(await page.locator('[data-stack-kind="air"]').count(), 0);
      pairs.forEach((mark, i) => near(mark.angle, angles[i]));
      for (const axis of ["x", "y"]) near(marks[0][axis], pairs.reduce((n, p) => n + p[axis], 0) / 3);
      await page.click("#zoom-in");
      assert.equal(await page.textContent(id), identity);
      assert.equal(await page.getAttribute(id, "aria-pressed"), "true");
      await page.click("#close-selection");
      near((await read())[0].angle, expected);
      await page.click("#zoom-reset");
      await unchanged(page);
      assert.deepEqual(g.elements.map(e => e.route), routes);
    }
    t.diagnostic("Pair bearings " + bearings.join(", ") + " -> " +
      ((expected * 180 / Math.PI + 450) % 360).toFixed(3) + " degrees, live and replay");
  }
});

test("a diverted section, deck closure, service countdown and damaged runways follow the seat clock", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const room = roomFor(preview, "us");
  const { state } = room;
  preview.engine.start(state);
  const scout = state.flights["yorktown-sbdscout-1"];
  scout.state = "air";
  scout.elements = ["yorktown", "enterprise"].map(landing => ({
    status: "landed", count: 2, landing, serviceRemaining: 25, landedAt: state.time
  }));
  preview.engine.tick(state);
  const diverted = Object.values(state.flights).find(g => g.name.diverted);
  assert.equal(diverted.base, "enterprise");
  state.bases.midway.runways = [0, 100, 100];
  const base = state.bases.enterprise;
  base.disabledUntil = state.time + 3;
  const page = await mount(browser, origin, preview, seat(preview, room));
  const id = select(diverted.id);
  await page.click(select(base.id) + " + .base-toggle");
  assert.match(await page.textContent(id), /VS-5.*scouting detachment.*Diverted.*suspended/);
  assert.equal(await page.textContent(id + " .roster-card span:last-child"), "Enterprise");
  assert.match(await page.textContent(select(base.id)), /Out of action · 3 min.*Aircraft aboard/);
  assert.match(await page.textContent(select("midway")), /Runways open 2\/3/);
  base.disabledUntil = 0;
  diverted.until = state.time + 4.25;
  for (const replay of [false, true]) {
    const model = seat(preview, room, replay);
    await page.evaluate(data => paint(data), model);
    assert.match(await page.textContent(id), /Rearming · 4 min 15 s/);
    await unchanged(page);
  }
  state.time += .25;
  await page.evaluate(data => paint(data), seat(preview, room));
  assert.match(await page.textContent(id), /Rearming · 4 min 00 s/);
});
