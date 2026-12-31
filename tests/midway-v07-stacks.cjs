"use strict";

// Run after midway-board-protocol.test.cjs with a new M07_BOARD_FIXTURES directory.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const { chromium } = require("playwright");
const { localHost } = require("./midway-v07-host.cjs");
const { library } = require("./scenario-fixture.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { unitStacks } = require("../interface/web/v07/stacks.js");
const { projectTracks, hitAt } = require("../interface/web/v07/chart.js");

const output = process.env.M07_BOARD_OUTPUT;
const load = side => JSON.parse(fs.readFileSync(path.join(process.env.M07_BOARD_FIXTURES,
  "pvp-" + side + "-setup.json")));
const p = (x, y) => ({ x, y });
const near = (a, b) => assert.ok(Math.abs(a - b) < .02, a + " != " + b);
const point = (actual, expected) => { near(actual.x, expected.x); near(actual.y, expected.y); };
const badge = ".unit-stack-count", list = ".unit-stack-list";
const row = id => '[data-unit-id="' + id + '"]';
const selected = id => '[data-unit="' + id + '"][aria-pressed=true]';

test("chains use visible elements, count distinct units and split by side and domain", () => {
  const size = { width: 240, height: 160 };
  const sprite = (id, x, ship = false, side = "us", elementId = id) =>
    ({ unit: { id }, elementId, p: p(x, 0), ship, side, stackRadius: ship ? 18 : 8 });
  const marks = [sprite("A", 166, true), sprite("C", 240, true), sprite("B", 203, true),
    sprite("D", 241, true), sprite("X", 166), sprite("Y", 220), sprite("Z", 184, false, "us", 1),
    sprite("Z", 202, false, "us", 2), sprite("I", 202, false, "jp"), sprite("J", 203, false, "jp")];
  const before = structuredClone(marks);
  const stacks = unitStacks(marks, size);
  assert.deepEqual(stacks.map(s => s.units.map(u => u.id)), [["A","B","C"], ["X","Z","Y"], ["I","J"]]);
  assert.deepEqual(stacks.map(s => s.anchor), [p(203, 0), p(220, 0), p(203, 0)]);
  assert.deepEqual(stacks.map(s => s.members.length), [3, 4, 2]);
  assert.deepEqual(unitStacks(marks.slice(6, 8), size), []);
  const pairs = [sprite("scout", 20, false, "us", 1), sprite("scout", 80, false, "us", 2),
    sprite("second", 22, false, "us", 1), sprite("second", 82, false, "us", 2)];
  assert.equal(new Set(unitStacks(pairs, size).map(s => s.key)).size, 2);
  const reverse = unitStacks(marks.slice().reverse(), size);
  assert.deepEqual(reverse.map(s => s.key).sort(), stacks.map(s => s.key).sort());
  for (const { center: { x, y } } of stacks) {
    assert.ok(x >= 13 && x <= size.width - 13 && y >= 12 && y <= size.height - 12);
  }
  assert.deepEqual(marks, before);
  const face = { ship: true, p: p(203, 0) };
  assert.equal(hitAt([face], p(221, 18)), face);
  assert.equal(hitAt([face], p(221.1, 0)), undefined);
});

test("visible opponents provide display offsets without averaging or moving fixes", () => {
  const sighting = (id, x) => ({ id, kind: "air", live: true, pos: p(x, 40), heading: 0 });
  const target = { ...sighting("opaque", 70), airGroup: "observed", seen: 1 };
  const escort = sighting("second", 78);
  const later = { ...sighting("other", 110), airGroup: target.airGroup, seen: 2 };
  const fighter = { status: "air", engagement: true, kind: "intercept", target: target.id,
    opponents: [target.id, escort.id], pos: p(64, 46), route: [p(45, 99)] };
  const model = { flights: { own: { elements: [fighter] } }, contacts: [later, target, escort] };
  const original = structuredClone(model);
  const { contacts, positions } = projectTracks(model, new Set([later.id]));
  assert.deepEqual(contacts, [target, escort]);
  point(positions.get(fighter), p(70, 40.5));
  point(positions.get(target), p(70, 40));
  point(positions.get(escort), p(70, 39.5));
  assert.deepEqual(model, original);
  target.live = false;
  const stale = projectTracks(model, new Set([target.id]));
  assert.equal(stale.positions.size, 0);
  assert.deepEqual(stale.contacts, [later, escort]);
  assert.deepEqual(projectTracks({ ...model, contacts: [] }, new Set()).contacts, []);
});

test("the first Japanese interception uses each seat's observed fix and the same display offset", t => {
  for (const context of [createCatalog({ library }).main.current, createMapPreview(library)]) {
    const { engine } = context;
    const state = engine.create({ human: "us", computerSide: "jp" });
    state.randomState = 1642;
    engine.start(state);
    for (let i = 0; i < 1680 && !state.engagements.length && state.phase === "play"; i++) engine.tick(state);
    const preview = context.scenario.manifest.rulesVersion === 5;
    assert.deepEqual([state.time, state.engagements.length], preview ? [64.75, 2] : [44.25, 1]);
    const visible = serverOperations().visible(() => context, projectCounters, projectClassifications, createHmac);
    const seats = ["us", "jp"].map(side => {
      const { flights, intel } = visible({ state, secret: "local", mode: "ai" }, side);
      const contacts = engine.visibleContacts(Object.values(intel[side]), state.time);
      const before = JSON.stringify([flights, contacts]);
      const tracks = projectTracks({ flights, contacts }, new Set());
      assert.equal(JSON.stringify([flights, contacts]), before);
      return { flights, ...tracks };
    });
    for (const { a, d, velocity } of state.engagements) {
      const own = (seat, e) => seat.flights[e.group].elements.find(element => element.id === e.id);
      const [us, jp] = seats;
      const defender = own(us, d), attacker = own(jp, a);
      const observed = (seat, e) => seat.contacts.find(c => c.id === e.opponents[0]);
      const fix = observed(jp, attacker);
      assert.equal(fix.seen, state.time);
      assert.deepEqual(fix.pos, state.intel.jp[d.id].pos);
      assert.deepEqual(jp.positions.get(fix), fix.pos);
      assert.deepEqual(us.positions.get(defender), d.pos);
      // Detection precedes movement. In this 6/5 encounter the Catalina
      // drifts on its turn after interception. Japan keeps the observed fix.
      const delta = preview ? p(velocity.x / 4, velocity.y / 4) : p(0, 0);
      near(Math.hypot(delta.x, delta.y), preview ? engine.TYPES.pby.cruise / 240 : 0);
      point(d.pos, p(fix.pos.x + delta.x, fix.pos.y + delta.y));
      const mark = jp.positions.get(attacker);
      const seen = us.positions.get(observed(us, defender));
      near(Math.hypot(mark.x - fix.pos.x, mark.y - fix.pos.y), 1);
      near(Math.hypot(seen.x - d.pos.x, seen.y - d.pos.y), 1);
      point(seen, p(mark.x + delta.x, mark.y + delta.y));
    }
    t.diagnostic("Scenario " + context.scenario.manifest.version + " at " + state.time +
      " min, active fights " + state.engagements.length);
  }
});

// Trace the actual canvas in chart CSS pixels, not private renderer state.
function record() {
  const canvas = document.getElementById("map"), ctx = canvas.getContext("2d");
  const { strokeRect, roundRect, arc, fillText, fillRect, stroke } = ctx;
  ctx.strokeRect = function(x, y, w, h) {
    window.drawn = { frame: { x, y, w, h }, cards: [], rings: [], text: [], borders: [] };
    strokeRect.apply(this, arguments);
  };
  ctx.roundRect = function(x, y, w, h) {
    const m = this.getTransform();
    drawn.cards.push({ x: m.e / m.a, y: m.f / m.d, w, h });
    roundRect.apply(this, arguments);
  };
  ctx.arc = function(x, y, r) {
    drawn.rings.push({ x, y, r, color: this.strokeStyle, dash: this.getLineDash() });
    arc.apply(this, arguments);
  };
  ctx.stroke = function() {
    window.drawn?.borders.push({ color: this.strokeStyle, dash: this.getLineDash(), width: this.lineWidth });
    stroke.apply(this, arguments);
  };
  ctx.fillRect = function(x, y, w, h) {
    if (this.fillStyle === "#162329" && h === 20) drawn.preview = { x, y, w, h };
    fillRect.apply(this, arguments);
  };
  ctx.fillText = function(text, x, y) {
    drawn.text.push(text);
    if (drawn.preview && this.fillStyle === "#ecf2ed") {
      Object.assign(drawn.preview, { text, textX: x, textY: y, width: this.measureText(text).width });
    }
    fillText.apply(this, arguments);
  };
}

async function mount(t, browser, origin, model, mobile = false) {
  const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    hasTouch: mobile, deviceScaleFactor: mobile ? 2 : 1 });
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => {
    if (r.method() !== "GET" || !r.url().startsWith(origin + "/")) errors.push(r.url());
  });
  t.after(async () => {
    const audit = await page.evaluate(() => [window.writes, window.changed || before !== JSON.stringify(seat)]);
    await page.close();
    assert.deepEqual(errors, []);
    assert.deepEqual(audit, [[], false]);
  });
  await page.goto(origin + "/index.html");
  await page.evaluate(record);
  await page.evaluate(async model => {
    window.writes = [];
    window.changed = false;
    const chartPort = { command: (_, cmd) => writes.push(cmd) };
    const board = await (await import("./board.js")).createBoard("./midway-v07-assets/", { chartPort });
    window.show = data => {
      if (window.seat && before !== JSON.stringify(seat)) window.changed = true;
      window.seat = data;
      window.before = JSON.stringify(data);
      board.boardSnapshot(data);
    };
    show(model);
  }, model);
  await page.selectOption("#language", "en");
  return page;
}

const trace = page => page.evaluate(() => drawn);
const project = async (page, pos) => page.evaluate(pos => {
  const { x, y, w, h } = drawn.frame;
  return { x: x + pos.x * w / seat.map.width, y: y + pos.y * h / seat.map.height };
}, pos);
const focus = (page, selector) => page.evaluate(s => document.activeElement.matches(s), selector);
const capture = (page, name) => page.locator(".map-viewport").screenshot({ path: path.join(output, name + ".png") });
async function click(page, pos) {
  const box = await page.locator("#map").boundingBox();
  await page.mouse.click(box.x + pos.x, box.y + pos.y);
}
async function checkList(page) {
  assert.ok(await page.locator(list + ":visible").evaluate(el => {
    const box = el.getBoundingClientRect(), map = document.getElementById("map").getBoundingClientRect();
    return box.left >= map.left && box.top >= map.top && box.right <= map.right && box.bottom <= map.bottom &&
      el.scrollWidth === el.clientWidth;
  }));
}

async function checkPreview(page, name) {
  const { preview, bounds, obstacles } = await page.evaluate(() => {
    const map = document.getElementById("map");
    const bounds = map.getBoundingClientRect();
    const obstacles = [...document.querySelectorAll(".unit-stack-count, .unit-stack-list:not([hidden])")].map(el => {
      const box = el.getBoundingClientRect();
      return { x: box.x - bounds.x, y: box.y - bounds.y, w: box.width, h: box.height };
    });
    return { preview: drawn.preview, bounds: { w: bounds.width, h: bounds.height }, obstacles };
  });
  assert.equal(preview.text, name);
  const { x, y, w, h, textX, textY, width } = preview;
  assert.ok(x >= 0 && y >= 0 && x + w <= bounds.w && y + h <= bounds.h);
  assert.ok(textX >= x && textX + width <= x + w && textY === y + h / 2);
  assert.ok(obstacles.length >= 2);
  for (const box of obstacles) {
    assert.ok(x + w <= box.x || box.x + box.w <= x || y + h <= box.y || box.y + box.h <= y,
      JSON.stringify({ preview, box }));
  }
}

test("isolated v.07 stack gestures on detached private seats", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  fs.mkdirSync(output, { recursive: true });

  await t.test("the pinned v.07 page agrees on component members, anchors and unobstructed badges", async t => {
    const ref = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    t.after(() => ref.close());
    await ref.route("**/reference", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("let sprites = [], hoverPoint = null;", `
        let sprites = [], hoverPoint = null;
        window.compareStacks = marks => {
          sprites = marks.map(s => ({ ...s, id: s.unit.id }));
          const centers = [];
          const groups = unitStacks(() => true).map(({ anchor, units, members }) => {
            const center = anchor.ship ? navalBadgePosition(anchor, [anchor.p], centers).center :
              airBadgeCenter(anchor, centers);
            if (anchor.ship) centers.push(anchor.p);
            centers.push(center);
            return { ids: units.map(u => u.id), count: members.length, anchor: anchor.p, center };
          });
          return { groups, width: canvas.width, height: canvas.height };
        };`);
      await route.fulfill({ response, body });
    });
    await ref.goto(origin + "/reference");
    const marks = [100, 136, 172, 300, 316, 332].map((x, i) => ({
      p: p(x, 120), unit: { id: String(Math.min(i, 4)) }, elementId: i,
      ship: i < 3, side: "us", stackRadius: i < 3 ? 18 : 8
    }));
    const result = await ref.evaluate(data => compareStacks(data), marks);
    assert.equal(result.groups.length, 2);
    assert.deepEqual(unitStacks(marks, result).map(s => ({
      ids: s.units.map(u => u.id), count: s.members.length, anchor: s.anchor, center: s.center
    })), result.groups);
  });

  for (const side of ["us", "jp"]) await t.test(side + " at 390 px, face, badge, hover, keyboard and touch", async t => {
    const model = load(side);
    const page = await mount(t, browser, origin, model, true);
    const ships = Object.values(model.bases).filter(b => !b.island);
    const ids = ships.map(s => s.id);
    assert.equal(await page.textContent(badge), side === "us" ? "3" : "6");
    assert.deepEqual((await page.locator(list + " button").allTextContents()).sort(), ships.map(s => s.name).sort());
    const { cards } = await trace(page);
    assert.equal(cards.length, 1);
    const mean = axis => ships.reduce((sum, b) => sum + b.pos[axis], 0) / ships.length;
    point(cards[0], await project(page, p(mean("x"), mean("y"))));
    await page.focus("#map");
    await page.keyboard.press("Tab");
    assert.ok(await focus(page, badge));
    await page.keyboard.press("Enter");
    await checkList(page);
    assert.ok(await focus(page, row(ids[0])));
    await page.keyboard.press("Tab");
    const id = await page.evaluate(() => document.activeElement.dataset.unitId);
    assert.notEqual(id, ids[0]);
    const preview = await project(page, model.bases[id].pos);
    assert.ok((await trace(page)).rings.some(r => r.r === 18 && Math.hypot(r.x - preview.x, r.y - preview.y) < .01));
    assert.ok((await trace(page)).text.includes(model.bases[id].name));
    await page.evaluate(() => {
      const next = structuredClone(seat);
      next.bases = Object.fromEntries(Object.entries(next.bases).reverse());
      show(next);
    });
    assert.ok(await focus(page, row(id)));
    await capture(page, "stack-" + side + "-390");
    await checkPreview(page, model.bases[id].name);
    for (const ship of ships) {
      await page.focus(row(ship.id));
      await checkPreview(page, ship.name);
    }
    await page.focus(row(id));
    await page.keyboard.press("Escape");
    assert.ok(await focus(page, badge));
    assert.ok(await page.isHidden(list));
    assert.equal(await page.textContent("#selection-detail"), "");
    await click(page, cards[0]);
    await checkList(page);
    await page.click(row(id));
    assert.ok(await focus(page, badge));
    assert.ok(await page.isHidden(list));
    assert.ok(await page.isVisible(selected(id)));
    assert.ok((await trace(page)).borders.some(s => s.color === "#111820" && s.width === 2));
    await page.click("#close-selection");
    await page.hover(badge);
    await page.hover(row(ids[0]));
    assert.ok((await trace(page)).text.includes(ships[0].name));
    await checkPreview(page, ships[0].name);
    await page.mouse.move(1, 1);
    assert.ok(await page.isHidden(list));
    for (const ship of ships) {
      await page.tap(badge);
      await page.tap(row(ship.id));
      assert.equal(await page.textContent("#selection-detail"), ship.name);
      await page.click("#center-map-unit");
      const size = await page.locator("#map").evaluate(el => [el.clientWidth, el.clientHeight]);
      point(await project(page, ship.pos), p(size[0] / 2, size[1] / 2));
      await page.click("#zoom-reset");
    }
    await page.click(badge);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Shift+Tab");
    assert.ok(await focus(page, "#map"));
    assert.ok(await page.isHidden(list));
    await page.click(badge);
    await page.keyboard.press("Tab");
    assert.ok(await focus(page, list + " button"));
    assert.ok(await page.locator(badge).evaluate(b => b.matches(":hover")));
    await page.evaluate(() => show({ ...seat, epoch: "next" }));
    assert.ok(await page.isHidden(list));
    assert.equal(await page.textContent("#selection-detail"), "");
    // Keep the mouse parked over the recreated badge through layout and polls.
    for (let frame = 0; frame < 6; frame++) {
      await page.evaluate(async poll => {
        if (poll) show(structuredClone(seat));
        await new Promise(resolve => requestAnimationFrame(() => resolve()));
      }, frame % 2);
      assert.ok(await page.isHidden(list));
      assert.equal(await page.getAttribute(badge, "aria-expanded"), "false");
      assert.ok(await focus(page, "#map"));
    }
    await page.mouse.move(1, 1);
    await page.hover(badge);
    await checkList(page);
    await page.click(badge);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Escape");
    assert.ok(await page.isHidden(list));
    assert.ok(await focus(page, badge));
    await page.click(badge);
    await page.click(row(ids[0]));
    assert.equal(await page.textContent("#selection-detail"), ships[0].name);
  });

  await t.test("board regions keep accessible names and only the chart labels a hovered unit", async t => {
    const model = load("jp");
    model.phase = "play";
    const ship = model.bases.akagi;
    ship.pos = p(model.map.width * .6, model.map.height * .6);
    const page = await mount(t, browser, origin, model);
    await page.selectOption("#language", "es");

    for (const selector of ["#map", "#pane-units", ".aircraft-guide", "#unit-actions"]) {
      const region = page.locator(selector);
      assert.ok(await region.getAttribute("aria-label"), selector);
      assert.equal(await region.evaluate(el => el.closest("[title]") !== null), false, selector);
    }

    assert.equal((await trace(page)).preview, undefined);
    await page.hover("#map", { position: await project(page, ship.pos) });
    assert.equal((await trace(page)).preview?.text, ship.name);
    await page.mouse.move(1, 1);
    assert.equal((await trace(page)).preview, undefined);
  });

  await t.test("naval chain, pan, zoom and old hit areas", async t => {
    const model = load("us");
    model.phase = "play";
    // Adjacent faces overlap. The end ships do not.
    const ships = ["enterprise", "hornet", "yorktown"];
    ships.forEach((id, i) => { model.bases[id].pos = p(100 + i * 15, 60); });
    const page = await mount(t, browser, origin, model);
    const center = await project(page, model.bases.hornet.pos);
    point((await trace(page)).cards[0], center);
    const start = await project(page, model.bases.enterprise.pos);
    await click(page, start);
    assert.ok(await page.isHidden(list));
    assert.equal(await page.textContent("#selection-detail"), "");
    await page.hover("#map", { position: center });
    await checkList(page);
    await page.mouse.move(1, 1);
    assert.ok(await page.isHidden(list));
    await click(page, p(center.x - 16, center.y + 16));
    await checkList(page);
    await page.click(row("hornet"));
    await page.click(badge);
    await page.click(row("enterprise"), { modifiers: ["Shift"] });
    assert.ok(await page.isVisible(selected("enterprise")));
    assert.ok(await page.isVisible(selected("hornet")));
    await page.click(badge);
    await page.click(row("hornet"));
    await page.click("#center-map-unit");
    await page.click("#zoom-in");
    assert.equal(await page.locator(badge).count(), 0);
    assert.equal((await trace(page)).cards.length, 3);
    await page.click("#close-selection");
    await click(page, center);
    assert.equal(await page.textContent("#selection-detail"), "");
    const box = await page.locator("#map").boundingBox();
    await page.mouse.move(box.x + 450, box.y + 390);
    await page.mouse.down();
    await page.mouse.move(box.x + 380, box.y + 390, { steps: 3 });
    await page.mouse.up();
    const moved = await project(page, model.bases.hornet.pos);
    assert.ok(moved.x < box.width / 2 - 30);
    point((await trace(page)).cards[1], moved);
    await click(page, p(moved.x + 16, moved.y + 16));
    assert.equal(await page.textContent("#selection-detail"), "Hornet");
    await page.click("#zoom-reset");
    await page.click(badge);
    await page.keyboard.press("Tab");
    await page.evaluate(() => {
      const next = structuredClone(seat);
      next.bases.hornet.pos.x = 170;
      show(next);
    });
    assert.ok(await focus(page, "#map"));
    assert.equal(await page.locator(badge).count(), 0);
  });

  await t.test("Catalina pairs, mixed domains, both sides and an edge in play and replay", async t => {
    const model = load("us");
    model.phase = "play";
    const pby = "midway-pby-3", cap = "enterprise-wildcat-1";
    const element = x => ({ status: "air", count: 2, pos: p(x, 40), heading: 0, route: [p(x, 0)] });
    const group = model.flights[pby];
    group.state = "air";
    group.elements = [element(262), element(266), element(270)];
    const other = model.flights[cap];
    other.state = "air";
    other.elements = [element(273)];
    model.bases.hornet.pos = p(267, 40);
    model.contacts = [1, 2].map(n => ({ id: "c-" + n, kind: "air", live: true,
      number: n, seen: 1, pos: p(265 + n, 40) }));
    const page = await mount(t, browser, origin, model);
    for (const replay of [false, true]) {
      if (replay) {
        model.replay = true;
        model.phase = "end";
        for (const g of [group, other]) {
          g.airborne = g.elements;
          delete g.elements;
        }
        await page.evaluate(model => show(model), model);
      }
      const stacks = page.locator('[data-stack-kind="air"]');
      assert.equal(await stacks.count(), 2);
      const own = stacks.filter({ has: page.locator(row(pby)) });
      const enemy = stacks.filter({ has: page.locator(row("c-1")) });
      assert.equal(await own.locator(badge).textContent(), "2");
      assert.equal(await enemy.locator(badge).textContent(), "2");
      assert.equal(await page.locator(row("hornet")).count(), 0);
      await own.locator(badge).click();
      await checkList(page);
      await page.click(row(pby));
      assert.ok(await page.isVisible(selected(pby)));
      assert.ok(await focus(page, '[data-faction="us"] ' + badge));
      assert.equal(await own.locator(badge).textContent(), "2");
      assert.equal(await page.locator(row(pby)).count(), 1);
      await own.locator(badge).press("Enter");
      await page.focus(row(pby));
      const rings = (await trace(page)).rings.filter(r => r.color === "#111820" && Math.abs(r.r - .83 * .82 * 14) < .01);
      assert.equal(rings.length, 3);
      await checkPreview(page, await page.textContent(row(pby)));
      await capture(page, replay ? "pairs-replay" : "pairs-play");
      await page.keyboard.press("Escape");
      await enemy.locator(badge).click();
      await checkList(page);
      await page.click(row("c-2"), { modifiers: ["Shift"] });
      assert.ok(await page.isVisible(selected("c-2")));
      assert.equal(await page.locator(selected(pby)).count(), 0);
      assert.ok(await focus(page, '[data-faction="jp"] ' + badge));
      await page.click("#close-selection");
    }
  });

  await t.test("combat fixes, stale tracks and losses use only the seat's visible contacts", async t => {
    const model = load("us");
    model.phase = "play";
    const unit = model.flights["enterprise-sbd-1"];
    unit.state = "air";
    unit.elements = [{ status: "air", kind: "attack", count: 3, pos: p(90, 50), heading: 0,
      opponents: ["c-live"], engagement: true, route: [p(50, 50)] }];
    const contact = { kind: "air", id: "c-live", live: true, airGroup: "observed", unitType: "zero",
      label: "Zero", number: 2, seen: 2, pos: p(60, 51) };
    const stale = { ...contact, id: "c-stale", number: 3, airGroup: "earlier", live: false,
      pos: p(150, 40), mapPos: p(160, 80) };
    const naval = { kind: "naval", id: "c-ship", unitType: "carrier", live: false, pos: p(60, 110), seen: 2 };
    model.contacts = [contact, { ...contact, id: "c-other", pos: p(150, 30), seen: 3 },
      stale, naval, { ...naval, id: "c-lost", sunk: true, pos: p(80, 110) },
      { ...contact, id: "c-eliminated", airGroup: "lost", eliminated: true, live: false, pos: p(100, 110) }];
    const page = await mount(t, browser, origin, model);
    const { rings, borders, cards } = await trace(page);
    assert.equal(cards.length, 4);
    assert.equal(await page.locator(".contact").count(), 5);
    assert.equal(await page.locator('[data-unit="c-other"]').count(), 0);
    const combat = rings.filter(r => r.color === "#ff716d");
    assert.equal(combat.length, 2);
    const drawn = await project(page, p(90, 51));
    point(combat[1], drawn);
    assert.ok(borders.some(s => s.color === "#619276" && s.dash.join() === "3,2"));
    const old = await project(page, stale.pos);
    point(rings.find(r => r.color === "#619276" && r.dash.join() === "3,3"), old);
    await click(page, await project(page, contact.pos));
    assert.equal(await page.textContent("#selection-detail"), "");
    await click(page, drawn);
    assert.ok(await page.isVisible(selected(contact.id)));
    await page.click("#center-map-unit");
    point(await project(page, contact.pos), await page.locator("#map").evaluate(el =>
      ({ x: el.clientWidth / 2, y: el.clientHeight / 2 })));
    await page.click("#zoom-reset");
    await click(page, old);
    assert.ok(await page.isVisible(selected(stale.id)));
    const ship = await project(page, naval.pos);
    await click(page, p(ship.x + 16, ship.y + 16));
    assert.ok(await page.isVisible(selected(naval.id)));
    await page.evaluate(() => show({ ...seat, contacts: [] }));
    assert.equal(await page.textContent("#selection-detail"), "");
    assert.equal(await page.locator(".contact").count(), 0);
    await click(page, old);
    assert.equal(await page.textContent("#selection-detail"), "");
  });
});
