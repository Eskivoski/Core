"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { chromium } = require("playwright");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");
const { serverOperations } = require("../../../scripts/measure-midway-rooms.cjs");
const { library } = require("../../scenario-fixture.cjs");
const { frame, myGames, reopen, sponsoredGame, state, submit } = require("../t07/browser.cjs");

async function capture(page, name) {
  if (!process.env.H06_OUTPUT) return;
  fs.mkdirSync(process.env.H06_OUTPUT, { recursive: true });
  await page.screenshot({ path: path.join(process.env.H06_OUTPUT, name + ".png") });
}

async function startPlayers(t, p) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught browser errors");
  });
  async function profile(mobile) {
    const context = await browser.newContext({ locale: "en-US", serviceWorkers: "block",
      hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    context.setDefaultTimeout(15000);
    context.on("weberror", event => errors.push(event.error().message));
    await context.route("**/*", route => new URL(route.request().url()).origin === p.origin
      ? route.continue() : route.abort());
    return context.newPage();
  }
  let host = await profile(false);
  const guest = await profile(true);
  t.diagnostic("Chromium " + browser.version() + ", desktop 1440x900 and touch 390x844");
  const naval = await sponsoredGame(host, guest, p);
  t.diagnostic("Play, Midway PvP, test OTP, sponsored guest, 1/3 and separate US/JP projections");
  await capture(host, "01-us");
  await capture(guest, "02-jp");
  const pages = () => [host, guest];
  const views = () => Promise.all(pages().map(page => state(page, p, naval)));

  async function ready(page, side, phase) {
    const { input, result } = await submit(page, naval.url("orden"), frame(page).locator("#start"));
    assert.deepEqual(input.cmd, { kind: "ready" });
    assert.equal(result.ready[side], true);
    assert.equal(result.game.human, side);
    assert.equal(result.game.phase, phase);
    assert.equal(result.revision, input.revision + 1);
  }

  async function restart(games, advance = false) {
    // Developer verification is process-local. Only the guest keeps the session.
    await host.context().close();
    await guest.goto("about:blank");
    await p.stop();
    const results = advance ? finish(t, p, naval) : null;
    await p.start();
    host = await profile(false);
    await myGames(host, p, games, "host");
    await myGames(guest, p, games);
    return results;
  }

  async function openMidway() {
    for (const page of pages()) await reopen(page, p, naval);
    const [us, jp] = await views();
    assert.equal(us.game.human, "us");
    assert.equal(us.invitationQuota.used, 1);
    assert.equal(jp.game.human, "jp");
    return [us, jp];
  }

  async function showResult(results) {
    const snapshots = await openMidway();
    for (const [index, page] of pages().entries()) {
      const { game } = snapshots[index];
      assert.equal(game.phase, "end");
      assert.deepEqual(game.results, results);
      const panel = frame(page).locator("#end #result");
      await panel.waitFor();
      await panel.scrollIntoViewIfNeeded();
      const names = { us: "United States", jp: "Japan" };
      assert.equal(await panel.locator(".result").innerText(),
        results.winner === "draw" ? "Draw" : "Victory for " + names[results.winner]);
      assert.equal(await panel.locator(".small").first().innerText(),
        "United States " + results.us + " · Japan " + results.jp);
      await capture(page, "midway-end-" + game.human);
    }
    return snapshots;
  }
  return { pages, naval, views, restart, openMidway, showResult,
    readyHost: () => ready(host, "us", "setup"), readyGuest: () => ready(guest, "jp", "play") };
}

// As in B08, only advance a stopped, disposable server's Midway save.
// Recovery reinstates the actual engine RNG. Keep every scheduled replay frame.
function finish(t, p, naval) {
  const catalog = createCatalog({ library });
  const { engine } = catalog.main.current;
  const room = v8.deserialize(fs.readFileSync(path.join(p.saves, naval.id + ".bin")));
  catalog.recover(room, naval.id);
  assert.equal(room.state.phase, "play");
  assert.equal(room.paused, false);
  assert.deepEqual(room.ready, { us: true, jp: true });
  const ops = serverOperations();
  const captureFrame = ops.capture(catalog.context);
  let ticks = 0;
  while (room.state.phase === "play") {
    assert.ok(++ticks <= engine.LIMIT * 4);
    engine.tick(room.state);
    room.version++;
    if (room.state.phase === "end" || room.state.time % 1 === 0) captureFrame(room);
  }
  assert.equal(room.state.phase, "end");
  assert.ok(["us", "jp", "draw"].includes(room.state.results.winner));
  ops.persist(room, p.saves, fs, v8, path);
  t.diagnostic("Midway engine ticks " + ticks + ", result " + JSON.stringify(room.state.results));
  return room.state.results;
}

function recovered(before, after) {
  assert.notEqual(after.epoch, before.epoch);
  for (const key of ["roomId", "mode", "scenario", "definition", "saveVersion", "historyVersion", "revision",
    "seat", "ready", "invitationQuota", "game"]) assert.deepEqual(after[key], before[key], "Changed " + key);
}

module.exports = { capture, startPlayers, recovered };
