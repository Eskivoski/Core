"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { setup, first, second } = require("./fixtures/t06f/session.cjs");
const { instrument, sample } = require("./fixtures/t06f/canvas.cjs");

const output = process.env.G02_OUTPUT;
const group = (...memberIds) => ({ side: "us", memberIds });

// Use the recovered T06F split after the child's effective transfer. A third
// VF-3 has the exact same anchor but no membership. Replay also contains a
// separate Japanese group so switching perspective changes the permitted list.
function projections({ seats }) {
  const { data } = seats.us;
  const live = structuredClone(data.live[3]);
  const pos = live.game.flights[first].elements[0].pos;
  const child = seats.us.live[3].units.find(u => u.parentId).ref.instanceId;
  for (const id of [first, second, child]) live.game.flights[id].elements[0].pos = pos;
  live.game.organization = { units: [] };
  const pair = group(first, child);
  const jpLive = structuredClone(seats.jp.data.live[0]);
  const jp = structuredClone(seats.jp.data.replay.frames[0]);
  const zero = jp.flights[0];
  zero.pos = zero.airborne[0].pos = pos;
  const wing = structuredClone(zero);
  wing.id = wing.counter.instanceId = "g02-jp-wing";
  wing.name.number++;
  wing.airborne[0].group = wing.id;
  wing.airborne[0].id = wing.id + "-air";
  const japan = { side: "jp", memberIds: [zero.id, wing.id] };
  const extra = structuredClone(jpLive.game.flights[zero.id]);
  Object.assign(extra, { id: wing.id, name: wing.name, counter: wing.counter });
  extra.elements[0].group = wing.id;
  extra.elements[0].id = wing.id + "-air";
  jpLive.game.flights[wing.id] = extra;
  jpLive.game.organization = { units: [] };
  jpLive.game.operationalGroups = [japan];
  const frames = [2, 1, 0].map(index => {
    const frame = structuredClone(data.replay.frames[index]);
    for (const flight of frame.flights.filter(g => g.state === "air")) {
      flight.pos = flight.airborne[0].pos = pos;
    }
    frame.ships.push(...jp.ships.filter(b => b.side === "jp"));
    frame.midwayIntel = jp.midwayIntel;
    frame.flights.push(zero, wing);
    if (index) frame.operationalGroups = [pair, japan];
    return frame;
  });
  assert.equal(frames[0].time, frames[1].time);
  return { live, pos, child, pair, japan, jpLive, replay: { ...data.replay, frames }, end: data.end };
}

// Observe placement and the count separately from T06F's face/ink probe.
function observe(source) {
  return instrument(source)
    .replace("function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {", `$&
      window.g02 = { version: room.version, frame: replayIndex, mode, furniture, placed, badges: [],
        guides: guides.map(({ p, at, sprite }) => ({ p, at, id: sprite.id, world: mapPosition(p) })),
        marks: visible.map(({ id, p, bounds, stack }) => ({ id, p, bounds, ids: stack?.members.map(m => m.id) }))
      };`)
    .replace("ctx.fillText(badge,", `window.g02.badges.push({ text: badge, font: ctx.font,
        left: left + 18, right: left + 18 + ctx.measureText(badge).width, center, ink: ctx.fillStyle });
      ctx.fillText(badge,`);
}

function checkLayout(view) {
  const { placed, furniture, guides, marks } = view.map;
  for (const [i, a] of placed.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= view.width && a.y + a.height <= view.height);
    for (const b of [...placed.slice(i + 1), ...furniture]) {
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x ||
        a.y + a.height <= b.y || b.y + b.height <= a.y, "Markers and furniture must not overlap");
    }
  }
  for (const { id, p, bounds } of marks.filter(m => m.bounds && (m.ids || m.id === second))) {
    const guide = guides.find(g => g.id === id);
    assert.deepEqual(guide.p, p);
    assert.equal(guide.at.x, bounds.x + bounds.width / 2);
    assert.equal(guide.at.y, bounds.y + bounds.height / 2);
  }
}

async function exercise(browser, session, width, height, observations, side = "us") {
  const { live, pos, pair, child, japan, jpLive, replay, end } = projections(session);
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
  context.setDefaultTimeout(7500);
  const [name, value] = session.seats[side].cookie.split("=");
  await context.addCookies([{ name, value, url: session.origin }]);
  const errors = [];
  let version = 100, snapshot = { ...(side === "jp" ? jpLive : live), version };
  context.on("weberror", e => errors.push(e.error().message));
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== session.origin || request.method() !== "GET") {
      errors.push(request.method() + " " + url.pathname);
      return route.abort();
    }
    if (url.pathname === session.api + "/estado") return route.fulfill({ json: snapshot });
    if (url.pathname === session.api + "/repeticion" && side === "us") return route.fulfill({ json: replay });
    if (url.pathname !== "/pilot/game.js" || side === "jp") return route.continue();
    const response = await route.fetch();
    return route.fulfill({ response, body: observe(await response.text()) });
  });
  const page = await context.newPage();
  const el = id => page.locator("#" + id);
  const map = el("map"), dialog = el("stack-picker");
  const controls = page.locator("#map-stacks button"), members = page.locator("#stack-members button");
  const row = id => page.locator('#fleet button[data-key="' + id + '"]');
  const activate = locator => touch ? locator.tap() : locator.click();
  const iconLevel = 5, compactLevel = 6, detailLevel = touch ? 9 : 8;
  async function stepZoom(from, to) {
    const button = el(to > from ? "zoom-in" : "zoom-out");
    for (let step = 0; step < Math.abs(to - from); step++) await activate(button);
  }
  const focus = locator => locator.evaluate(n => n === document.activeElement);
  const capture = async (label, target = page.locator(".map-shell")) => {
    if (output) await target.screenshot({ scale: "css", path: path.join(output, width + "-" + label + ".png") });
    assert.deepEqual(errors, []);
  };
  async function read(frame = null) {
    await page.waitForFunction(({ version, frame }) =>
      window.g02?.version === version && window.g02.frame === frame, { version, frame });
    return { ...await page.evaluate(sample), map: await page.evaluate(() => window.g02) };
  }
  async function project(groups, customize) {
    snapshot = structuredClone(live);
    snapshot.version = ++version;
    snapshot.game.operationalGroups = groups;
    customize?.(snapshot);
    await page.waitForFunction(v => window.g02?.version === v, version);
  }
  async function pickMap(id, footer = false) {
    await page.waitForFunction(id => window.g02.marks.some(s => s.id === id && s.bounds), id);
    const box = await page.evaluate(id => window.g02.marks.find(s => s.id === id).bounds, id);
    const position = { x: box.x + box.width / 2, y: box.y + box.height - (footer ? 15 : box.height / 2) };
    if (touch) await map.tap({ position }); else await map.click({ position });
  }
  async function stacked(label, id, assignment, frame = null) {
    const view = await read(frame);
    checkLayout(view);
    assert.deepEqual(view.selected, [id]);
    assert.deepEqual(view.map.marks.filter(m => m.ids).map(m => [m.id, m.ids]), [[id, pair.memberIds]]);
    assert.equal(await controls.count(), 1);
    const card = view.cards.find(c => c.id === id);
    const other = view.map.marks.find(m => m.id === second);
    assert.ok(other.bounds && !other.ids);
    assert.deepEqual(other.p, view.map.marks.find(m => m.id === id).p);
    for (const mark of [id, second]) {
      const { world } = view.map.guides.find(g => g.id === mark);
      assert.ok(Math.hypot(world.x - pos.x, world.y - pos.y) < 1e-8, "Guide left the projected flight position");
    }
    const [badge] = view.map.badges;
    assert.equal(badge.text, "2 units");
    assert.ok(badge.left > card.bounds.x && badge.right < card.bounds.x + card.bounds.width);
    assert.ok(badge.center > card.y + card.height + 8 && badge.center < card.bounds.y + card.bounds.height - 8);
    assert.equal(badge.ink, "#ffffff");
    assert.equal(card.face, session.profile.face.toLowerCase());
    assert.equal(card.silhouette, session.profile.ink.toLowerCase());
    assert.equal(view.wildcat, session.silhouette);
    assert.ok(card.shape.count >= (card.height === 62 ? 80 : 300));
    const [title, fraction] = card.lines;
    assert.deepEqual(card.lines.map(l => l.text), ["VF-3", id === child ? "2/2" : "1/2", assignment]);
    assert.equal(fraction.align, "right");
    assert.equal(fraction.y, title.y);
    assert.ok(fraction.left - title.right >= 3 && fraction.top >= card.y + 4);
    assert.ok(card.lines.every(line => line.horizontal && line.pixels >= 25));
    assert.match(view.detail, /Origin: Yorktown/);
    observations.push({ width, label, zoom: view.zoom, frame, selected: view.selected, card, badge, map: view.map });
    await capture(label);
    return card;
  }
  async function open(id, keyboard = false) {
    if (keyboard) {
      await map.focus();
      await page.keyboard.press("Tab");
      assert.ok(await focus(controls));
      assert.match(await controls.getAttribute("aria-label"), /View stack of 2 units.*VF-3/);
      await capture("focus");
      await page.keyboard.press("Enter");
    } else await pickMap(id, true);
    await dialog.waitFor();
    assert.deepEqual(await members.evaluateAll(nodes => nodes.map(n => n.dataset.key)), pair.memberIds);
    assert.ok(await focus(members.nth(id === first ? 0 : 1)));
  }
  try {
    await page.goto(session.url);
    await el("game-area").waitFor();
    await el("language").selectOption("en");
    await activate(row(side === "jp" ? japan.memberIds[0] : first));
    await stepZoom(1, compactLevel);
    await activate(el("map-center"));
    if (side === "jp") {
      // Exercise the uninstrumented client with the other seat's cookie.
      assert.equal(await page.evaluate(() => typeof window.g02), "undefined");
      await controls.press("Enter");
      await dialog.waitFor();
      assert.deepEqual(await members.evaluateAll(nodes => nodes.map(n => n.dataset.key)), japan.memberIds);
      assert.doesNotMatch(await dialog.ariaSnapshot(), /VF-3|Yorktown|Wildcat/);
      assert.equal(await row(first).count(), 0);
      await activate(members.nth(1));
      assert.equal(await row(japan.memberIds[1]).getAttribute("aria-pressed"), "true");
      await capture("private-jp");
      return;
    }
    const ids = [first, child, second];
    const separate = async () => {
      const view = await read();
      checkLayout(view);
      assert.equal(await controls.count(), 0);
      assert.equal(view.map.badges.length, 0);
      for (const id of ids) assert.ok(view.marks.some(m => m.id === id && m.bounds), id);
    };
    await separate();
    await capture("no-field");
    if (!touch) {
      for (const invalid of [[], pair, [null, {}, 5, group(first), { side: "us", memberIds: "ab" }],
        [group(first, first)], [group(first, child, null)], [group(first, "missing")],
        [pair, group(second, child)], [pair, group(first, "missing")],
        [{ ...pair, side: "jp" }], [japan], [group(first, "yorktown")]]) {
        await project(invalid);
        await separate();
      }
      await project([pair], s => { s.game.flights[child].elements[0].pos = { ...pos, x: pos.x + 0.01 }; });
      await separate();
      await project([pair], s => { s.game.flights[child].counter.instanceId = first; });
      await separate();
    }
    await project([pair]);
    const compact = await stacked("compact", first, "Yorktown");
    assert.equal(compact.height, 62);
    await stepZoom(compactLevel, iconLevel);
    const icons = await read();
    assert.ok(icons.zoom < 3 && !icons.cards.length);
    assert.deepEqual(icons.selected, [first]);
    assert.equal(await controls.count(), 0);
    for (const id of ids) assert.ok(icons.marks.find(m => m.id === id)?.bounds);
    await capture("icons");
    await stepZoom(iconLevel, detailLevel);
    const detail = await stacked("detail", first, "Yorktown");
    assert.equal(detail.height, touch ? 100 : 108);
    await page.evaluate(require("axe-core").source);
    for (const [language, label] of Object.entries({
      es: "2 unidades", de: "2 Einheiten", "zh-CN": "2 个单位", "pt-BR": "2 unidades", en: "2 units"
    })) {
      await el("language").selectOption(language);
      assert.equal((await read()).map.badges[0].text, label);
      await open(first, !touch && language === "en");
      assert.ok((await el("stack-title").innerText()).includes(label));
      assert.ok(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth &&
        [...d.querySelectorAll("button")].every(e => e.offsetHeight >= 44 && e.scrollWidth <= e.clientWidth)));
      assert.ok(await el("stack-close").evaluate(n => n.offsetHeight <= 48));
      if (language === "es" || language === "en") await capture("picker-" + language, dialog);
      if (language === "en") {
        assert.match(await members.nth(1).ariaSnapshot(), /Part 2 of 2.*Assignment: Midway.*6\/6 aircraft/);
        const violations = await page.evaluate(async () =>
          (await axe.run(document.getElementById("stack-picker"))).violations.map(v => v.id));
        assert.deepEqual(violations, []);
      }
      if (touch) await activate(el("stack-close")); else await page.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      assert.equal(await members.count(), 0);
      assert.ok(await focus(controls));
    }
    // Even an armed escort action and multiple selection cannot turn a
    // stack click into an order or select a whole group.
    await el("multi").check();
    await activate(page.locator('#actions [data-key="escort"]'));
    await page.waitForFunction(() => window.g02.mode === "escort");
    await open(first, !touch);
    if (touch) await activate(members.nth(1));
    else {
      await page.keyboard.press("ArrowDown");
      assert.ok(await focus(members.nth(1)));
      await page.keyboard.press("Enter");
    }
    await dialog.waitFor({ state: "hidden" });
    assert.ok(await focus(controls));
    await row(child).waitFor();
    const selected = await stacked("selected", child, "Midway");
    assert.equal(await page.evaluate(() => window.g02.mode), null);
    await activate(el("map-contrast"));
    assert.deepEqual(await stacked("contrast", child, "Midway"), selected);
    await activate(el("map-contrast"));
    await el("multi").uncheck();
    await stepZoom(detailLevel, iconLevel);
    const zoomedOut = await read();
    assert.deepEqual(zoomedOut.selected, [child]);
    assert.equal(zoomedOut.cards.length, 0);
    await stepZoom(iconLevel, detailLevel);
    assert.deepEqual(await stacked("restored", child, "Midway"), selected);
    await pickMap(second);
    await page.waitForFunction(id => window.t06f().selected[0] === id, second);
    await pickMap(first);
    await dialog.waitFor();
    await activate(members.first());
    await stacked("pointer", first, "Yorktown");

    await open(first);
    await project([pair], s => { s.game.flights[child].count--; });
    await members.nth(1).filter({ hasText: "5/6 aircraft" }).waitFor();
    assert.ok(await focus(members.first()));
    await project([group(first, second, child)]);
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await members.count(), 0);
    assert.ok(await focus(map));
    assert.equal((await read()).map.badges[0].text, "3 units");
    await capture("three");
    await pickMap(first);
    await dialog.waitFor();
    assert.equal(await members.count(), 3);
    await project([group(first, second, child)], s => { s.epoch += "-new"; });
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await members.count(), 0);

    // Force a viewport that cannot hold the full target. Keep the roster
    // and ordinary symbols usable instead of clipping the stack.
    await map.evaluate(n => { n.style.width = "76px"; n.style.height = "70px"; });
    await page.waitForFunction(() => window.t06f().width === 76);
    assert.equal(await controls.count(), 0);
    await activate(row(child));
    assert.deepEqual((await read()).selected, [child]);
    await map.evaluate(n => { n.style.width = ""; n.style.height = ""; });
    await controls.waitFor();

    snapshot = { ...end, version: ++version };
    await el("replay-toggle").waitFor();
    await activate(el("replay-toggle"));
    const track = el("replay-position");
    await track.waitFor();
    await pickMap(first);
    await dialog.waitFor();
    await activate(members.nth(1));
    await stacked("replay", child, "Midway", 0);
    await open(child);
    // Simulate the player's scrub while the picker is up, as playback can
    // advance the frame underneath a modal even when input is trapped.
    await track.evaluate(n => { n.value = "1"; n.dispatchEvent(new Event("input")); });
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await members.count(), 0);
    await stacked("same-time", child, "Yorktown", 1);
    await track.press("ArrowRight");
    assert.deepEqual((await read(2)).selected, []);
    assert.equal(await controls.count(), 0);
    await track.press("Home");
    await open(first);
    const perspective = el("replay-view");
    await perspective.evaluate(n => { n.value = "jp"; n.dispatchEvent(new Event("change")); });
    await dialog.waitFor({ state: "hidden" });
    assert.equal(await row(first).count(), 0);
    assert.equal(await members.count(), 0);
    assert.doesNotMatch(await controls.getAttribute("aria-label"), /VF-3|Yorktown/);
    await pickMap(japan.memberIds[0]);
    await dialog.waitFor();
    assert.deepEqual(await members.evaluateAll(nodes => nodes.map(n => n.dataset.key)), japan.memberIds);
    await activate(members.nth(1));
    const japanese = await read(0);
    assert.deepEqual(japanese.selected, [japan.memberIds[1]]);
    assert.ok(!japanese.map.marks.some(m => ids.includes(m.id)));
    assert.equal(await el("actions").innerHTML(), "");
    await capture("jp");
    await perspective.selectOption("all");
    const both = await read(0);
    assert.deepEqual(both.selected, []);
    assert.equal(await controls.count(), 2);
    checkLayout(both);
    await capture("all");
    await perspective.selectOption("us");
    assert.equal(await controls.count(), 1);
    assert.equal(await el("actions").innerHTML(), "");
    await activate(el("replay-toggle"));
    assert.equal(await controls.count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
    assert.deepEqual(errors, []);
  }
}

test("G02 selects one projected Midway stack member without orders in play and replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const session = await setup(t, { legacyPresentation: true });
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const observations = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[320, 740], [390, 844], [1440, 900]]) {
      await t.test(String(width), () => exercise(browser, session, width, height, observations));
    }
    await t.test("Japanese private view", () => exercise(browser, session, 1440, 900, observations, "jp"));
    if (output) fs.writeFileSync(path.join(output, "observations.json"),
      JSON.stringify({ browser: browser.version(), sha256: session.sha256, observations }, null, 2));
  });
