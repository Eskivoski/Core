"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { frame, myGames, reopen, api } = require("./fixtures/t07/browser.cjs");
const { historicalPilot, air } = require("./fixtures/h06/pilot.cjs");
const { startPlayers, capture, recovered } = require("./fixtures/h06/browser.cjs");
const { createAir, airGame } = require("./fixtures/h06/air.cjs");

async function checkList(page, p, games, airView, midwayView) {
  const { games: rows } = await api(page, p, p.basePath + "/api/partidas");
  assert.equal(rows.length, 2);
  for (const [index, view] of [midwayView, airView].entries()) {
    const row = rows.find(entry => entry.id === games[index].id);
    assert.ok(Number.isFinite(row?.updatedAt));
    assert.deepEqual(row, { id: view.roomId, scenario: view.scenario, mode: view.mode,
      phase: view.game.phase, side: view.seat ?? view.game.human, updatedAt: row.updatedAt });
  }
}

async function airScreen(page, view) {
  const client = frame(page);
  const { game, seat } = view;
  const names = { raf: "RAF", lw: "Luftwaffe" };
  const ownTurn = game.active === seat;
  const title = game.winner ? (game.winner === "draw" ? "Draw" : names[game.winner] + " wins")
    : ownTurn ? "Your turn" : names[game.active] + " to play";
  await client.getByRole("heading", { name: title, exact: true }).waitFor();
  await client.locator(".band").filter({ hasText: "Round " + game.round + " of " + game.rounds }).waitFor();
  assert.deepEqual(await client.locator(".score dd").allTextContents(), [String(game.scores.lw), String(game.scores.raf)]);
  const entries = client.locator(".history .entry");
  assert.equal(await entries.count(), game.history.length);
  const log = await client.locator(".history").innerText();
  for (const [index, round] of game.history.toReversed().entries()) {
    const row = entries.nth(index);
    assert.deepEqual(await row.locator("strong").allTextContents(),
      ["Round " + round.round + " of " + game.rounds, names[round.winner] + " wins"]);
    for (const [line, side] of ["lw", "raf"].entries()) {
      const { unitId, sectorId, designation } = round[side];
      const sector = game.sectors.find(item => item.id === sectorId);
      const description = await row.locator("span").nth(line).innerText();
      assert.equal(description, names[side] + " · " + designation + " → " + sector.label);
      assert.ok(!log.includes(unitId), "Internal group ID in the operations log: " + unitId);
    }
  }
  assert.equal(await client.locator("[data-historical-confirm]").count(), Number(ownTurn));
  assert.deepEqual(await client.locator(".orders .choices:first-of-type strong").allTextContents(),
    game.units.map(unit => unit.designation));
  assert.equal(await client.locator("#game-area, #invite-url, #organization").count(), 0);
  assert.ok(await client.locator("html").evaluate(node => node.scrollWidth <= node.clientWidth + 1),
    "Air client overflows horizontally");
}

async function returnToGames(page, p, games, seat, midwayFinished) {
  const endpoint = p.origin + p.basePath + "/api/partidas";
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === endpoint && r.frame() === page.mainFrame()),
    frame(page).getByText(/my games/i).click()
  ]);
  assert.equal(response.status(), 200);
  await page.waitForURL(p.home() + "#my-games");
  await page.locator("[data-games-status]:empty").waitFor({ state: "attached" });
  const links = page.locator("[data-games-list] a");
  assert.deepEqual((await links.evaluateAll(nodes => nodes.map(n => n.getAttribute("href")))).sort(),
    games.map(game => game.hash).sort());
  const label = game => page.locator('[data-games-list] a[href="' + game.hash + '"]').innerText();
  const [naval, historical] = games;
  assert.ok((await label(historical)).includes("Battle of Britain · Local · " +
    (seat === "raf" ? "Royal Air Force" : "Luftwaffe") + " · Finished"));
  assert.ok((await label(naval)).includes("Midway · Multiplayer · " +
    (seat === "raf" ? "United States" : "Japan") + " · " + (midwayFinished ? "Finished" : "Deployment")));
  assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
}

test("H06 Play, two historical clients, private turns and both recovered results", { timeout: 180000 }, async t => {
  const p = await historicalPilot(t);
  const players = await startPlayers(t, p);
  const { naval, pages } = players;
  await players.readyHost();
  const setup = await players.views();
  const room = await createAir(pages()[0], p);
  assert.notEqual(room.id, naval.id);
  const games = [naval, room];
  const flight = airGame(t, p, players, room);
  const initial = await flight.views();
  await myGames(pages()[1], p, games);
  await reopen(pages()[1], p, room);
  for (const [i, page] of pages().entries()) await airScreen(page, initial[i]);

  const [first, second] = flight.sectors;
  const half = await flight.commit("lw", first);
  for (const [i, page] of pages().entries()) await airScreen(page, half[i]);
  const raf = half[0];
  const order = raf.game.actions[0];
  const stale = { epoch: raf.epoch, revision: raf.revision, order };
  for (const [i, page] of pages().entries()) {
    await checkList(page, p, games, half[i], setup[i]);
    await api(page, p, naval.url("estado").replace(naval.id, room.id), 404);
    await api(page, p, room.url("estado").replace(room.id, naval.id), 404);
  }
  assert.deepEqual(await api(pages()[1], p, room.url("orden"), 409, stale), { error: "rejected" });
  assert.deepEqual(await flight.views(), half);
  await capture(pages()[0], "05-private");
  for (const page of pages()) await myGames(page, p, games);
  const unchanged = await players.openMidway();
  unchanged.forEach((v, i) => assert.deepEqual(v.game, setup[i].game));
  t.diagnostic("Crossed IDs and seat rejected. Midway unchanged. Pending order absent from both views and lists");

  await players.restart(games);
  (await players.openMidway()).forEach((view, i) => recovered(setup[i], view));
  for (const [i, page] of pages().entries()) {
    await myGames(page, p, games);
    await reopen(page, p, room);
    await airScreen(page, half[i]);
  }
  const restored = await flight.views();
  restored.forEach((view, i) => recovered(half[i], view));
  assert.deepEqual(await api(pages()[0], p, room.url("orden"), 409, stale), { error: "rejected" });
  assert.deepEqual(await flight.views(), restored);
  t.diagnostic("Recovered all four projections and rejected the previous boot's legal RAF order");
  await capture(pages()[0], "06-recovered");
  let final = await flight.commit("raf", first);
  for (const [i, page] of pages().entries()) await airScreen(page, final[i]);
  for (let round = 2; round <= flight.rounds; round++) {
    await flight.commit("lw", second);
    final = await flight.commit("raf", round === 2 ? first : second);
  }

  async function showAirResults(midwayFinished) {
    const prefix = midwayFinished ? "08-reopened" : "07-final";
    for (const [i, page] of pages().entries()) {
      await airScreen(page, final[i]);
      const result = frame(page).locator("[data-historical-result]");
      await result.waitFor();
      await result.scrollIntoViewIfNeeded();
      assert.equal(await result.getAttribute("data-historical-result"), final[i].game.winner);
      await capture(page, prefix + "-air-" + final[i].seat);
      if (process.env.H06_OUTPUT) {
        await frame(page).locator(".history").scrollIntoViewIfNeeded();
        await capture(page, prefix + "-history-" + final[i].seat);
      }
      await returnToGames(page, p, games, final[i].seat, midwayFinished);
      await capture(page, prefix + "-games-" + final[i].seat);
    }
  }

  await showAirResults(false);
  await players.openMidway();
  await players.readyGuest();
  const results = await players.restart(games, true);
  const ended = await players.showResult(results);
  const after = await flight.views();
  after.forEach((view, i) => recovered(final[i], view));
  for (const [i, page] of pages().entries()) {
    await checkList(page, p, games, after[i], ended[i]);
    await myGames(page, p, games);
    await reopen(page, p, room);
  }
  await showAirResults(true);
  await players.restart(games);
  (await players.showResult(results)).forEach((view, i) => recovered(ended[i], view));
  (await flight.views()).forEach((view, i) => recovered(after[i], view));
  t.diagnostic("Both results reopened on both screens. Both final saves recovered with new epochs");

  const [host, guest] = pages();
  await myGames(host, p, games);
  await reopen(host, p, room);
  await frame(host).locator("[data-historical-result]").waitFor();
  p.host.subscriptions[air] = { status: "revoked" };
  p.saveStore();
  await frame(host).locator("#status").filter({ hasText: /cannot access/i }).waitFor();
  assert.equal(await frame(host).locator("#view > *").count(), 0);
  await capture(host, "revoked");
  await api(host, p, room.url("estado"), 403);
  await api(host, p, room.url("orden"), 403, stale);
  await myGames(host, p, [naval]);
  await reopen(host, p, naval);
  await frame(host).locator("#result .result").waitFor();
  await myGames(guest, p, games);
  await reopen(guest, p, room);
  await frame(guest).locator("[data-historical-result]").waitFor();
  assert.deepEqual((await api(guest, p, room.url("estado"))).game, final[1].game);
  t.diagnostic("Revoked RAF, denied reads and writes, retained US and LW access");
  await guest.locator(".menu-toggle").tap();
  await guest.locator("[data-pilot-logout]").tap();
  await guest.locator("[data-demo-frame][src]").waitFor({ state: "detached" });
  assert.deepEqual(await api(guest, p, room.url("estado"), 401), { error: "access" });
  // The scoped Midway seat cookie survives logout but cannot authorize a read.
  assert.deepEqual(await api(guest, p, naval.url("estado"), 403), { error: "access" });
  assert.deepEqual(await api(guest, p, p.basePath + "/api/partidas", 401), { error: "access" });
  t.diagnostic("Mobile sign-out removed both room permissions");
});
