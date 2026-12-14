"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { midway, air, fixture, fingerprint, playtest } = require("./fixtures/e10/session.cjs");
const fullMinutes = 3;
const rounds = 3;

test("E10 plays a private revision through Play, recovers a pending turn and both results", { timeout: 180000 }, async t => {
  const inputs = fixture(t);
  inputs.edit(midway, { fullMinutes, demoMinutes: 1 });
  inputs.edit(air, { rounds });
  const navalHash = fingerprint(inputs.draft, midway);
  assert.notEqual(navalHash, fingerprint(inputs.source, midway));
  assert.notEqual(fingerprint(inputs.draft, air), fingerprint(inputs.source, air));

  // H06's independent turn oracle reads LIBRARY_DIR at module load. Only
  // the test sees this override. The CLI must honor its positional argument.
  process.env.LIBRARY_DIR = inputs.draft;
  delete process.env.T07_OUTPUT;
  process.env.H06_OUTPUT = process.env.E10_OUTPUT || "";
  const { createAir, airGame } = require("./fixtures/h06/air.cjs");
  const { capture, recovered } = require("./fixtures/h06/browser.cjs");
  const { api, frame, play, create, submit, myGames, reopen } = require("./fixtures/t07/browser.cjs");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught browser errors");
  });
  t.diagnostic("Chromium " + browser.version() + ", desktop and touch-emulated guest");

  await playtest(t, inputs, async p => {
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
    const pages = () => [host, guest];
    await play(host, p, midway, "host");
    const lobby = frame(host);
    const speed = lobby.locator('#speed option[value=".5"]');
    await lobby.locator("#game-mode").selectOption("demo");
    assert.equal(await speed.textContent(), "½× · 1 min");
    await lobby.locator("#game-mode").selectOption("pvp");
    assert.equal(await speed.textContent(), "½× · 2 min");
    await lobby.locator("#side").selectOption("us");
    await lobby.locator("#speed").selectOption("4");
    const naval = await create(host, p, midway, lobby.locator("#new-room button"));
    const invitation = lobby.locator("#invite-url");
    await invitation.waitFor();
    const link = new URL(await invitation.inputValue());
    assert.equal(link.origin + link.pathname + link.search, p.origin + naval.target);
    assert.match(link.hash, /^#invite=[a-f0-9]{48}$/);
    await guest.goto(link.href);
    await guest.locator("#account-email").fill("one@example.test");
    await guest.locator("#account-submit").click();
    await guest.locator("#account-code").fill("123456");
    await guest.locator("#account-submit").click();
    await guest.locator("#game-area").waitFor();
    await invitation.waitFor({ state: "hidden" });
    await myGames(guest, p, [naval]);
    await reopen(guest, p, naval);

    async function navalViews() {
      const pair = await Promise.all(pages().map(page => api(page, p, naval.url("estado"))));
      for (const [i, side] of ["us", "jp"].entries()) {
        const view = pair[i];
        assert.equal(view.definition.sha256, navalHash);
        assert.equal(view.roomId, naval.id);
        assert.equal(view.scenario.id, midway);
        assert.equal(view.game.human, side);
        assert.equal(view.speed, 4);
        assert.equal(view.invitationQuota?.used, i ? undefined : 1);
        assert.equal(view.invite, null);
        assert.deepEqual(Object.keys(view.game.intel), [side]);
        assert.ok(Object.values(view.game.flights).every(f => f.side === side));
        assert.ok(Object.values(view.game.bases).every(b => b.side === side || b.id === "midway"));
        assert.doesNotMatch(JSON.stringify(view), /supabase:|@example\.test|seatKey|"players":|"secret":/i);
      }
      assert.notEqual(pair[0].epoch, pair[1].epoch);
      return pair;
    }

    const ready = page => submit(page, naval.url("orden"), frame(page).locator("#start"));
    assert.equal((await ready(host)).result.ready.us, true);
    const setup = await navalViews();
    const control = await createAir(host, p);
    const room = await createAir(host, p);
    const games = [naval, control, room];
    assert.equal(new Set(games.map(game => game.id)).size, 3);
    const flight = airGame(t, p, { pages }, room);
    const other = airGame(t, p, { pages }, control);
    const untouched = await other.views();
    assert.equal(flight.rounds, rounds);
    await myGames(guest, p, games);
    await reopen(guest, p, room);
    const [first, second] = flight.sectors;
    const idle = untouched[1];
    // Both rooms currently accept the same LW order at revision zero.
    // Only the room-specific epoch distinguishes this request.
    await api(guest, p, room.url("orden"), 409,
      { epoch: idle.epoch, revision: idle.revision, order: idle.game.actions[0] });
    const pending = await flight.commit("lw", first);
    await frame(host).getByRole("heading", { name: "Your turn" }).waitFor();
    await capture(host, "pending-raf");
    const { epoch, revision, game } = pending[0];
    const order = { epoch, revision, order: game.actions[0] };
    await api(guest, p, room.url("orden"), 409, order);
    for (const [i, page] of pages().entries()) {
      await api(page, p, naval.url("estado").replace(naval.id, room.id), 404);
      await api(page, p, room.url("estado").replace(room.id, naval.id), 404);
      const { games: rows } = await api(page, p, p.basePath + "/api/partidas");
      assert.equal(rows.length, games.length);
      for (const view of [setup[i], untouched[i], pending[i]]) {
        const row = rows.find(entry => entry.id === view.roomId);
        assert.ok(Number.isFinite(row?.updatedAt));
        assert.deepEqual(row, { id: view.roomId, scenario: view.scenario, mode: view.mode,
          phase: view.game.phase, side: view.seat ?? view.game.human, updatedAt: row.updatedAt });
      }
    }
    assert.deepEqual(await flight.views(), pending);
    assert.deepEqual(await other.views(), untouched);
    // Presence can expire while both clients are in an air room.
    (await navalViews()).forEach((view, i) => {
      for (const key of ["epoch", "revision", "ready", "game"]) assert.deepEqual(view[key], setup[i][key]);
    });

    async function restart() {
      await host.context().close();
      await guest.goto("about:blank");
      await p.restart();
      host = await profile(false);
      await myGames(host, p, games, "host");
      await myGames(guest, p, games);
      (await other.views()).forEach((view, i) => recovered(untouched[i], view));
    }
    await restart();
    for (const page of pages()) {
      await reopen(page, p, room);
      await frame(page).locator(".band").filter({ hasText: "Round 1 of 3" }).waitFor();
    }
    (await flight.views()).forEach((view, i) => recovered(pending[i], view));
    await api(host, p, room.url("orden"), 409, order);
    t.diagnostic("Private pending order recovered. Crossed routes, room, seat and stale order rejected");

    await flight.commit("raf", first);
    await flight.commit("lw", second);
    await flight.commit("raf", first);
    await flight.commit("lw", second);
    const final = await flight.commit("raf", second);
    async function airResult() {
      for (const page of pages()) {
        const client = frame(page);
        await client.locator('[data-historical-result="raf"]').waitFor();
        await client.locator(".band").filter({ hasText: "Round 3 of 3" }).waitFor();
        assert.equal(await client.locator(".history .entry").count(), rounds);
        assert.equal(await client.locator("[data-historical-confirm]").count(), 0);
      }
    }
    await airResult();
    await capture(host, "final-raf");
    await capture(guest, "final-lw");
    for (const page of pages()) {
      await myGames(page, p, games);
      await reopen(page, p, naval);
    }
    (await navalViews()).forEach((view, i) => recovered(setup[i], view));
    assert.equal((await ready(guest)).result.game.phase, "play");
    // Let the running server reach the shortened limit on its normal clock.
    for (const page of pages()) await frame(page).locator("#result .result").waitFor({ timeout: 35000 });
    const ended = await navalViews();
    for (const view of ended) {
      assert.equal(view.game.phase, "end");
      assert.equal(view.game.time, fullMinutes);
      assert.deepEqual(view.game.results, ended[0].game.results);
    }
    await capture(host, "final-us");
    await capture(guest, "final-jp");
    await restart();
    for (const page of pages()) {
      await reopen(page, p, naval);
      await frame(page).locator("#result .result").waitFor();
      await myGames(page, p, games);
      await reopen(page, p, room);
    }
    await airResult();
    (await navalViews()).forEach((view, i) => recovered(ended[i], view));
    (await flight.views()).forEach((view, i) => recovered(final[i], view));
    t.diagnostic("Reopened both results at round 3 and minute 3. Second air room still at its initial turn");
  });
});
