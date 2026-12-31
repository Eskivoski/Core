"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { localHost } = require("./midway-v07-host.cjs");
const { labels } = require("../interface/web/v07/labels.js");
const { reportLabels } = require("../interface/web/v07/report-labels.js");

function play(side = "us") {
  const file = path.join(process.env.M07_BOARD_FIXTURES, "pvp-" + side + "-play.json");
  const model = JSON.parse(fs.readFileSync(file));
  return { ...model, waitingForResume: false, clock: { ...model.clock, paused: false }, events: [], contacts: [], chat: [] };
}

const id = n => "c-" + String(n).padStart(32, "0");
const contact = (n, extra) => ({ id: id(n), kind: "naval", live: true, source: "radar", seen: 46.5,
  pos: { x: 65 + n * 10, y: 80 }, velocity: { x: 0, y: 0 }, heading: 0, ...extra });

async function mount(t, mobile = false, audio = true, definition) {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [], requests = [];
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
  const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
  page.setDefaultTimeout(5000);
  page.on("pageerror", e => errors.push(e.message));
  page.on("request", r => requests.push(r.url().slice(origin.length)));
  await page.goto(origin + "/index.html");
  await page.evaluate(async ({ audio, definition }) => {
    window.sounds = [];
    if (!audio) window.AudioContext = undefined;
    // Decode the real local WAV but intercept the speaker boundary.
    AudioBufferSourceNode.prototype.start = function() { sounds.push(this.buffer.duration); };
    AudioBufferSourceNode.prototype.stop = function() { this.onended?.(); };
    document.getElementById("language").value = "en";
    const chartPort = definition && {
      preview: draft => window.previews?.[JSON.stringify(draft)] ?? null,
      command: () => { throw new Error("Unexpected order during an inspection test"); }
    };
    window.board = await (await import("./board.js")).createBoard("./midway-v07-assets/", { definition, chartPort });
  }, { audio, definition });
  const paint = (snapshot, previews) => page.evaluate(({ model, previews }) => {
    const before = JSON.stringify(model);
    window.previews = previews;
    board.boardSnapshot(model);
    if (JSON.stringify(model) !== before) throw new Error("Seat mutated");
  }, { model: snapshot, previews });
  return { page, paint, requests };
}

test("all emitted Midway event names have five complete translations", () => {
  const catalog = { ...reportLabels, ...labels };
  for (const file of ["engine/modules/aeronaval/midway-engine.js", "server/adapters/midway-1942/computer.cjs"]) {
    const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
    for (const [, key] of source.matchAll(/"(ev[A-Z]\w+|shadowLost)"/g)) {
      const row = catalog[key];
      assert.equal(row?.length, 5, key);
      for (const text of row) {
        assert.ok(text && !text.includes("????"), key);
        const slots = value => value.match(/\{\d+\}/g)?.sort() ?? [];
        assert.deepEqual(slots(text), slots(row[0]), key);
      }
    }
  }
});

test("a long log leaves both urgent actions visible and reachable by keyboard", async t => {
  const { page, paint } = await mount(t);
  const seat = play("jp");
  seat.events = [{ key: "evStrikeHolding", unit: "akagi-val-1", args: ["Val 8", "Enterprise"], time: 45 },
    ...Array.from({ length: 60 }, (_, i) => ({ key: "evStart", time: 45 - i / 2, args: [] }))];
  await paint(seat);
  const filters = page.locator("#toggle-report-filters");
  for (const [width, height] of [[1120, 510], [1120, 420], [1440, 900], [1920, 1080], [390, 844]]) {
    await page.setViewportSize({ width, height });
    for (const language of ["en", "es", "de", "pt-BR", "zh-CN"]) {
      await page.selectOption("#language", language);
      for (const expanded of [false, true]) {
        if (await page.locator("#report-filters").isVisible() !== expanded) await filters.press("Enter");
        await (expanded ? page.locator("#report-filters button").last() : filters).focus();
        const label = width + "x" + height + " " + language + " filters=" + expanded;
        for (const id of ["urgent-locate", "dismiss-urgent"]) {
          await page.keyboard.press("Tab");
          const bounds = await page.locator("#" + id).evaluate(button => {
            const box = button.getBoundingClientRect();
            const panel = button.parentElement.getBoundingClientRect();
            return {
              focused: button === document.activeElement,
              visible: box.top >= panel.top - 1 && box.bottom <= panel.bottom + 1 &&
                box.left >= panel.left - 1 && box.right <= panel.right + 1 &&
                box.top >= -1 && box.bottom <= innerHeight + 1 && box.width >= 24 && box.height >= 24,
              target: document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2) === button
            };
          });
          assert.deepEqual(bounds, { focused: true, visible: true, target: true }, label + " " + id);
        }
        assert.ok(await page.locator("#log").evaluate(log =>
          log.clientHeight >= 24 && log.scrollHeight > log.clientHeight), label);
      }
    }
  }
  await page.keyboard.press("Enter");
  assert.ok(await page.locator("#urgent-report").isHidden());
  assert.equal(await page.evaluate(() => document.activeElement.id), "log");
});

test("enemy reports and the active enemy filter retain their category color", async t => {
  const { page, paint } = await mount(t);
  const seat = play("jp");
  seat.events = [
    { key: "evShipRadar", args: [{ kind: "naval" }], time: 32, position: { x: 65, y: 80 } },
    { key: "evShipRadar", args: [{ kind: "naval" }], time: 31 },
    { key: "evStart", time: 0, args: [] }
  ];
  await paint(seat);
  await page.selectOption("#language", "es");

  const toggle = page.locator("#toggle-report-filters");
  const enemy = page.locator('#report-filters [data-tone="notice"]');
  const notices = page.locator('#log li[data-tone="notice"]');
  const textColor = locator => locator.evaluate(el => getComputedStyle(el).color);
  const noticeColor = await textColor(notices.nth(1));
  assert.notEqual(noticeColor, await textColor(toggle));
  assert.equal(await textColor(notices.first().locator("button")), noticeColor);

  await toggle.click();
  assert.equal(await textColor(enemy), noticeColor);
  await enemy.click();
  assert.equal(await enemy.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#log li").count(), 2);
  assert.equal(await textColor(enemy), noticeColor);
  assert.equal(await textColor(toggle), noticeColor);
  assert.equal(await textColor(notices.first().locator("button")), noticeColor);

  await toggle.click();
  assert.equal(await textColor(toggle), noticeColor);
  await toggle.click();
  await enemy.click();
  assert.equal(await enemy.getAttribute("aria-pressed"), "false");
  assert.equal(await textColor(enemy), noticeColor);
  assert.equal(await page.locator("#log li").count(), 3);
});

test("private reports filter tones, locate friendly units, honor the 12-minute boundary and retain dismissal", async t => {
  const { page, paint, requests } = await mount(t);
  const seat = play();
  const hit = { key: "evHitClosed", unit: "enterprise", args: ["Enterprise", 2], time: 34.5 };
  seat.events = [hit, { key: "evShipRadar", args: [{ kind: "naval" }], time: 32 },
    { key: "evFlightDestroyed", args: [{ airContact: true, number: 4 }], time: 30 },
    { key: "evStart", time: 0, args: [] }];
  await paint(seat);
  const banner = page.locator("#urgent-report");
  assert.ok(await banner.isVisible());
  await page.click("#urgent-locate");
  assert.equal(await page.textContent("#selection-detail"), "Enterprise");
  await page.click("#toggle-report-filters");
  for (const tone of ["notice", "loss", "faction", "result"]) {
    await page.click('#report-filters [data-tone="' + tone + '"]');
    assert.equal(await page.locator("#log li").count(), 1);
    assert.equal(await page.locator("#log li").getAttribute("data-tone"), tone);
    assert.equal(await banner.isVisible(), tone === "result");
  }
  await page.click("#dismiss-urgent");
  await paint(seat);
  assert.ok(await banner.isHidden());
  await page.selectOption("#language", "es");
  assert.ok(await banner.isHidden());
  await paint({ ...seat, events: [{ ...hit, time: 35 }] });
  assert.match(await banner.textContent(), /Aviso urgente/);
  await paint({ ...seat, events: [{ ...hit, time: 34.25 }] });
  assert.ok(await banner.isHidden());
  await paint({ ...seat, epoch: "next", events: [{ key: "evCoordDeadline", args: [1,2], time: 45,
    position: { x: 85, y: 120 } }] });
  assert.ok(await page.locator("#urgent-locate").isEnabled());
  await page.click("#urgent-locate");
  assert.equal(await page.textContent("#selection-detail"), "");
  await paint({ ...seat, replay: true });
  assert.ok(await banner.isHidden());
  assert.equal(requests.filter(r => r.includes("/orden")).length, 0);
});

for (const side of ["jp", "us"]) test(side + " radar, provisional silhouette, identification, stale notes and loss records", async t => {
  const { page, paint, requests } = await mount(t, side === "jp");
  const seat = play(side);
  if (side === "jp") seat.midwayIntel = { installations: 75, assessedAt: 29, runway: false, runwayObservedAt: 30 };
  const secret = side === "us" ? "Akagi" : "Enterprise";
  const row = page.locator("#contacts .contact").first();
  const project = async fields => paint({ ...seat, contacts: [contact(1, fields)] });
  await project({});
  await page.click("#tab-contacts");
  assert.match(await row.textContent(), /Radar/);
  await row.click();
  const detail = page.locator("#contact-detail");
  assert.match(await detail.textContent(), /Unidentified/);
  await project({ observedClass: "cruiser", source: "visual" });
  assert.match(await detail.textContent(), /Possible Cruiser/);
  const visible = await page.locator("#game-area").ariaSnapshot();
  assert.ok(!visible.includes(secret));
  for (const selector of ["#log", "#contacts", "#contact-detail", "#selection-detail", "#unit-stacks"]) {
    const markup = await page.locator(selector).innerHTML();
    assert.ok(!markup.includes(secret));
    assert.doesNotMatch(markup, /confusionAt|provisionalWrong|randomState|navalReadyAt/);
  }
  await project({ unitType: "carrier", source: "visual" });
  assert.match(await detail.textContent(), /Carrier/);
  assert.ok(!(await detail.textContent()).includes(secret));
  await project({ unitType: "carrier", source: "visual", label: secret,
    damage: "damageHeavy", closed: true, assessedAt: 16.75, live: false, seen: 16.75 });
  assert.match(await detail.textContent(), /heavy/);
  assert.match(await row.textContent(), /Last known position/);
  for (const language of ["es", "de", "zh-CN", "pt-BR", "en"]) {
    await page.selectOption("#language", language);
    assert.doesNotMatch(await detail.textContent(), /undefined|\?\?\?\?|\{\d\}/);
    assert.ok((await detail.textContent()).includes(secret));
  }
  await page.click("#note-contact");
  assert.ok(await page.isVisible("#note-editor"));
  await page.fill("#note-input", "Local note");
  await page.click("#note-cancel");
  await project({ sunk: true, live: false, seen: 8, sunkAt: 8, label: secret, unitType: "carrier" });
  assert.match(await row.textContent(), /Sunk/);
  await project({ kind: "air", observedLosses: 3, source: "visual", number: 2 });
  assert.match(await detail.textContent(), /3–5 aircraft/);
  await project({ kind: "air", eliminated: true, live: false, number: 2 });
  assert.ok(await detail.isVisible());
  await paint(seat);
  assert.ok(await detail.isHidden());
  assert.equal(await page.locator("#contacts .contact").count(), 0);
  await page.click("#midway-report");
  if (side === "jp") assert.match(await detail.textContent(), /75%.*Runway closed/);
  else assert.doesNotMatch(await detail.textContent(), /75%/);
  assert.ok(requests.every(r => !/Local|chat|orden|confusion|randomState/.test(r)));
});

test("Japanese contacts show a Midway card and plot confirmed losses at the reported position and time", async t => {
  const { createHmac } = require("node:crypto");
  const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
  const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
  const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
  const preview = createMapPreview(process.env.LIBRARY_DIR);
  const M = preview.engine;
  const state = M.create({ human: "jp", computerSide: "us" });
  M.start(state);
  state.time = 90;
  const lostPosition = { x: 162, y: 121 };
  const wildcat = contact(1, { kind: "air", label: "F4F Wildcat", unitType: "wildcat", number: 4,
    eliminated: true, live: false, seen: 79, assessedAt: 85, lostAt: 84, lostPosition });
  const enterprise = contact(2, { label: "Enterprise", unitType: "carrier", source: "visual", seen: 89,
    lostAt: 84, lostPosition });
  const buffalo = contact(3, { kind: "air", label: "F2A Buffalo", unitType: "buffalo", number: 3,
    eliminated: true, live: false, seen: 80 });
  for (const c of [wildcat, enterprise, buffalo]) state.intel.jp[c.id] = c;
  const visible = serverOperations().visible(() => preview, projectCounters, projectClassifications, createHmac);
  const room = { state, mode: "ai", secret: "local" };
  const jp = visible(room, "jp");
  const contacts = Object.values(jp.intel.jp);
  const [confirmed, active, legacy] = contacts;
  assert.deepEqual(confirmed.lostPosition, lostPosition);
  assert.equal(confirmed.lostAt, 84);
  assert.equal(active.lostPosition, undefined);
  assert.equal(active.lostAt, undefined);
  assert.equal(legacy.lostPosition, undefined);
  assert.ok(Object.values(visible(room, "us").intel.us).every(c => c.lostPosition == null));

  const { page, paint } = await mount(t);
  const model = play("jp");
  Object.assign(model.scenario, { version: 6, rulesVersion: 5 });
  Object.assign(model, { mode: "ai", definition: preview.definition, map: M.MAP, zone: M.ZONES.jp,
    bases: jp.bases, flights: jp.flights, contacts, midwayIntel: jp.midwayIntel, coordinated: jp.coordinated });
  model.clock.time = jp.time;
  await page.evaluate(() => {
    const ctx = document.getElementById("map").getContext("2d");
    const { strokeRect, arc, fillText } = ctx;
    ctx.strokeRect = function(x, y, w, h) {
      window.lossDraw = { frame: { x, y, w, h }, marks: [], captions: [] };
      return strokeRect.apply(this, arguments);
    };
    ctx.arc = function(x, y, radius) {
      if (radius === 9) window.lossDraw?.marks.push({ x, y });
      return arc.apply(this, arguments);
    };
    ctx.fillText = function(label) {
      if (label.includes("Wildcat") || label.includes("Buffalo")) window.lossDraw?.captions.push(label);
      return fillText.apply(this, arguments);
    };
  });
  await paint(model);
  await page.selectOption("#language", "es");
  await page.click("#tab-contacts");
  const island = page.getByRole("button", { name: "Midway", exact: true });
  const card = island.locator(".roster-card");
  const box = await card.boundingBox();
  assert.equal(box.width, box.height);
  assert.ok(box.width > 0);
  assert.equal(await card.locator("svg path:not(.icon-detail)").count(), 1);
  assert.deepEqual(await page.locator("#contacts .contact strong").allTextContents(),
    ["Enterprise", "F4F Wildcat 4", "F2A Buffalo 3"]);

  const lossRow = page.locator("#contacts .contact").filter({ hasText: "F4F Wildcat 4" });
  const status = lossRow.getByText("Eliminado", { exact: true });
  assert.equal(await status.evaluate(el => getComputedStyle(el).color), "rgb(255, 141, 141)");
  await lossRow.click();
  assert.ok(await page.locator("#note-contact").isHidden());
  const { frame, marks, captions } = await page.evaluate(() => lossDraw);
  assert.deepEqual(captions, ["F4F Wildcat 4 · Eliminado · 05:54"]);
  assert.equal(marks.length, 1);
  assert.ok(Math.abs(marks[0].x - (frame.x + lostPosition.x * frame.w / M.MAP.width)) < .01);
  assert.ok(Math.abs(marks[0].y - (frame.y + lostPosition.y * frame.h / M.MAP.height)) < .01);

  await island.click();
  await paint(model);
  assert.equal(await island.getAttribute("aria-pressed"), "true");
  assert.equal(await page.textContent("#contact-name"), "Midway");
  assert.deepEqual(await page.evaluate(() => lossDraw.captions), []);
  await page.locator("#contacts .contact").filter({ hasText: "F2A Buffalo 3" }).click();
  assert.deepEqual(await page.evaluate(() => lossDraw.captions),
    ["F2A Buffalo 3 · Última posición conocida · 05:50"]);
  await page.click("#toggle-map-notes");
  assert.ok(await page.locator("#place-map-note").isVisible());
});

test("the scout sheet, follow targets and visual circles use the current 6/5 seat data", async t => {
  const { createHmac } = require("node:crypto");
  const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
  const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
  const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
  const { previewOrders } = require("../interface/web/v07/order-plans.js");
  const preview = createMapPreview(process.env.LIBRARY_DIR);
  const M = preview.engine;
  const state = M.create({ human: "jp", computerSide: "us" });
  M.start(state);
  state.time = 60;
  const scout = state.flights["chikuma-e13a-1"];
  scout.state = "air";
  const element = { ...scout.elements[0], count: 1, status: "air", fuel: 220, kind: "route", returning: false,
    engagement: null, level: 0, levelTarget: 1, levelChangeAt: 63, pos: { x: 100, y: 95 } };
  scout.elements = [element, { ...element, id: element.id + "-second", level: 2, levelTarget: 2,
    levelChangeAt: null, pos: { x: 136, y: 113 } }];
  const close = contact(1, { label: "Enterprise", unitType: "carrier", source: "visual", seen: 60,
    pos: { x: 103, y: 96 } });
  const distant = contact(2, { label: "Hornet", unitType: "carrier", source: "visual", seen: 60,
    pos: { x: 230, y: 154 } });
  state.intel.jp = { [close.id]: close, [distant.id]: distant };
  const visible = serverOperations().visible(() => preview, projectCounters, projectClassifications, createHmac);
  const room = { state, mode: "ai", secret: "local" };
  const { page, paint } = await mount(t, false, false, {
    rulesVersion: 5, types: M.TYPES, surface: preview.scenario.balance.surface
  });
  const model = play("jp");
  Object.assign(model.scenario, { version: 6, rulesVersion: 5 });
  Object.assign(model, { mode: "ai", definition: preview.definition, map: M.MAP, zone: M.ZONES.jp });
  const show = async () => {
    const game = visible(room, "jp");
    const contacts = Object.values(game.intel.jp);
    const current = game.flights[scout.id];
    Object.assign(model, { bases: game.bases, flights: game.flights, contacts, coordinated: game.coordinated,
      airWaveRoutes: game.airWaveRoutes, midwayIntel: game.midwayIntel });
    model.clock.time = game.time;
    const drafts = [{ kind: "options", id: scout.id }, { kind: "forecast", id: scout.id },
      ...contacts.map(c => ({ kind: "forecast", id: scout.id, order: { kind: "follow", target: c.id } }))];
    const previews = Object.fromEntries(drafts.map(draft => [JSON.stringify(draft), previewOrders(M, game, draft)]));
    await paint(model, previews);
    return current;
  };
  await page.evaluate(() => {
    const ctx = document.getElementById("map").getContext("2d");
    const { strokeRect, arc } = ctx;
    ctx.strokeRect = function(x, y, w, h) {
      window.scoutDraw = { frame: { x, y, w, h }, circles: [] };
      return strokeRect.apply(this, arguments);
    };
    ctx.arc = function(x, y, radius) {
      if (this.strokeStyle === "#496982") window.scoutDraw?.circles.push({ x, y, radius, dash: this.getLineDash() });
      return arc.apply(this, arguments);
    };
  });
  const cruise = await show();
  await page.selectOption("#language", "es");
  const base = page.locator('#fleet .base-row[data-base="chikuma"]');
  await base.locator(".base-toggle").click();
  await page.locator(`#fleet [data-unit="${scout.id}"]`).click();
  const format = values => [...new Set(values)].sort((a, b) => a - b).join(" / ");
  const stats = page.locator("#selection-operating");
  const speedLabel = current => `Velocidad actual: ${format(current.elements.map(e => Math.round(e.speed)))} nudos`;
  assert.ok(cruise.elements.every(e => e.speed === M.TYPES[scout.type].cruise));
  assert.ok((await stats.textContent()).includes(speedLabel(cruise)));
  assert.ok(await page.locator('#actions [data-key="follow"]').isVisible());
  const order = await page.evaluate(() => {
    const y = selector => document.querySelector(selector).getBoundingClientRect().top;
    return [y("#selection-operating"), y(".order-forecast"), y('#actions [data-key="follow"]')];
  });
  assert.ok(order[0] < order[1] && order[1] < order[2]);
  assert.match(await page.locator(".order-forecast").textContent(), /Combustible mínimo/);
  const { frame, circles } = await page.evaluate(() => scoutDraw);
  const radii = cruise.elements.map(e => e.navalDetectionRadius);
  assert.notEqual(radii[0], radii[1]);
  assert.deepEqual(radii, scout.elements.map(e => M.navalDetectionRadius(scout, e)));
  assert.ok((await stats.textContent()).includes(`Alcance visual naval: ${format(radii)} mn`));
  assert.equal(circles.length, 2);
  for (const [i, c] of circles.entries()) {
    const { pos, navalDetectionRadius } = cruise.elements[i];
    const scale = frame.w / M.MAP.width;
    assert.ok(Math.abs(c.radius / scale - navalDetectionRadius) < .01);
    assert.ok(Math.abs(c.x - (frame.x + pos.x * scale)) < .01);
    assert.ok(Math.abs(c.y - (frame.y + pos.y * scale)) < .01);
    assert.deepEqual(c.dash, [4, 4]);
  }
  await page.click("#tab-contacts");
  const nearRow = page.locator("#contacts .contact").filter({ hasText: "Enterprise" });
  const farRow = page.locator("#contacts .contact").filter({ hasText: "Hornet" });
  assert.equal(M.canFollow(state, scout, close.id), true);
  assert.equal(M.canFollow(state, scout, distant.id), false);
  assert.match(await nearRow.textContent(), /Se puede seguir/);
  assert.doesNotMatch(await farRow.textContent(), /Se puede seguir/);

  M.setFlightProfile(state, "jp", [scout.id], { maxSpeed: true });
  const fast = await show();
  assert.ok(fast.elements[0].speed < fast.elements[1].speed);
  assert.equal(fast.elements[1].speed, M.TYPES[scout.type].speed);
  assert.ok((await stats.textContent()).includes(speedLabel(fast)));
  Object.assign(element, { kind: "follow", target: close.id });
  scout.order = { kind: "follow", target: close.id };
  const following = await show();
  assert.equal(following.elements[0].observingTarget, true);
  assert.equal(await page.locator("#selection-tracking").textContent(), "Siguiendo al Enterprise");
  assert.ok(await page.evaluate(() => document.getElementById("selection-tracking")
    .compareDocumentPosition(document.getElementById("selection-detail")) & Node.DOCUMENT_POSITION_FOLLOWING));
  assert.doesNotMatch(await page.locator(".order-forecast").textContent(), /Enterprise/);
  close.live = false;
  await show();
  assert.equal(await page.locator("#selection-tracking").textContent(), "Intentando recuperar el contacto con Enterprise");
  assert.doesNotMatch(await nearRow.textContent(), /Se puede seguir/);
  await page.click("#close-selection");
  assert.equal(await page.locator("#selection-tracking").textContent(), "");
  assert.deepEqual(await page.evaluate(() => scoutDraw.circles), []);
});

test("opt-in WAV, group sightings, duplicate and reconnect baselines, replay and waiting", async t => {
  const { page, paint, requests } = await mount(t);
  const seat = play(), alarm = page.locator("#detection-alarm");
  const sound = () => page.evaluate(() => sounds.length);
  const air = n => contact(n, { kind: "air", airGroup: id(90) });
  await paint(seat);
  seat.contacts = [contact(1)];
  await paint(seat);
  assert.equal(await sound(), 0);
  assert.ok(!requests.some(r => r.endsWith(".wav")));
  await alarm.click();
  await page.locator('#detection-alarm[aria-pressed="true"]').waitFor();
  await paint(seat);
  seat.contacts.push(air(2), air(3));
  await paint(seat);
  assert.equal(await sound(), 1);
  assert.ok(Math.abs(await page.evaluate(() => sounds[0]) - 86436/44100) < .001);
  await paint(seat);
  await page.selectOption("#language", "de");
  await page.click("#tab-contacts");
  seat.contacts = [air(4), contact(1, { live: false })];
  await paint(seat);
  seat.contacts[1].live = true;
  await paint(seat);
  assert.equal(await sound(), 1);
  await page.evaluate(() => board.disconnected());
  seat.contacts.push(contact(5));
  await paint(seat);
  assert.equal(await sound(), 1);
  await paint({ ...seat, contacts: [] });
  await paint(seat);
  assert.equal(await sound(), 4);
  await paint({ ...seat, contacts: [contact(6)], replay: true });
  assert.equal(await alarm.getAttribute("aria-pressed"), "false");
  assert.ok(await page.isHidden("#map-chat"));
  await paint({ ...seat, epoch: "new", chat: [{ seq: 1, side: "jp", text: "pending" }] });
  assert.equal(await page.textContent("#chat-toggle"), "Chat");
  await paint({ ...seat, epoch: "new", waitingForResume: true });
  assert.equal(await page.textContent("#chat-preview"), "");
  assert.equal(await page.locator("#chat-messages li").count(), 0);
  assert.equal(await sound(), 4);
  assert.equal(requests.filter(r => r.endsWith(".wav")).length, 1);
});

test("unavailable audio and duplicate sequences leave inspection and chat intact", async t => {
  const { page, paint, requests } = await mount(t, false, false);
  const seat = play();
  await paint(seat);
  assert.equal(await page.getAttribute("#detection-alarm", "aria-disabled"), "true");
  await page.locator("#detection-alarm").press("Enter");
  const message = { seq: 15, side: "jp", text: "Hello" };
  seat.chat = [message, message];
  await paint(seat);
  await paint(seat);
  assert.equal(await page.locator("#chat-messages li").count(), 1);
  assert.equal(await page.textContent("#chat-toggle"), "Chat (1)");
  await page.click("#chat-toggle");
  assert.equal(await page.textContent("#chat-toggle"), "Chat");
  assert.ok(!requests.some(r => r.endsWith(".wav")));
});
test("the actual offline seed 7 projection changes one opaque ship from guessed class to name", async t => {
  const { createHmac } = require("node:crypto");
  const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
  const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
  const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
  const preview = createMapPreview(process.env.LIBRARY_DIR);
  const M = preview.engine;
  const state = M.create();
  state.randomState = 7;
  M.start(state);
  state.bases.akagi.pos = { ...state.bases.midway.pos };
  const visible = serverOperations().visible(() => preview, projectCounters, projectClassifications, createHmac);
  const { page, paint, requests } = await mount(t);
  const model = play();
  Object.assign(model.scenario, { version: 6, rulesVersion: 5 });
  Object.assign(model, { roomId: "offline", definition: preview.definition, map: M.MAP, zone: M.ZONES.us });
  model.capabilities.coordination = true;
  let handle;
  for (const [minute, label] of [[4, "Naval contact"], [4.25, "Possible Cruiser"], [6.25, "Carrier"], [8.25, "Akagi"]]) {
    while (state.time < minute) M.tick(state);
    const game = visible({ state, mode: "pvp", secret: "local" }, "us");
    const { flights, bases, coordinated, airWaveRoutes, time } = game;
    const contacts = M.visibleContacts(Object.values(game.intel.us), time);
    assert.equal(contacts.length, 1);
    handle ??= contacts[0].id;
    assert.equal(contacts[0].id, handle);
    const wire = JSON.stringify(game);
    assert.doesNotMatch(wire, /idConfusionUsed|confusionAt|provisionalWrong|visualSince|randomState|akagi-/);
    if (minute < 8.25) assert.doesNotMatch(wire, /akagi/i);
    Object.assign(model, { flights, bases, contacts, coordinated, airWaveRoutes, events: game.events.us });
    model.clock.time = time;
    await paint(model);
    if (minute === 4) {
      await page.click("#tab-contacts");
      await page.click("#contacts .contact");
    }
    assert.equal(await page.textContent("#contact-name"), label);
    if (minute < 8.25) {
      assert.doesNotMatch(await page.locator("#game-area").ariaSnapshot(), /akagi/i);
      assert.doesNotMatch(await page.innerHTML("#pane-contacts"), /akagi/i);
    }
  }
  assert.equal(await page.locator("#log li").filter({ hasText: /identified: Akagi/ }).count(), 1);
  assert.ok(requests.every(r => !/akagi|\/api\//i.test(r)));
});
