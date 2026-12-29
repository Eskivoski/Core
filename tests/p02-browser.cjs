"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { exercise, seats } = require("./p02-room.cjs");
const { completedReplay } = require("../interface/web/v07/replay.js");
const { bases, midway, synthetic } = require("./scenario-fixture.cjs");

const sides = Object.keys(seats);
const other = side => side === "us" ? "jp" : "us";
// Fixed checkpoints for the two fixture timelines. At low cruise, six
// minutes of fuel at the 1.1 burn rate runs out on the 5.5-minute tick.
const reportTimes = {
  1: { fuelLoss: 6, deckHit: { us: 51, jp: 45 } },
  3: { fuelLoss: 5.5, deckHit: { us: 47.5, jp: 47.5 } }
};
function checkProjection(game, side) {
  const rival = seats[other(side)];
  assert.equal(game.human, side);
  assert.deepEqual(Object.keys(game.events), [side]);
  assert.deepEqual(Object.keys(game.intel), [side]);
  assert.ok(Object.values(game.flights).every(g => g.side === side));
  assert.ok(Object.values(game.bases).every(b => b.side === side || b.id === "midway"));
  if (side === "jp") assert.equal(game.bases.midway.installations, undefined);
  else assert.equal(game.midwayIntel, null);
  const contacts = Object.values(game.intel[side]);
  for (const c of contacts) {
    assert.match(c.id, /^c-[a-f0-9]{32}$/);
    if (c.airGroup) assert.match(c.airGroup, /^c-[a-f0-9]{32}$/);
    assert.ok(c.seen <= game.time && (c.assessedAt == null || c.assessedAt <= game.time));
  }
  assert.doesNotMatch(JSON.stringify(game), /"capabilities"|"deployment"|"audit"|"reports"/);
  if (game.phase === "play") {
    assert.deepEqual(game.replayLosses, []);
    assert.ok(!JSON.stringify(game).includes(rival.flight));
    assert.ok(!JSON.stringify(game.events).includes(side === "us" ? "D4Y1-C" : "Avenger"));
  }
  return contacts;
}

async function enter(page, room, side) {
  const [name, value] = room.cookies[side].split("=");
  await page.context().addCookies([{ name, value, url: room.server.origin }]);
  await page.goto(room.url());
  await page.locator("#game-area").waitFor();
  await page.locator("#language").selectOption("en");
}

test("P02 keeps Midway contacts and reports within the seat and replay time", async t => {
  const room = await exercise(t);
  const expected = reportTimes[room.rulesVersion];
  assert.ok(expected, "P02 needs a reviewed report timeline for this rules version");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  t.diagnostic("Chrome " + browser.version());
  const pages = {}, live = { us: {}, jp: {} }, errors = [], writes = [];
  for (const side of sides) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = pages[side] = await context.newPage();
    context.setDefaultTimeout(10000);
    page.setDefaultTimeout(10000);
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => { if (r.method() !== "GET") writes.push(new URL(r.url()).pathname); });
  }

  for (const minute of [0, 1, 3, 6, 12.25, 12.5, 34, 55, room.limit]) {
    for (const page of Object.values(pages)) await page.goto("about:blank");
    await room.advance(minute);
    t.diagnostic("Re-entering at minute " + minute);
    for (const side of sides) {
      const page = pages[side];
      const state = await room.view(side);
      const { game } = state;
      assert.equal(game.time, minute);
      await enter(page, room, side);
      if (minute === room.limit) {
        assert.equal(game.phase, "end");
        checkProjection(game, side);
        const losses = game.replayLosses.filter(e => e.key === "evFlightDestroyed");
        assert.deepEqual(losses.map(e => e.side).sort(), sides.slice().sort());
        assert.deepEqual(losses.map(e => e.time), [expected.fuelLoss, expected.fuelLoss]);
        const { data } = await room.server.request(room.api + "/repeticion", room.cookies[side]);
        await review(page, side, live, data.frames);
        if (side === "us") await checkViewerRoutes(page, room, completedReplay(data, state));
        await checkLog(page, game, side);
      } else {
        const denied = await room.server.request(room.api + "/repeticion", room.cookies[side], undefined, 403);
        assert.deepEqual(denied.data, { error: "unfinished" });
        live[side][minute] = game;
        await inspectLive(page, side, game, live[side], expected);
        if (minute === 6) {
          await page.reload();
          await page.locator("#game-area").waitFor();
          await checkLog(page, game, side);
          assert.deepEqual((await room.view(side)).game, game);
        }
      }
      assert.deepEqual(errors, []);
      assert.deepEqual(writes, [], "Inspection must never submit a command");
    }
    if (minute === 6) {
      for (const side of sides) {
        const rival = other(side);
        const [last] = Object.values(live[side][minute].intel[side]);
        assert.notDeepEqual(last.pos, live[rival][minute].bases[seats[rival].carrier].pos);
        const [foreignKey] = Object.keys(live[rival][minute].intel[rival]);
        const ids = [side === "us" ? "enterprise-sbd-1" : "kaga-val-1"];
        for (const target of [seats[rival].carrier, foreignKey]) {
          await room.command(side, { kind: "order", ids, order: { kind: "attack", target } }, 422);
        }
        assert.deepEqual((await room.view(side)).game, live[side][minute]);
      }
    }
    if (minute === 0) {
      const publicConfig = await room.server.request("/pilot/midway-configuration.js");
      const privateKeys = /capabilities|deployment|midway-avenger-1|soryu-d4y-1/i;
      assert.doesNotMatch(publicConfig.data, privateKeys);
      for (const side of sides) {
        const config = await room.server.request(room.api + "/midway-configuration.js", room.cookies[side]);
        assert.doesNotMatch(config.data, privateKeys);
        const forbidden = { kind: "course", ids: [seats[other(side)].carrier], route: [] };
        await room.command(side, forbidden, 422);
        assert.deepEqual((await room.view(other(side))).game, live[other(side)][0]);
      }
    }
    if (minute === 1) {
      // A real version change delivers fresh objects for the same reports.
      await room.command("jp", { kind: "pause", paused: true });
      for (const side of sides) {
        const page = pages[side];
        await page.locator("#pause").filter({ hasText: side === "us" ? "Accept resume" : "Withdraw request" }).waitFor();
        assert.ok(await page.locator("#urgent-report").isHidden());
      }
      await room.command("jp", { kind: "pause", paused: true });
    }
  }
});

async function inspectLive(page, side, game, saved, expected) {
  const { time } = game;
  const mine = seats[side], rival = seats[other(side)];
  const contacts = checkProjection(game, side);
  await checkLog(page, game, side);
  await page.locator("#tab-contacts").press("Enter");
  if (time === 0) {
    assert.deepEqual(contacts, []);
    assert.ok(!JSON.stringify(game).toLowerCase().includes(rival.carrier));
    assert.equal(game.flights[mine.flight].state, "air");
    assert.equal(await page.locator("#contacts .contact").count(), 0);
    return;
  }
  const ship = contacts.find(c => c.kind === "naval" && (c.label === rival.name || time === 1));
  assert.ok(ship);
  const row = page.locator('#contacts [data-unit="' + ship.id + '"]');
  if (time === 34) {
    assert.ok(game.events[side].some(event => event.key === "evShipSighted"));
    assert.equal(await row.count(), 0);
  } else {
    await row.press("Enter");
    assert.equal(await row.getAttribute("aria-pressed"), "true");
  }
  if (time === 1) {
    const alert = game.events[side].find(e => e.key === "evNoBase");
    assert.deepEqual([alert?.time, alert?.unit], [0.25, mine.flight]);
    assert.equal(ship.label, undefined);
    assert.equal(ship.unitType, undefined);
    assert.equal(ship.damage, undefined);
    await page.locator("#dismiss-urgent").press("Enter");
    assert.ok(await page.locator("#urgent-report").isHidden());
    return;
  }
  assert.equal(ship.id, Object.keys(saved[1].intel[side])[0]);
  if (time === 3) {
    assert.ok(ship.live);
    assert.equal(ship.assessedAt, 3);
    return;
  }
  assert.equal(ship.live, false);
  const group = game.flights[mine.flight];
  assert.deepEqual(Object.values(game.flights).filter(g => g.type === mine.type).map(g => g.id), [mine.flight]);
  assert.deepEqual([group.state, group.count, group.lostAt], ["lost", 0, expected.fuelLoss]);
  assert.deepEqual(game.events[side].filter(e => e.key === "evFuelLoss").map(e => e.time), [expected.fuelLoss]);
  if (time < 55) {
    assert.equal(ship.seen, 3.5);
    assert.equal(ship.assessedAt, ship.seen);
    assert.equal(ship.damage, "damageNone");
    if (time > 6) assert.deepEqual(ship, saved[6].intel[side][ship.id]);
    if (time === 34) {
      const radar = contacts.find(c => c.source === "radar");
      if (side === "us") {
        assert.ok(radar.live && !radar.label && !radar.unitType);
      } else assert.equal(radar, undefined);
    }
  } else {
    const hit = game.events[side].find(e => e.key === "evHitClosed");
    assert.deepEqual([hit?.time, hit?.unit], [expected.deckHit[side], mine.carrier]);
    assert.ok(ship.seen > 34 && ship.closed);
    assert.notDeepEqual(ship.pos, saved[6].intel[side][ship.id].pos);
  }
}

async function checkLog(page, game, side) {
  assert.equal(await page.locator("#pane-log").getAttribute("data-faction"), side);
  const stamps = await page.locator("#log li time").allTextContents();
  assert.deepEqual(stamps, game.events[side].map(event =>
    new Date((270 + event.time) * 60000).toISOString().slice(11, 16)));
}

async function review(host, owner, live, frames) {
  await host.locator("#replay-toggle").click();
  const page = host.frameLocator("#battle-review iframe");
  const timeline = page.locator("#replay-position");
  await timeline.waitFor();
  const view = page.locator("#replay-view");
  assert.equal(await view.inputValue(), owner);
  for (const side of [owner, other(owner)]) {
    const rival = seats[other(side)];
    await view.selectOption(side);
    await page.locator("#tab-contacts").press("Enter");
    for (const time of [55, 34, 6, 3, 1, 0]) {
      const index = frames.findIndex(f => f.time === time);
      assert.ok(index >= 0);
      await timeline.evaluate((slider, index) => {
        slider.value = index;
        slider.dispatchEvent(new Event("input", { bubbles: true }));
      }, index);
      const game = live[side][time];
      await checkLog(page, game, side);
      assert.ok(await page.locator("#urgent-report").isHidden());
      assert.ok(await page.locator("#actions").isHidden());
      assert.equal(await page.locator("#actions button:enabled").count(), 0);
      const list = page.locator("#contacts");
      if (time === 0) {
        assert.equal(await list.locator("button").count(), 0);
        continue;
      }
      const c = frames[index].contacts[side].find(c => c.id === rival.carrier);
      if (time === 34) {
        assert.equal(c, undefined);
        assert.equal(await list.locator("button").filter({ hasText: rival.name }).count(), 0);
        if (side === "us") assert.doesNotMatch(await list.innerHTML(), /akagi-val|D3A Val/i);
        continue;
      }
      const earlier = Object.values(game.intel[side]).find(item => item.kind === "naval" &&
        (time === 1 || item.label === rival.name));
      for (const key of ["label", "observedClass", "seen", "live", "pos", "assessedAt", "damage", "closed"]) {
        assert.deepEqual(c[key], earlier[key]);
      }
      if (time !== 1) assert.equal(await list.locator("button").filter({ hasText: rival.name }).count(), 1);
    }
  }
  await view.selectOption("all");
  assert.ok(await page.locator("#tab-contacts").isHidden());
  await timeline.press("End");
  await view.selectOption(owner);
  assert.equal(await page.locator("#log [data-tone=loss]").count(), 1);
  await timeline.press("Home");
  assert.equal(await timeline.inputValue(), "0");
  const initial = live[owner][0];
  await checkLog(page, initial, owner);
  assert.deepEqual(initial.events[owner].map(event => event.key), ["evStart"]);
  const rows = page.locator("#log li[data-tone]");
  assert.equal(await rows.count(), initial.events[owner].length);
  assert.deepEqual(await rows.evaluateAll(items => items.map(item => item.dataset.tone)), ["faction"]);
  assert.match(await rows.innerText(), /The search begins/);
  assert.equal(await page.locator("#log [data-tone=loss]").count(), 0);
  await host.locator("#close-review").click();
  assert.ok(await timeline.isHidden());
}

async function checkViewerRoutes(roomPage, room, recording) {
  const { origin } = room.server;
  const context = roomPage.context();
  const canonical = origin + bases[midway] + "/v07/review.html";
  const lobby = await context.newPage();
  const archive = { name: "e01.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(recording)) };
  const failed = [];
  context.on("response", r => {
    if (r.url().includes("midway-v07-assets/") && !r.ok() && r.status() !== 304) failed.push(r.status());
  });
  async function check(viewer) {
    await viewer.locator("#import-replay:enabled").waitFor();
    assert.equal(viewer.url(), canonical);
    assert.equal(await viewer.evaluate(() => typeof createMidwayRoomTransport), "undefined");
    assert.equal(await viewer.evaluate(() => window.opener), null);
    await viewer.setInputFiles("#replay-file", archive);
    await viewer.locator("#replay-position").waitFor();
    await viewer.click("#replay-last");
    assert.equal(await viewer.textContent("#replay-time"), "11:30:00");
    assert.equal(await viewer.locator("#actions button:enabled").count(), 0);
    const bad = { ...recording, scenario: { ...recording.scenario, id: synthetic } };
    await viewer.setInputFiles("#replay-file", { ...archive, buffer: Buffer.from(JSON.stringify(bad)) });
    await viewer.locator('[role="alert"]').filter({ hasText: /Invalid or unsupported replay/ }).waitFor();
    assert.equal(await viewer.textContent("#replay-time"), "11:30:00");
    await viewer.close();
  }
  async function open(source, selector) {
    const [viewer] = await Promise.all([context.waitForEvent("page"), source.click(selector)]);
    await check(viewer);
  }
  await open(roomPage, "#import-replay");
  for (const id of [midway, synthetic]) {
    await lobby.goto(origin + bases[id] + "/?scenarioId=" + id);
    await open(lobby, "#open-review");
  }
  await lobby.locator("#new-room button").click();
  await lobby.locator("#start").waitFor();
  for (const id of ["export-replay", "replay-toggle"]) {
    assert.ok(await lobby.locator("#" + id).isHidden());
    assert.ok(await lobby.locator("#" + id).isDisabled());
  }
  await open(lobby, "#import-replay");
  await lobby.close();
  const secondary = await context.newPage();
  await secondary.goto(origin + bases[synthetic] + "/v07/review.html");
  await check(secondary);
  assert.deepEqual(failed, []);
}
