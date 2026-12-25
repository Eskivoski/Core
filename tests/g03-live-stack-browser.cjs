"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const { test } = require("node:test");
const { openRoom, attack, pair } = require("./fixtures/g01/midway.cjs");
const { observeChart } = require("./fixtures/g03/chart.cjs");

const minute = 7;
const groups = [{ side: "jp", memberIds: pair }];
const screens = [[1440, 900], [390, 844], [320, 740]];
const output = process.env.G03_OUTPUT;
const designation = "D3A";
const countLabel = "2 units";

function assertCoincidentPair(flights, position) {
  assert.deepEqual(flights.map(f => f.counter.instanceId), pair);
  assert.deepEqual(flights.map(f => f.counter.designation), [designation, designation]);
  const [first, second] = flights.map(position);
  assert.ok(Number.isFinite(first?.x) && Number.isFinite(first?.y));
  assert.deepEqual(second, first);
}

function assertLivePair(state, expectedGroups) {
  assert.equal(state.game.time, minute);
  assert.equal(state.paused, true);
  assert.deepEqual(state.game.operationalGroups, expectedGroups);
  assertCoincidentPair(pair.map(id => state.game.flights[id]), flight => flight.elements[0].pos);
}

async function visit(browser, room, screen, cookie, inspect) {
  const [width, height] = screen;
  const mobile = width < 600;
  const { origin } = room.server;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: mobile,
    isMobile: mobile, locale: "en-US", serviceWorkers: "block" });
  const errors = [], orders = [];
  try {
    context.setDefaultTimeout(7500);
    context.on("weberror", error => errors.push(error.error().message));
    context.on("request", request => {
      if (new URL(request.url()).pathname === room.api + "/orden") orders.push(request.method());
    });
    // Keep the browser loopback-only while passing local requests through.
    await context.route(url => url.origin !== origin, route => route.abort());
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, url: origin }]);
    await context.addInitScript(observeChart);
    const page = await context.newPage();
    const matchEndpoint = (...paths) => response => paths.some(p => new URL(response.url()).pathname === room.api + p);
    const entering = page.waitForResponse(matchEndpoint("/estado", "/entrar"));
    await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
    const response = await entering;
    assert.ok(response.ok(), "The browser joined the room through Core");
    const state = await response.json();
    await page.locator("#game-area").waitFor();
    await inspect({ page, state, mobile, matchEndpoint });
    const after = await room.view(cookie);
    assert.equal(after.revision, state.revision);
    assert.equal(after.version, state.version);
    assert.deepEqual(after.game, state.game);
  } finally {
    await context.close();
    assert.deepEqual(orders, [], "Map inspection must never request /orden");
    assert.deepEqual(errors, [], "No uncaught errors in the browser");
  }
}

async function assertVisualPair(page, state, perspective, focus, visible) {
  const levels = await page.evaluate(({ state, perspective, focus }) => {
    const { width, height } = document.querySelector("#map");
    const { createMapViewport, midwayVisualGroups } = EskivoskiInterface;
    const viewport = createMapViewport({ width, height }, Midway.MAP);
    // Keep the native fixture position on screen at all nine zoom stops.
    viewport.camera.x = Midway.MAP.width / 2 - focus.x;
    viewport.camera.y = Midway.MAP.height / 2 - focus.y;
    const sample = () => midwayVisualGroups(state, { perspective, projection: viewport.projection(), width, height });
    const results = [sample()];
    for (let level = 2; level <= 9; level++) viewport.zoomByStep(1, () => {}, () => results.push(sample()));
    return results;
  }, { state, perspective, focus });
  assert.equal(levels.length, 9);
  for (const groups of levels) {
    const ids = groups.flatMap(group => group.memberIds);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(groups.every(group => group.side === perspective));
    if (visible) {
      const match = groups.filter(group => pair.every(id => group.memberIds.includes(id)));
      assert.equal(match.length, 1);
      assert.equal(match[0].family, "air");
    } else {
      assert.ok(pair.every(id => !ids.includes(id)));
    }
  }
}

function chart(page) {
  const el = id => page.locator("#" + id);
  const map = el("map");
  const stack = page.locator("#map-stacks button");
  const members = page.locator("#stack-members button");
  const picker = el("stack-picker");
  const row = id => page.locator(`#fleet .flight-button[data-key="${id}"]`);
  const selected = () => page.locator('#fleet .flight-button[aria-pressed="true"]')
    .evaluateAll(rows => rows.map(button => button.dataset.key));
  const read = () => page.evaluate(() => window.g03Chart);
  const center = () => el("map-center").press("Enter");
  async function select(id) {
    const expand = page.locator('#fleet [data-key="expand-akagi"]');
    if (await expand.getAttribute("aria-expanded") === "false") await expand.press("Enter");
    await row(id).press("Enter");
    assert.deepEqual(await selected(), [id]);
  }
  async function zoom(steps) {
    for (let i = 0; i < steps; i++) await el("zoom-in").press("Enter");
  }
  return { el, map, stack, members, picker, row, selected, read, center, select, zoom };
}

function faces(paint) {
  return paint.labels.filter(label => label.text === designation && label.font.startsWith("bold "));
}

async function snap(target, name) {
  if (output) await target.screenshot({ scale: "css", path: path.join(output, name + ".png") });
}

async function assertStack({ map, stack, read }) {
  await stack.waitFor();
  assert.equal(await stack.count(), 1);
  assert.match(await stack.getAttribute("aria-label"), /View stack of 2 units.*Japan.*D3A/);
  const [box, bounds] = await Promise.all([stack.boundingBox(), map.boundingBox()]);
  const x = box.x - bounds.x, y = box.y - bounds.y;
  assert.ok(x >= 0 && y >= 0 && x + box.width <= bounds.width + 1 && y + box.height <= bounds.height + 1,
    "The full accessible stack target fits inside the map");
  const paint = await read();
  assert.equal(faces(paint).length, 1);
  const badges = paint.labels.filter(label => label.text === countLabel);
  assert.equal(badges.length, 1);
  assert.equal(badges[0].ink, "#ffffff");
  return { x: x + box.width / 2, y: y + box.height - 12 };
}

async function inspectStack({ page, mobile }, ui, name, input) {
  const { map, stack, members, picker, selected } = ui;
  const position = await assertStack(ui);
  if (mobile) await map.tap({ position });
  else if (input === "pointer") await map.click({ position });
  else {
    await map.focus();
    await page.keyboard.press("Tab");
    assert.ok(await stack.evaluate(button => button === document.activeElement));
    await page.keyboard.press("Enter");
  }
  await picker.waitFor();
  assert.deepEqual(await members.evaluateAll(buttons => buttons.map(button => button.dataset.key)), pair);
  assert.deepEqual(await members.locator(".unit-counter b").allTextContents(), [designation, designation]);
  assert.deepEqual(await members.locator(".unit-counter").evaluateAll(nodes => nodes.map(n => n.offsetWidth)), [46, 46]);
  assert.deepEqual(await members.evaluateAll(buttons => buttons.filter(b => b.ariaPressed === "true")
    .map(button => button.dataset.key)), await selected());
  assert.ok(await picker.evaluate(dialog => {
    const bounds = dialog.getBoundingClientRect();
    return bounds.left >= 0 && bounds.right <= innerWidth && dialog.scrollWidth <= dialog.clientWidth + 1;
  }), "The picker fits without horizontal scrolling");
  await snap(picker, name);
}

async function exerciseStack(browserPage, name) {
  const { page, mobile } = browserPage;
  const ui = chart(page);
  const { el, map, stack, picker, members, read, selected, select, zoom, center } = ui;
  await select(pair[0]);
  assert.match(await el("map-view").textContent(), /Map overview/);
  assert.equal(await stack.count(), 0);
  assert.equal(faces(await read()).length, 0);
  await snap(map, name + "-icons");
  await zoom(3);
  assert.equal(await stack.count(), 0);
  assert.equal(faces(await read()).length, 0);
  await zoom(3);
  await center();
  assert.match(await el("map-view").textContent(), /Zoom/);
  await inspectStack(browserPage, ui, name + "-picker", "keyboard");
  if (mobile) await members.nth(1).tap();
  else {
    await page.keyboard.press("ArrowDown");
    assert.ok(await members.nth(1).evaluate(button => button === document.activeElement));
    await page.keyboard.press("Enter");
  }
  await picker.waitFor({ state: "hidden" });
  assert.deepEqual(await selected(), [pair[1]]);
  const normal = await read();
  await snap(map, name + "-selected");
  await el("map-contrast").click();
  assert.equal(await el("map-contrast").getAttribute("aria-pressed"), "true");
  const contrast = await read();
  assert.notEqual(contrast.background, normal.background, "Contrast changes the canvas palette");
  await snap(map, name + "-contrast");
  await inspectStack(browserPage, ui, name + "-contrast-picker", "pointer");
  await page.keyboard.press("Escape");
  await picker.waitFor({ state: "hidden" });
  assert.deepEqual(await selected(), [pair[1]]);
  await map.press("ArrowRight");
  assert.notDeepEqual(faces(await read()), faces(contrast), "Panning changes the projected counter position");
  await snap(map, name + "-panned");
  await center();
  await assertStack(ui);
  assert.deepEqual(await selected(), [pair[1]]);
  await el("zoom-reset").press("Enter");
  assert.equal(await stack.count(), 0);
  assert.equal(faces(await read()).length, 0);
  assert.deepEqual(await selected(), [pair[1]]);
  return ui;
}

async function exerciseOverlap({ page }, name, { zoom, select, center, stack, read, map, selected } = chart(page)) {
  await select(pair[0]);
  await zoom(6);
  await center();
  assert.equal(await stack.count(), 0, "Coincidence alone does not grant stack membership");
  const paint = await read();
  assert.ok(!paint.labels.some(label => label.text === countLabel));
  const cards = faces(paint);
  assert.equal(cards.length, pair.length, "Both coincident flights retain individual counter faces");
  const guides = cards.map(card => paint.lines.find(([, to]) =>
    Math.abs(to.x - card.x) < 2 && to.y > card.y && to.y < card.y + 44));
  assert.ok(guides.every(Boolean), "Each displaced counter has a guide");
  assert.deepEqual(guides[0][0], guides[1][0], "Both guides start at the shared world anchor");
  // Selecting a flight can change layout priority. Discover the two IDs
  // from real hits, then look for the other ID using the updated positions.
  await map.click({ position: cards[0] });
  const [first] = await selected();
  assert.ok(pair.includes(first));
  assert.equal((await selected()).length, 1);
  const other = pair.find(id => id !== first);
  for (const card of faces(await read())) {
    await map.click({ position: card });
    if ((await selected())[0] === other) break;
  }
  assert.deepEqual(await selected(), [other]);
  await snap(map, name);
}

async function openReplay({ page, matchEndpoint }, index) {
  const loading = page.waitForResponse(matchEndpoint("/repeticion"));
  await page.locator("#replay-toggle").click();
  const response = await loading;
  assert.ok(response.ok());
  const track = page.locator("#replay-position");
  await track.waitFor();
  await track.press("Home");
  for (let i = 0; i < index; i++) await track.press("ArrowRight");
  assert.equal(Number(await track.inputValue()), index);
  assert.equal(await page.locator("#replay-time").textContent(), "04:37:00");
}

test("G03 inspects authentic Midway stacks in a private room and recovered replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const room = await openRoom(t, { legacyPresentation: true });
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    t.diagnostic("Chrome " + browser.version());
    if (output) await fs.mkdir(output, { recursive: true });

    const live = await room.advance(minute);
    assertLivePair(live, groups);
    await room.restart();
    assert.deepEqual((await room.view()).game, live.game);
    for (const screen of screens) {
      await t.test(`recovered live room at ${screen[0]} px`, () => visit(browser, room, screen, room.jp, async view => {
        assertLivePair(view.state, groups);
        await assertVisualPair(view.page, view.state.game, "jp", live.game.flights[pair[0]].elements[0].pos, true);
        await exerciseStack(view, "live-" + screen[0]);
      }));
    }

    await t.test("live opponent and outsider cannot see the Japanese stack", async () => {
      const outsider = await room.server.login("other");
      await room.view(outsider, 401);
      await room.replay(outsider, 401);
      await room.replay(room.jp, 403);
      await room.replay(room.us, 403);
      await visit(browser, room, screens[0], room.us, async ({ page, state }) => {
        assert.deepEqual(state.game.operationalGroups, []);
        await assertVisualPair(page, state.game, "us", live.game.flights[pair[0]].elements[0].pos, false);
        assert.ok(pair.every(id => !JSON.stringify(state.game).includes(id)));
        const { stack, members, row, zoom } = chart(page);
        await zoom(6);
        assert.equal(await stack.count(), 0);
        assert.equal(await members.count(), 0);
        for (const id of pair) assert.equal(await row(id).count(), 0);
      });
    });

    await t.test("disabling grouping keeps both counters individually selectable", async () => {
      await room.restart(false);
      await visit(browser, room, screens[0], room.jp, async view => {
        assertLivePair(view.state, undefined);
        await exerciseOverlap(view, "live-grouping-off");
      });
    });
    await room.restart(true);
    assertLivePair(await room.view(), groups);

    await room.resume();
    await room.act(room.jp, attack([pair[0]]));
    await t.test("distinct orders yield separate counters at the same live position", () =>
      visit(browser, room, screens[0], room.jp, async view => {
        assertLivePair(view.state, []);
        await assertVisualPair(view.page, view.state.game, "jp", live.game.flights[pair[0]].elements[0].pos, true);
        await exerciseOverlap(view, "live-separate-waves");
      }));
    // An organization decision takes a snapshot while the clock is paused.
    // Preserve the ungrouped Japanese pair in another real frame at minute 7.
    await room.act(room.us, { kind: "organization", action: "split", from: "yorktown-wildcat-1", count: 2 });
    await room.advance();
    await room.restart();
    const { frames } = await room.replay();
    const grouped = frames.findIndex(frame => frame.time === minute && frame.operationalGroups?.length);
    const independent = frames.findIndex((frame, i) => i > grouped && frame.time === minute && !frame.operationalGroups?.length);
    assert.ok(grouped >= 0 && independent > grouped, "Recovered replay keeps both decisions at minute 7");
    assert.deepEqual(frames[grouped].operationalGroups, groups);
    for (const index of [grouped, independent]) {
      assertCoincidentPair(pair.map(id => frames[index].flights.find(f => f.id === id)), flight => flight.pos);
    }

    for (const screen of screens) {
      const name = "replay-" + screen[0];
      await t.test(`recovered replay at ${screen[0]} px`, t => visit(browser, room, screen, room.jp, async view => {
        assert.equal(view.state.game.phase, "end");
        await openReplay(view, grouped);
        const frame = frames[grouped];
        const focus = frame.flights.find(f => f.id === pair[0]).pos;
        await assertVisualPair(view.page, frame, "jp", focus, true);
        await assertVisualPair(view.page, frame, "us", focus, false);
        const ui = await exerciseStack(view, name);
        const { el, stack, members, row, selected, select, zoom, center } = ui;
        await zoom(6);
        await center();
        await assertStack(ui);
        await el("replay-view").selectOption("us");
        await stack.waitFor({ state: "detached" });
        assert.match(await el("map-view").textContent(), /Replay.*United States/);
        assert.equal(await members.count(), 0);
        for (const id of pair) assert.equal(await row(id).count(), 0);
        await el("replay-view").selectOption("jp");
        assert.deepEqual(await selected(), []);
        t.diagnostic(await stack.count() ? "Stack visible on return" : "Stack needs reframing on return");
        await snap(ui.map, name + "-before-recentering");
        // The narrow chart can need an explicit selection and recenter.
        // Once framed, the picker must still list and select the exact IDs.
        await select(pair[0]);
        await center();
        await inspectStack(view, ui, name + "-returned-to-japan", "pointer");
        if (view.mobile) await members.nth(1).tap(); else await members.nth(1).click();
        assert.deepEqual(await selected(), [pair[1]]);
        assert.equal(await el("actions").innerHTML(), "");
      }));
    }

    await t.test("same-minute replay frame with distinct orders draws separate counters", () =>
      visit(browser, room, screens[0], room.jp, async view => {
        await openReplay(view, independent);
        const frame = frames[independent];
        await assertVisualPair(view.page, frame, "jp", frame.flights.find(f => f.id === pair[0]).pos, true);
        await exerciseOverlap(view, "replay-separate-waves");
      }));
    await t.test("disabling grouping hides the recorded stack in replay", async () => {
      await room.restart(false);
      const { frames: disabledFrames } = await room.replay();
      assert.equal(disabledFrames[grouped].time, minute);
      assert.equal(disabledFrames[grouped].operationalGroups, undefined);
      await visit(browser, room, screens[0], room.jp, async view => {
        await openReplay(view, grouped);
        const frame = disabledFrames[grouped];
        const focus = frame.flights.find(f => f.id === pair[0]).pos;
        await assertVisualPair(view.page, frame, "jp", focus, true);
        await assertVisualPair(view.page, frame, "us", focus, false);
        await exerciseOverlap(view, "replay-grouping-off");
      });
    });
  });
