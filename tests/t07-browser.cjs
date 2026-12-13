"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { pilot, circuit } = require("./fixtures/t07/pilot.cjs");
const { frame, capture, browserTest, signIn, play, myGames, reopen, submit, create,
  api, state, sponsoredGame, secondInvitation } = require("./fixtures/t07/browser.cjs");

const flight = (page, id) => frame(page).locator('.flight-button[data-key="' + id + '"]');

async function organize(page, room, source, cmd) {
  const panel = frame(page);
  const expand = panel.locator('[data-key="expand-' + source.base + '"]');
  if (await expand.getAttribute("aria-expanded") === "false") await expand.click();
  const button = flight(page, source.id);
  if (await button.getAttribute("aria-pressed") !== "true") await button.click();
  await panel.locator('[data-key="organization"]').click();
  await panel.locator("#organization-action").selectOption(cmd.action);
  if (cmd.count) await panel.locator("#organization-count").fill(String(cmd.count));
  if (cmd.to) await panel.locator("#organization-target").selectOption(cmd.to);
  const confirm = panel.locator("#organization-submit");
  await confirm.click();
  await panel.locator("#organization-review").waitFor();
  const { input, result } = await submit(page, room.url("orden"), confirm);
  assert.deepEqual(input.cmd, { kind: "organization", from: source.id, ...cmd });
  assert.equal(result.roomId, room.id);
  assert.equal(result.revision, input.revision + 1);
  return result.game;
}

async function split(p, host, guest, room) {
  const { game } = await state(host, p, room);
  const offer = game.organization?.units.find(unit => unit.actions.includes("split"));
  assert.ok(offer, "T06H did not offer a split during setup");
  const source = game.flights[offer.id];
  const count = Math.min(3, source.count - 1);
  const after = await organize(host, room, source, { action: "split", count });
  const added = Object.keys(after.flights).filter(id => !Object.hasOwn(game.flights, id));
  assert.equal(added.length, 1);
  const child = after.flights[added[0]];
  assert.equal(child.count, count);
  assert.equal(after.flights[source.id].count, source.count - count);
  const parts = [after.flights[source.id], child];
  assert.deepEqual(parts.map(unit => unit.counter.part.index).sort(), [1, 2]);
  for (const unit of parts) {
    assert.equal(unit.counter.entryId, source.counter.entryId);
    assert.equal(unit.counter.originId, source.counter.originId);
    assert.equal(unit.counter.assignmentId, source.counter.assignmentId);
    assert.equal(unit.counter.part.total, 2);
    await flight(host, unit.id).locator(".counter-part").filter({ hasText: unit.counter.part.index + "/2" }).waitFor();
  }
  await capture(host, "04-split");
  const opponent = (await state(guest, p, room)).game;
  assert.ok(!JSON.stringify(opponent).includes(child.id), "Split leaked to the other seat");
  assert.ok(opponent.organization.units.every(u => opponent.flights[u.id]?.side === "jp"));
  return { source, child };
}

async function reunite(p, host, room, { source, child }) {
  const { game } = await state(host, p, room);
  const offer = game.organization.units.find(u => u.id === child.id);
  assert.ok(offer?.targets.merge.includes(source.id), "Missing merge target after recovery");
  const after = await organize(host, room, game.flights[child.id], { action: "merge", to: source.id });
  assert.equal(after.flights[child.id], undefined);
  const whole = after.flights[source.id];
  assert.equal(whole.count, source.count);
  assert.equal(whole.counter.entryId, source.counter.entryId);
  assert.equal(whole.counter.part, undefined);
  await flight(host, child.id).waitFor({ state: "detached" });
  await flight(host, source.id).waitFor();
  assert.equal(await flight(host, source.id).locator(".counter-part").count(), 0);
  assert.deepEqual((await state(host, p, room)).game.flights, after.flights);
  await capture(host, "09-reunited");
}

async function circuitView(page, seat, events) {
  const client = frame(page);
  await client.locator(".seat").filter({ hasText: new RegExp(seat, "i") }).waitFor();
  if (events) await client.locator(".history li").nth(events - 1).waitFor();
  assert.equal(await client.locator(".history li").count(), events);
  assert.equal(await client.locator("#game-area, #organization, #invite-url").count(), 0);
}

async function firstTurn(p, host, sol, naval) {
  await play(host, p, circuit);
  const race = await create(host, p, circuit, frame(host).locator('[data-focus="create"]'));
  assert.notEqual(naval.id, race.id);
  await circuitView(host, "luna", 0);
  const luna = await state(host, p, race);
  assert.equal(luna.seat, "luna");
  assert.equal(luna.game.active, "luna");
  assert.deepEqual(luna.game.aircraft.find(a => a.id === "sol").actions, []);
  const { input, result } = await submit(host, race.url("orden"), frame(host).locator('[data-focus="advance"]'));
  const advance = { action: "advance", target: "nube" };
  assert.deepEqual(input, { epoch: luna.epoch, revision: luna.revision, order: advance });
  assert.equal(result.revision, luna.revision + 1);
  assert.deepEqual(result.game.history, [{ actor: "luna", order: advance }]);
  assert.equal(result.game.active, "sol");
  await circuitView(host, "luna", 1);
  assert.equal(await frame(host).locator(".orders button").count(), 0);
  await capture(host, "05-turn");
  await signIn(sol, "two", p);
  await myGames(sol, p, [race]);
  await reopen(sol, p, race);
  await circuitView(sol, "sol", 1);
  const other = await state(sol, p, race);
  assert.equal(other.seat, "sol");
  assert.notEqual(other.epoch, luna.epoch);
  assert.deepEqual(other.game.aircraft.find(a => a.id === "luna").actions, []);
  const reply = await submit(sol, race.url("orden"), frame(sol).locator('[data-focus="circle"]'));
  assert.deepEqual(reply.input, { epoch: other.epoch, revision: other.revision, order: { action: "circle" } });
  assert.deepEqual(reply.result.game.history, [...result.game.history, { actor: "sol", order: reply.input.order }]);
  assert.equal(reply.result.game.active, "luna");
  await circuitView(sol, "sol", 2);
  await capture(sol, "06-sol");
  return race;
}

function recovered(before, after) {
  assert.notEqual(after.epoch, before.epoch);
  for (const key of ["roomId", "seat", "revision", "scenario", "definition", "saveVersion", "historyVersion",
    "invitationQuota", "game"]) assert.deepEqual(after[key], before[key], "Changed " + key + " after restart");
}

test("T07 staged Play and real Core share two room families across a restart", { timeout: 150000 }, async t => {
  const p = await pilot(t);
  const profile = await browserTest(t, p);
  const guest = await profile();
  const sol = await profile();
  let host = await profile();
  const naval = await sponsoredGame(host, guest, p);
  t.diagnostic("Midway PvP, OTP, sponsored guest and re-entry: 1/3");
  const parts = await split(p, host, guest, naval);
  const before = await state(host, p, naval);
  t.diagnostic("Midway split, fractions and opposing view verified");
  const race = await firstTurn(p, host, sol, naval);
  const turn = await state(host, p, race);
  assert.equal(turn.game.history.length, 2);
  assert.deepEqual(turn.game.aircraft.map(a => a.score), [1, 0]);
  assert.deepEqual((await state(host, p, naval)).game, before.game);
  await myGames(host, p, [naval, race]);
  await capture(host, "07-games");
  await reopen(host, p, naval);
  await myGames(guest, p, [naval]);
  await api(guest, p, race.url("estado"), 403);
  await api(sol, p, naval.url("estado"), 401);
  await api(host, p, naval.url("estado").replace(naval.id, race.id), 404);
  await api(host, p, race.url("estado").replace(race.id, naval.id), 404);
  t.diagnostic("Luna and Sol played one round. Lists, seats and cross-family denials verified");

  // P1 developer verification is process-local. Use a new browser profile
  // for the host. The sponsored guest and Sol retain their real cookies.
  await host.context().close();
  await guest.goto("about:blank");
  await sol.goto("about:blank");
  await p.start();
  host = await profile();
  await signIn(host, "host", p);
  await myGames(host, p, [naval, race]);
  await reopen(host, p, race);
  await circuitView(host, "luna", 2);
  recovered(turn, await state(host, p, race));
  await api(host, p, race.url("orden"), 409, { epoch: turn.epoch, revision: turn.revision, order: { action: "circle" } });
  assert.deepEqual((await state(host, p, race)).game, turn.game);
  await capture(host, "08-recovered");
  await myGames(sol, p, [race]);
  await reopen(sol, p, race);
  await circuitView(sol, "sol", 2);
  await myGames(guest, p, [naval]);
  await reopen(guest, p, naval);
  await myGames(host, p, [naval, race]);
  await reopen(host, p, naval);
  recovered(before, await state(host, p, naval));
  await reunite(p, host, naval, parts);
  t.diagnostic("Both definitions, views, quota and counters recovered. Stale order rejected and split reunited");

  await myGames(host, p, [naval, race]);
  await reopen(host, p, race);
  await circuitView(host, "luna", 2);
  p.host.subscriptions[circuit] = { status: "revoked" };
  p.saveStore();
  await frame(host).locator(".seat").waitFor({ state: "detached" });
  await frame(host).locator("#status").filter({ hasText: /cannot access/i }).waitFor();
  assert.equal(await frame(host).locator("#view > *").count(), 0);
  await capture(host, "10-revoked");
  await api(host, p, race.url("estado"), 403);
  await myGames(host, p, [naval]);
  await reopen(host, p, naval);
  assert.equal((await state(host, p, naval)).invitationQuota.used, 1);
  assert.deepEqual((await state(sol, p, race)).game.history, turn.game.history);
  await secondInvitation(host, guest, p);
  await myGames(guest, p, [naval]);
  t.diagnostic("Revoked Luna only. Sol and Midway remained accessible. Second sponsorship rejected with 409");

  const saved = await state(sol, p, race);
  await Promise.all([host.context().close(), guest.context().close(), sol.goto("about:blank")]);
  await p.changeCircuit(false);
  await api(sol, p, race.url("estado"), 404);
  assert.deepEqual(await api(sol, p, p.basePath + "/api/partidas"), { games: [] });
  await p.changeCircuit(true);
  await myGames(sol, p, [race]);
  await reopen(sol, p, race);
  await circuitView(sol, "sol", 2);
  recovered(saved, await state(sol, p, race));
  await sol.locator("[data-pilot-logout]").click();
  await sol.locator("[data-pilot-login]").first().waitFor();
  assert.equal(await sol.locator("[data-demo-frame]").getAttribute("src"), null);
  await api(sol, p, race.url("estado"), 401);
  t.diagnostic("Missing circuit definition hid the save. Restoring it recovered Sol's view. Logout removed access");
});
