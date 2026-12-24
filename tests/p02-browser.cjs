"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { exercise, seats } = require("./p02-room.cjs");

const sides = Object.keys(seats);
const other = side => side === "us" ? "jp" : "us";
// Fixed checkpoints for the two fixture timelines. At low cruise, six
// minutes of fuel at the 1.1 burn rate runs out on the 5.5-minute tick.
const reportTimes = {
  1: { fuelLoss: 6, deckHit: { us: 51, jp: 45 } },
  3: { fuelLoss: 5.5, deckHit: { us: 47.5, jp: 47.5 } }
};
const output = process.env.P02_OUTPUT;
async function shot(page, selector, name) {
  if (output) await page.locator(selector).screenshot({ path: path.join(output, name + ".png") });
}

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

async function checkGuide(page, expected) {
  const guide = page.locator("#aircraft-guide-list");
  const actions = page.locator("#actions");
  const before = await actions.innerHTML();
  await page.locator("#toggle-aircraft-guide").press("Enter");
  const list = await guide.innerHTML();
  assert.doesNotMatch(list, /capabilities|deployment|midway-avenger-1|soryu-d4y-1|data-key=/i);
  assert.equal(await guide.locator("[data-guide-type]").count(), 16);
  assert.equal(await guide.locator(".guide-ship").count(), 9);
  assert.equal(await guide.locator(".guide-ship button").count(), 0);
  const details = [];
  for (const { type, name } of Object.values(seats)) {
    assert.ok((await guide.locator(".guide-ship").allTextContents()).includes(name));
    const entry = guide.locator('[data-guide-type="' + type + '"]');
    await entry.click();
    details.push(await guide.innerHTML());
    const reference = await page.evaluate(type => {
      const { speed, fuel, service } = MidwayUnitConfiguration.types[type];
      const { tr } = MidwayText;
      return [tr("guideSpeed", speed), tr("guideEndurance", tr("minutes", fuel)), tr("guideService", tr("minutes", service))];
    }, type);
    assert.deepEqual(await guide.locator(".guide-detail > span").allTextContents(), reference);
    assert.equal(await guide.locator("button").count(), 1);
    await guide.locator("[data-guide-back]").press("Enter");
    assert.ok(await entry.evaluate(node => node === document.activeElement));
  }
  await page.locator("#toggle-aircraft-guide").click();
  assert.equal(await actions.innerHTML(), before, "Reference access changed the available actions");
  const snapshot = { list, details };
  if (expected) assert.deepEqual(snapshot, expected, "The guide changed with the room or perspective");
  return snapshot;
}

async function filter(page, tone) {
  const button = page.locator('#report-filters [data-tone="' + tone + '"]');
  await button.press("Enter");
  return button.getAttribute("aria-pressed");
}

async function checkFilters(page) {
  const log = page.locator("#log");
  const initial = await log.innerHTML();
  await page.locator("#toggle-report-filters").click();
  for (const tone of ["notice", "loss", "result", "faction"]) {
    const rows = await log.locator('[data-tone="' + tone + '"]').allTextContents();
    assert.equal(await filter(page, tone), "true");
    assert.deepEqual(await log.locator("li").allTextContents(), rows.length ? rows : ["No reports of this type."]);
    assert.equal(await page.locator("#urgent-report").isVisible(), tone === "faction");
    assert.equal(await filter(page, tone), "false");
    assert.equal(await log.innerHTML(), initial);
  }
  await page.locator("#toggle-report-filters").click();
}

// Compare every rendered row with the seat's live HTTP response. The replay
// adds the side label and reads a separate time-ordered journal.
async function checkLog(page, events, side, replay = false) {
  const expected = await page.evaluate(({ events, side, replay }) => events.map(item => {
    const date = new Date((270 + item.time) * 60000);
    const prefix = replay ? MidwayText.tr(side) + " · " : "";
    return date.toISOString().slice(11, 16) + prefix + MidwayText.tr(item.key, ...item.args);
  }), { events, side, replay });
  assert.deepEqual(await page.locator("#log li").allTextContents(), expected);
  assert.equal(await page.locator("#log li:not([data-faction=" + side + "])").count(), 0);
  assert.equal(await page.locator("#report-filters").getAttribute("data-faction"), side);
}

async function empty(page) {
  assert.equal(await page.locator("#contact-list").innerHTML(), "");
  assert.equal(await page.locator("#contacts .empty").innerText(), "No contacts.");
}

async function inspectLive(page, side, game, saved, expected) {
  const { time } = game;
  const mine = seats[side], rival = seats[other(side)];
  const contacts = checkProjection(game, side);
  await checkLog(page, game.events[side], side);
  await page.locator("#tab-contacts").press("Enter");
  const detail = page.locator("#contact-detail");
  const banner = page.locator("#urgent-report");
  const locate = page.locator("#urgent-locate");
  assert.equal(await banner.isVisible(), (time > 0 && time <= 12.25) || time === 55);
  if (time === 0) {
    assert.deepEqual(contacts, []);
    assert.ok(!JSON.stringify(game).toLowerCase().includes(rival.carrier));
    assert.equal(game.flights[mine.flight].state, "air");
    await empty(page);
    for (const lang of ["es", "de", "zh-CN", "pt-BR", "en"]) {
      await page.locator("#language").selectOption(lang);
      assert.equal(await page.locator("#contacts .empty").innerText(), await page.evaluate(() => MidwayText.tr("noContacts")));
    }
    await page.locator("#contacts .land-marker").click();
    assert.match(await detail.innerText(), /Midway/);
    await page.locator("#tab-units").press("Enter");
    assert.equal(await detail.textContent(), "");
    return;
  }
  const ship = contacts.find(c => c.kind === "naval" && (c.label === rival.name || time === 1));
  assert.ok(ship);
  const row = page.locator('#contact-list [data-key="' + ship.id + '"]');
  if (time === 34) {
    assert.equal(await row.count(), 0);
    assert.ok(await detail.isHidden());
    assert.ok(game.events[side].some(event => event.key === "evShipSighted"));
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
    assert.match(await detail.innerText(), /Unidentified/);
    assert.match(await page.locator('#log [data-tone="notice"]').innerText(), /Naval sighting: Naval contact/);
    assert.equal(await page.locator('#log [data-tone="faction"]').count(), 2);
    assert.ok(!(await page.locator("#pane-contacts").innerHTML()).toLowerCase().includes(rival.carrier));
    assert.ok(await locate.isEnabled());
    await locate.click();
    assert.ok((await page.locator("#selection-title").textContent()).includes(game.flights[mine.flight].name.title));
    await checkFilters(page);
    await page.locator("#dismiss-urgent").press("Enter");
    assert.ok(await banner.isHidden());
    return;
  }
  assert.equal(ship.id, Object.keys(saved[1].intel[side])[0]);
  if (time !== 34) assert.ok((await detail.innerText()).includes(rival.name));
  if (time === 3) {
    assert.ok(ship.live);
    assert.equal(ship.assessedAt, 3);
    assert.match(await detail.innerText(), /no visible damage/i);
    return;
  }
  assert.equal(ship.live, false);
  assert.equal(await detail.locator("[data-note-contact]").count(), time === 34 ? 0 : 1);
  const group = game.flights[mine.flight];
  assert.deepEqual(Object.values(game.flights).filter(g => g.type === mine.type).map(g => g.id), [mine.flight]);
  assert.deepEqual([group.state, group.count, group.lostAt], ["lost", 0, expected.fuelLoss]);
  assert.deepEqual(game.events[side].filter(e => e.key === "evFuelLoss").map(e => e.time), [expected.fuelLoss]);
  assert.ok((await page.locator('#log [data-tone="loss"]').innerText()).includes(group.name.title));
  if (time < 55) {
    assert.equal(ship.seen, 3.5);
    assert.equal(ship.assessedAt, ship.seen);
    assert.equal(ship.damage, "damageNone");
    if (time !== 34) assert.match(await detail.innerText(), /Last known position · 04:33/);
    if (time > 6) assert.deepEqual(ship, saved[6].intel[side][ship.id]);
    if (time === 6) {
      assert.ok(await locate.isDisabled());
      await checkFilters(page);
      await detail.locator("[data-note-contact]").click();
      assert.ok(await page.locator("#note-editor").isVisible());
      await page.locator("#note-cancel").press("Enter");
    }
    if (time === 34) {
      const radar = contacts.find(c => c.source === "radar");
      if (side === "us") {
        assert.ok(radar.live && !radar.label && !radar.unitType);
        assert.match(await page.locator('#contact-list [data-key="' + radar.id + '"]').innerText(), /Air contact.*Radar/s);
      } else assert.equal(radar, undefined);
    }
  } else {
    const hit = game.events[side].find(e => e.key === "evHitClosed");
    assert.deepEqual([hit?.time, hit?.unit], [expected.deckHit[side], mine.carrier]);
    assert.ok(ship.seen > 34 && ship.closed);
    assert.notDeepEqual(ship.pos, saved[6].intel[side][ship.id].pos);
    assert.match(await detail.innerText(), /Flight operations suspended/);
    await page.locator("#toggle-report-filters").click();
    await filter(page, "result");
    assert.ok(await banner.isVisible() && await locate.isEnabled());
    assert.ok((await locate.innerText()).includes(mine.name));
    await filter(page, "loss");
    assert.ok(await banner.isHidden());
    assert.ok((await page.locator("#log").innerText()).includes(group.name.title));
    await filter(page, "loss");
  }
}

async function enter(page, room, side) {
  const [name, value] = room.cookies[side].split("=");
  await page.context().addCookies([{ name, value, url: room.server.origin }]);
  await page.goto(room.url());
  await page.locator("#game-area").waitFor();
  await page.locator("#language").selectOption("en");
}

async function checkLayout(page, side, minute) {
  const touch = side === "jp";
  for (const width of touch ? [320, 390] : [1440]) {
    await page.setViewportSize({ width, height: touch ? 800 : 900 });
    const activate = locator => touch ? locator.tap() : locator.click();
    await activate(page.locator("#map-contrast"));
    await activate(page.locator("#zoom-in"));
    await activate(page.locator("#tab-contacts"));
    if (minute === 0) await empty(page);
    else {
      await activate(page.locator("#contact-list button"));
      assert.match(await page.locator("#contact-detail").innerText(), /Last known position/);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
      ["pane-contacts", "pane-log"].every(id => {
        const node = document.getElementById(id);
        return node.scrollWidth <= node.clientWidth;
      })), "Overflow at " + width);
    await shot(page, ".side", side + "-" + minute + "-" + width);
    if (minute === 6) await shot(page, "#pane-log", side + "-reports-" + width);
    if (!touch) {
      const session = await page.context().newCDPSession(page);
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 2 });
      assert.equal(await page.evaluate(() => visualViewport.scale), 2);
      await page.locator("#tab-contacts").press("Enter");
      if (minute === 0) await empty(page);
      else assert.ok(await page.locator("#contact-detail").isVisible());
      await session.send("Emulation.setPageScaleFactor", { pageScaleFactor: 1 });
      await session.detach();
    }
  }
}

test("P02 keeps Midway contacts, reports and references within the seat and replay time", async t => {
  const room = await exercise(t);
  const expected = reportTimes[room.rulesVersion];
  assert.ok(expected, "P02 needs a reviewed report timeline for this rules version");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  t.diagnostic("Chrome " + browser.version());
  const pages = {}, live = { us: {}, jp: {} }, errors = [], writes = [];
  let guide;
  for (const side of sides) {
    const page = pages[side] = await browser.newPage({ hasTouch: side === "jp", viewport: { width: 1440, height: 900 } });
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
      const { game } = await room.view(side);
      assert.equal(game.time, minute);
      await enter(page, room, side);
      if (minute === room.limit) {
        assert.equal(game.phase, "end");
        checkProjection(game, side);
        const losses = game.replayLosses.filter(e => e.key === "evFlightDestroyed");
        assert.deepEqual(losses.map(e => e.side).sort(), sides.slice().sort());
        assert.deepEqual(losses.map(e => e.time), [expected.fuelLoss, expected.fuelLoss]);
        const { data } = await room.server.request(room.api + "/repeticion", room.cookies[side]);
        await review(page, side, live, guide, data.frames);
        await checkLog(page, game.events[side], side);
      } else {
        const denied = await room.server.request(room.api + "/repeticion", room.cookies[side], undefined, 403);
        assert.deepEqual(denied.data, { error: "unfinished" });
        live[side][minute] = game;
        await inspectLive(page, side, game, live[side], expected);
        if ([0, 6, 55].includes(minute)) guide = await checkGuide(page, guide);
        if (minute === 0 || minute === 6) await checkLayout(page, side, minute);
        if (minute === 6) {
          await page.reload();
          await page.locator("#game-area").waitFor();
          await checkLog(page, game.events[side], side);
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

async function review(page, owner, live, guide, frames) {
  await page.locator("#replay-toggle").click();
  const timeline = page.locator("#replay-position");
  await timeline.waitFor();
  const view = page.locator("#replay-view");
  assert.equal(await view.inputValue(), owner);
  for (const side of [owner, other(owner)]) {
    const rival = seats[other(side)];
    let identifiedKey;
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
      await checkLog(page, game.events[side], side, true);
      assert.ok(await page.locator("#urgent-report").isHidden());
      assert.equal(await page.locator("#actions button").count(), 0);
      const list = page.locator("#contact-list");
      if (time === 0) {
        await empty(page);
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
      const row = list.locator("button").filter({ hasText: time === 1 ? "Ship" : rival.name });
      assert.equal(await row.count(), 1);
      const lifetime = await page.evaluate(() => Midway.contactMinutes("naval"));
      const percent = Math.max(1, Math.round(100 * (1 - (frames[index].time - c.seen) / lifetime)));
      assert.ok((await row.locator(".state").innerText()).endsWith(" · " + percent + "%"));
      if (time === 55) {
        identifiedKey = await row.getAttribute("data-key");
        await row.press("Enter");
        assert.equal(await row.getAttribute("aria-pressed"), "true");
        await checkGuide(page, guide);
      }
      if (time === 6) assert.match(await row.innerText(), /Last known position · 04:33/);
      if (time === 1) {
        assert.ok(!(await list.innerHTML()).toLowerCase().includes(rival.carrier));
        assert.notEqual(await row.getAttribute("data-key"), identifiedKey);
        assert.equal(await row.getAttribute("aria-pressed"), "false", "Rewind linked an anonymous sighting to a later selection");
        await shot(page, ".side", owner + "-rewind-" + side);
        await row.press("Enter");
        assert.equal(await row.getAttribute("aria-pressed"), "true");
      }
      if (time <= 3) assert.doesNotMatch(await list.innerText(), /Last known position/);
      assert.equal(await page.locator("#actions button").count(), 0);
    }
  }
  await view.selectOption("all");
  assert.ok(await page.locator("#tab-contacts").isHidden());
  assert.equal(await page.locator("#contacts").innerHTML(), "");
  assert.equal(await page.locator("#contact-detail").innerHTML(), "");
  await timeline.press("End");
  await page.locator("#toggle-report-filters").click();
  await filter(page, "loss");
  const factions = await page.locator("#log [data-tone]").evaluateAll(rows => rows.map(r => r.dataset.faction));
  assert.deepEqual(factions.sort(), sides.slice().sort());
  await view.selectOption(owner);
  assert.equal(await page.locator("#log [data-tone=loss]").count(), 1);
  await page.locator("#tab-contacts").press("Enter");
  assert.ok(frames.at(-1).contacts[owner].every(c => c.kind === "naval"));
  assert.equal(await page.locator("#contact-list button").count(), frames.at(-1).contacts[owner].length);
  await timeline.press("Home");
  assert.equal(await page.locator("#log").innerText(), "No reports of this type.");
  await filter(page, "loss");
  await page.locator("#replay-toggle").click();
  assert.ok(await timeline.isHidden());
}
