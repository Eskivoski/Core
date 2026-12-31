"use strict";

// Explicit local matrix. Reuse M07-03's detached models and M07-16's local
// host. The 6/5 geometry is never registered in a catalog or written to disk.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");
const { localHost, sizes } = require("./midway-v07-host.cjs");

const output = process.env.M07_BOARD_OUTPUT;
const catalog = createCatalog({ library });
const e01 = catalog.main.current, offline = createMapPreview(library);
const ops = serverOperations();
const fixtures = (side, phase) => JSON.parse(fs.readFileSync(path.join(process.env.M07_BOARD_FIXTURES,
  "pvp-" + side + "-" + phase + ".json")));
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8").replaceAll("\r\n", "\n");
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, a + " != " + b);
const samePoint = (a, b) => { near(a.x, b.x); near(a.y, b.y); };
const settle = page => page.evaluate(() => new Promise(resolve =>
  requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

function recover(side) {
  const { rng, ...state } = e01.engine.create({ human: side });
  const room = { ...e01.format.metadata, state, history: [], id: "1".repeat(24),
    mode: "pvp", hostSide: side, seats: { [side]: {} }, activeAt: 1 };
  const copy = v8.deserialize(v8.serialize(room));
  catalog.recover(copy, copy.id);
  assert.equal(catalog.context(copy).engine, e01.engine);
  return copy.state;
}

function seat(context, state, side) {
  const model = fixtures(side, "setup");
  if (context === offline) {
    // Replace only own data and public coordinates in the 4/3 fixture shape.
    // No all-sides object, archived room ID or 4/3 fingerprint crosses over.
    const { version, rulesVersion } = context.scenario.manifest;
    Object.assign(model.scenario, { version, rulesVersion });
    model.definition = context.definition;
    model.roomId = "offline";
    for (const [id, g] of Object.entries(model.flights)) {
      assert.equal(state.flights[id].side, side);
      Object.assign(g, state.flights[id]);
    }
  }
  for (const b of Object.values(model.bases)) {
    assert.ok(b.island || b.side === side);
    b.pos = state.bases[b.id].pos;
  }
  model.map = context.engine.MAP;
  model.zone = context.engine.ZONES[side];
  return structuredClone(model);
}

// Observe the actual canvas, including text bounds, without production hooks.
function recordCanvas() {
  const ctx = document.getElementById("map").getContext("2d");
  const stroke = ctx.strokeRect, fill = ctx.fillText;
  ctx.strokeRect = function(x, y, w, h) {
    if (w > 50) window.paint = { frame: { x, y, w, h }, labels: [] };
    stroke.apply(this, arguments);
  };
  ctx.fillText = function(text, x, y) {
    if (text === "+") paint.marker = { x, y };
    if (window.paint && this.textAlign === "start") {
      const m = this.measureText(text);
      paint.labels.push({ text, x, y: y - m.actualBoundingBoxAscent,
        w: m.width, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent });
    }
    fill.apply(this, arguments);
  };
}
async function mount(page, context, model) {
  // Same public-only projection library as the protocol. Retain the preview
  // function in the test host only, outside the board module.
  const source = [context.clientScript, read("engine/modules/aeronaval/flight-operations.js"),
    read("engine/modules/aeronaval/midway-engine.js")
      .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, ""),
    read("interface/web/engine.js")].join("\n");
  await page.addInitScript({ content: "(() => {\n" + source +
    "\nif (Midway.tick || Midway.create || Midway.order) throw Error('Simulation exposed');" +
    "\nwindow.MidwayUnitConfiguration = MidwayUnitConfiguration; window.previewSeat = Midway.previewBoard; })()" });
  await page.goto("/index.html");
  await page.evaluate(recordCanvas);
  await page.evaluate(async model => {
    window.commands = [];
    window.initial = model;
    const before = JSON.stringify(model);
    const chartPort = {
      preview: cmd => previewSeat({ ...model, human: model.side }, cmd),
      command: async (opened, cmd) => {
        commands.push({ revision: opened.revision, epoch: opened.epoch, cmd });
        return { status: window.rejectIntent ? "conflict" : "accepted", accepted: cmd.ids };
      }
    };
    window.view = await (await import("./board.js")).createBoard("./midway-v07-assets/", {
      chartPort, definition: window.MidwayUnitConfiguration
    });
    view.boardSnapshot(model);
    window.unchanged = () => before === JSON.stringify(model);
  }, model);
  await page.selectOption("#language", "es");
  await settle(page);
}

const measure = page => page.evaluate(() => {
  const canvas = document.getElementById("map");
  return { ...paint, width: canvas.clientWidth, height: canvas.clientHeight };
});
const lastCommand = page => page.evaluate(() => commands.at(-1)?.cmd);
const count = page => page.evaluate(() => commands.length);
const chosen = (page, id) => page.locator('[data-unit="' + id + '"]').getAttribute("aria-pressed");
const action = (page, key) => page.click('[data-map-action="' + key + '"]');
const pixel = (frame, map, p) => ({ x: frame.x + p.x / map.width * frame.w, y: frame.y + p.y / map.height * frame.h });

async function gesture(page, start, end = start, { button = "left", cancel, exact } = {}) {
  const map = page.locator("#map");
  const { x, y, width, height } = await map.boundingBox();
  const [w, h] = await map.evaluate(el => [el.clientWidth, el.clientHeight]);
  if (exact) {
    // Keep a real pointer active for capture. Dispatch fractional coordinates
    // because CDP mouse input rounds and can miss an exact sector corner.
    await page.mouse.move(x - 4, y);
    await page.mouse.down({ button });
    await map.evaluate((el, { start, end, button }) => {
      const rect = el.getBoundingClientRect();
      for (const [type, p] of [["pointerdown", start], ["pointermove", end], ["pointerup", end]]) {
        el.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true,
          clientX: rect.left + p.x * rect.width / el.clientWidth,
          clientY: rect.top + p.y * rect.height / el.clientHeight, button: button === "right" ? 2 : 0 }));
      }
    }, { start, end, button });
  } else {
    await page.mouse.move(start.x * width / w + x, start.y * height / h + y);
    await page.mouse.down({ button });
    if (end !== start) await page.mouse.move(end.x * width / w + x, end.y * height / h + y, { steps: 3 });
    if (cancel) await map.evaluate((el, type) => {
      if (type === "lostpointercapture") el.releasePointerCapture(1);
      else el.dispatchEvent(new PointerEvent(type, { pointerId: 1, isPrimary: true }));
    }, cancel);
  }
  await page.mouse.up({ button });
}

async function matrix(page, ref, model, tag) {
  const { map, bases } = model;
  const rows = [];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await settle(page);
    const canvas = await measure(page);
    const expected = await ref.evaluate(({ map, width, height }) => {
      const v = EskivoskiInterface.createMapViewport({ width, height }, map);
      const { x, y, scale } = v.projection();
      return { x, y, w: map.width * scale, h: map.height * scale };
    }, { map, width: canvas.width, height: canvas.height });
    for (const key of ["x", "y", "w", "h"]) near(canvas.frame[key], expected[key]);
    const labels = canvas.labels.filter(l => Object.values(bases).some(b => b.name === l.text));
    assert.ok(labels.some(l => l.text === "Midway"));
    for (const [i, a] of labels.entries()) {
      assert.ok(a.x >= 0 && a.x + a.w <= canvas.width && a.y >= 0 && a.y + a.h <= canvas.height);
      for (const b of labels.slice(i + 1)) assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x ||
        a.y + a.h <= b.y || b.y + b.h <= a.y, JSON.stringify([a, b]));
    }
    const names = labels.map(l => l.text);
    rows.push({ width, height, canvas: [canvas.width, canvas.height], frame: canvas.frame, names });
    if (width === 390 || width === 1024 && height === 768 || width === 1440 && height === 900) {
      await page.locator("#map").screenshot({ path: path.join(output, tag + "-" + width + ".png") });
    }
  }
  fs.writeFileSync(path.join(output, tag + ".json"), JSON.stringify(rows, null, 2));
}

async function focusTest(page, ref, model, ship) {
  const id = ship.id;
  await page.setViewportSize({ width: 1440, height: 900 });
  await settle(page);
  const before = await measure(page);
  const start = pixel(before.frame, model.map, ship.pos);
  if (model.side === "jp") {
    const stack = page.locator(".unit-stack").filter({ has: page.locator('[data-unit-id="akagi"]') });
    await stack.locator(".unit-stack-count").click();
    await stack.locator('[data-unit-id="akagi"]').click();
  } else await gesture(page, start);
  assert.equal(await chosen(page, id), "true");
  await page.click("#center-map-unit");
  await page.click("#zoom-in");
  const after = await measure(page);
  samePoint(pixel(after.frame, model.map, ship.pos), { x: after.width / 2, y: after.height / 2 });
  near(after.frame.w / before.frame.w, Math.exp(.18));
  assert.equal(await chosen(page, id), "true");
  if (model.scenario.version === 6) {
    await ref.selectOption("#side", model.side);
    await ref.click('[data-key="' + id + '"]');
    await ref.click("#center-map-unit");
    await ref.click("#zoom-in");
    await settle(ref);
    const r = await measure(ref);
    assert.equal(await ref.getAttribute('[data-key="' + id + '"]', "aria-pressed"), "true");
    for (const key of ["x", "y", "w", "h"]) near(r.frame[key], after.frame[key]);
    await ref.click("#zoom-reset");
  }
  // An edge focus can leave a margin. Drag away and reverse immediately.
  const center = { x: after.width / 2, y: after.height / 2 };
  await gesture(page, { x: center.x, y: center.y + 100 }, { x: center.x + (model.side === "us" ? 30 : -30), y: center.y + 100 });
  assert.ok(Math.abs((await measure(page)).frame.x - after.frame.x) > 20);
  await page.click("#zoom-reset");
  assert.deepEqual((await measure(page)).frame, before.frame);
  const label = before.labels.find(l => l.text === ship.name);
  if (model.side === "us") assert.ok(label);
  if (label) {
    await page.click("#close-selection");
    await gesture(page, { x: label.x + label.w / 2, y: label.y + label.h / 2 });
    assert.equal(await chosen(page, id), "true");
  }
  const pos = pixel(before.frame, model.map, ship.pos);
  const anchor = await page.locator("#map").evaluate((el, p) => {
    const rect = el.getBoundingClientRect();
    const wheel = new WheelEvent("wheel", { deltaY: -120, cancelable: true,
      clientX: rect.left + p.x, clientY: rect.top + p.y });
    el.dispatchEvent(wheel);
    // WheelEvent reports integer client coordinates in Chrome.
    return { x: (wheel.clientX - rect.left) * el.clientWidth / rect.width,
      y: (wheel.clientY - rect.top) * el.clientHeight / rect.height };
  }, pos);
  const zoom = await measure(page);
  near(zoom.frame.w / before.frame.w, Math.exp(.216));
  samePoint(pixel(zoom.frame, model.map, {
    x: (anchor.x - before.frame.x) / before.frame.w * model.map.width,
    y: (anchor.y - before.frame.y) / before.frame.h * model.map.height
  }), anchor);
  await gesture(page, pos);
  assert.equal(await chosen(page, id), "true");
  await page.click("#zoom-reset");
  assert.equal(await count(page), 0);
}

async function setupTest(page, model, ship, context, state) {
  const { side, map } = model, M = context.engine;
  const room = { ready: {}, state };
  const submit = ops.mapAction(() => context);
  const { frame } = await measure(page);
  const to = p => pixel(frame, map, p);
  // The selected Akagi is dragged by its combined face. Preserve the grab
  // offset even at the exact sector boundary.
  const members = await page.locator(".unit-stack").filter({ has: page.locator('[data-unit-id="' + ship.id + '"]') })
    .locator("[data-unit-id]").evaluateAll(rows => rows.map(row => row.dataset.unitId));
  const offset = axis => members.length ?
    members.reduce((sum, id) => sum + model.bases[id].pos[axis], 0) / members.length - ship.pos[axis] : 0;
  const grab = p => to({ x: p.x + offset("x"), y: p.y + offset("y") });
  const from = grab(ship.pos);
  const boundary = M.sectorPoint(side, .76, model.zone.outer);
  for (const cancel of ["pointercancel", "lostpointercapture"]) {
    await gesture(page, from, grab(boundary), { cancel });
    assert.equal(await count(page), 0);
  }
  await gesture(page, from, grab(M.sectorPoint(side, .76, model.zone.outer + 1)));
  assert.equal(await count(page), 0);
  await gesture(page, from, grab(boundary), { exact: true });
  assert.equal(await count(page), 1);
  const deploy = await lastCommand(page);
  assert.equal(deploy.id, ship.id);
  samePoint(deploy.pos, boundary);
  assert.equal(submit(room, side, deploy), true);
  samePoint(state.bases[ship.id].pos, boundary);
  assert.equal(await page.evaluate(() => unchanged()), true);
  await page.evaluate(() => view.boardSnapshot({ ...initial, ready: { ...initial.ready, [initial.side]: true } }));
  await gesture(page, from, grab(boundary));
  assert.equal(await count(page), 1);
  await page.evaluate(() => view.boardSnapshot(initial));

  if (side === "us") {
    const id = "midway-pby-1";
    const original = M.patrolStart(state.flights[id]);
    const north = { x: map.width / 2, y: 0 };
    await gesture(page, to(original.pos), to(north), { exact: true });
    const drag = await lastCommand(page);
    assert.equal(drag.id, id);
    assert.equal(drag.field, "bearing");
    assert.ok(submit(room, side, drag));
    near(M.patrolStart(state.flights[id]).pos.y, map.height / 2 - M.PATROL_RADIUS);
    await gesture(page, to(original.pos));
    assert.equal(await chosen(page, id), "true");
    await page.click("#center-map-unit");
    const focus = await measure(page);
    samePoint(pixel(focus.frame, map, original.pos), { x: focus.width / 2, y: focus.height / 2 });
    await page.click("#zoom-reset");
    await action(page, "bearing");
    await gesture(page, to(model.bases.midway.pos), undefined, { exact: true });
    assert.equal(await count(page), 2);
    await gesture(page, to(north), undefined, { exact: true });
    assert.ok(submit(room, side, await lastCommand(page)));
    await action(page, "heading");
    await gesture(page, to({ x: map.width, y: 0 }), undefined, { exact: true });
    const heading = await lastCommand(page);
    assert.equal(heading.field, "heading");
    assert.ok(submit(room, side, heading));
    assert.equal(await count(page), 4);
  } else {
    const id = "tone-e13a-2";
    await page.click('[data-unit="tone"] + .base-toggle');
    await page.click('[data-unit="' + id + '"]');
    await action(page, "route");
    const route = [{ x: 90, y: 80 }, { x: map.width, y: map.height }];
    await gesture(page, to(route[0]), undefined, { exact: true });
    // Guide interaction must not cancel the first point or send the order.
    await page.click("#toggle-aircraft-guide");
    await page.click('[data-guide-type="kate"]');
    await page.click('[data-guide-type="kateScout"]');
    assert.match(await page.textContent("#aircraft-card-title"), /Reconocimiento/);
    await page.keyboard.press("Escape");
    assert.ok(await page.isHidden("#aircraft-card"));
    await page.click("#toggle-aircraft-guide");
    assert.equal(await count(page), 1);
    await gesture(page, to({ x: 100, y: 110 }));
    await action(page, "undo");
    await gesture(page, to(route[1]), undefined, { exact: true });
    await action(page, "confirm");
    const cmd = await lastCommand(page);
    assert.deepEqual(cmd.ids, [id]);
    assert.equal(cmd.order.kind, "search");
    cmd.order.route.forEach((p, i) => samePoint(p, route[i]));
    assert.equal(cmd.order.route.length, 2);
    assert.deepEqual(M.order(state, side, cmd.ids, cmd.order), [id]);
    assert.deepEqual(state.flights[id].order.route, cmd.order.route);
    assert.equal(state.flights[id].firstLaunchAt, 30);
    assert.equal(await count(page), 2);
    await action(page, "route");
    await gesture(page, to(route[0]), undefined, { exact: true });
    await page.evaluate(() => view.boardSnapshot({ ...initial, revision: initial.revision + 1 }));
    assert.equal(await page.locator('[data-map-action="confirm"]').count(), 0);
    await action(page, "cancel");
    assert.deepEqual(await lastCommand(page), { kind: "cancel", ids: [id] });
    assert.equal(await page.evaluate(() => commands.at(-1).revision), model.revision + 1);
  }
  assert.equal(await page.evaluate(() => unchanged()), true);
}

async function corners(page, model) {
  const { width, height } = model.map;
  const previous = await count(page);
  await page.click("#toggle-map-notes");
  for (const x of [0, width]) for (const y of [0, height]) {
    const { frame } = await measure(page);
    const point = pixel(frame, model.map, { x, y });
    await page.click("#place-map-note");
    await gesture(page, point, undefined, { exact: true });
    assert.ok(await page.isVisible("#note-editor"));
    samePoint((await measure(page)).marker, point);
    await page.click("#zoom-in");
    const zoom = await measure(page);
    samePoint(zoom.marker, pixel(zoom.frame, model.map, { x, y }));
    await page.click("#zoom-reset");
    await page.click("#note-cancel");
  }
  await page.click("#toggle-map-notes");
  assert.equal(await count(page), previous);
}

async function notesTest(page, model, engine) {
  const previous = await count(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  await corners(page, model);
  const { frame } = await measure(page);
  const to = p => pixel(frame, model.map, p);
  const a = { x: 60, y: 120 }, b = { x: 90, y: 160 };
  const result = () => page.evaluate(() => paint.labels.find(l => l.text.includes(" · Rumbo "))?.text);
  await gesture(page, to(a), to(b), { button: "right", exact: true });
  assert.equal(engine.distance(a, b), 50);
  assert.equal(await result(), "50,0 mn · Rumbo 143°");
  assert.equal(await page.textContent("#measure-result"), await result());
  await gesture(page, to(b), to(a), { button: "right", exact: true });
  assert.equal(await result(), "50,0 mn · Rumbo 323°");
  assert.equal(await page.textContent("#measure-result"), await result());

  // Real pointer input is rounded to screen pixels. Its distance may differ
  // from 50.0 NM, but reversing the same screen points must give a reciprocal.
  await gesture(page, to(a), to(b), { button: "right" });
  const [, forwardDistance, forwardBearing] = (await result()).match(/^(.+) · Rumbo (\d{3})°$/);
  await gesture(page, to(b), to(a), { button: "right" });
  const [, reverseDistance, reverseBearing] = (await result()).match(/^(.+) · Rumbo (\d{3})°$/);
  assert.equal(reverseDistance, forwardDistance);
  assert.equal(Number(reverseBearing), (Number(forwardBearing) + 180) % 360);

  await page.keyboard.press("Escape");
  assert.equal(await result(), undefined);
  assert.equal(await page.textContent("#measure-result"), "");
  await gesture(page, to(a), to(b), { button: "right", cancel: "pointercancel" });
  assert.equal(await result(), undefined);
  assert.equal(await page.textContent("#measure-result"), "");
  const secret = "<img onerror=alert(1)> private";
  await page.click("#toggle-map-notes");
  await page.click("#place-map-note");
  await gesture(page, to(a));
  await page.fill("#note-input", secret);
  await page.click("#note-editor [type=submit]");
  await page.click("#toggle-map-notes");
  await gesture(page, to(a));
  assert.equal(await page.textContent("#note-text"), secret);
  assert.equal(await page.locator("#note-card img").count(), 0);
  const card = await page.locator("#note-card").boundingBox(), area = await page.locator("#map").boundingBox();
  assert.ok(card.x >= area.x && card.y >= area.y && card.x + card.width <= area.x + area.width &&
    card.y + card.height <= area.y + area.height);
  await page.click("#edit-map-note");
  await page.fill("#note-input", secret + " edited");
  await page.click("#note-editor [type=submit]");
  await page.click("#toggle-map-notes");
  await page.click("#note-list button");
  assert.equal(await page.textContent("#note-text"), secret + " edited");
  await page.click("#delete-map-note");
  assert.equal(await page.locator("#note-list button").count(), 0);
  await page.click("#place-map-note");
  await gesture(page, to(b));
  await page.fill("#note-input", secret);
  await page.click("#note-editor [type=submit]");
  await page.evaluate(() => view.boardSnapshot({ ...initial, epoch: "next" }));
  await page.click("#toggle-map-notes");
  assert.equal(await page.locator("#note-list button").count(), 0);
  assert.equal(await page.evaluate(() => {
    const values = [localStorage, sessionStorage, initial, commands, document.body.innerText];
    return JSON.stringify(values).includes("private");
  }), false);
  assert.equal(await count(page), previous);
  await page.evaluate(() => view.boardSnapshot(null));
  assert.equal(await page.textContent("body"), "");
}

test("isolated chart, focus, setup gestures and private overlays on each seat and extent", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  fs.mkdirSync(output, { recursive: true });
  const ref = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await ref.goto(origin + "/reference");
  await ref.evaluate(recordCanvas);
  const errors = [];
  for (const context of [e01, offline]) {
    for (const side of ["us", "jp"]) {
      const state = context === e01 ? recover(side) : context.engine.create({ human: side });
      const model = seat(context, state, side);
      const tag = "chart-" + model.scenario.version + "-" + side;
      await t.test(tag, async t => {
        const page = await browser.newPage({ baseURL: origin, deviceScaleFactor: side === "jp" ? 2 : 1 });
        t.after(() => page.close());
        page.setDefaultTimeout(4000);
        page.on("pageerror", e => errors.push(e.message));
        page.on("request", r => {
          if (r.method() !== "GET" || !r.url().startsWith(origin + "/")) errors.push(r.url());
        });
        await mount(page, context, model);
        await matrix(page, ref, model, tag);
        const ship = model.bases[side === "us" ? "enterprise" : "akagi"];
        await focusTest(page, ref, model, ship);
        await corners(page, model);
        await setupTest(page, model, ship, context, state);
        await notesTest(page, model, context.engine);
      });
    }
  }
  assert.deepEqual(errors, []);
});
