"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { pilot, circuit } = require("./fixtures/t07/pilot.cjs");
const { api, browserTest, create, frame, myGames, play, reopen, sponsoredGame, state, submit } =
  require("./fixtures/t07/browser.cjs");

const turn = ({ epoch, revision }, order) => ({ epoch, revision, order });
const advance = { action: "advance", target: "nube" };

async function switchAccount(page, p, login, games) {
  await page.locator("[data-pilot-logout]").click();
  await page.locator("[data-pilot-login]").first().waitFor();
  assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
  assert.equal(await page.locator("[data-games-list] a").count(), 0);
  // The local OTP has already been issued for returning accounts. Reuse
  // the fixture code through Core's verifier without requesting another email.
  if (login === "two") return myGames(page, p, games, login);
  const verified = await page.request.post(p.origin + p.basePath + "/api/access/email/verify", {
    headers: { "X-Midway": "1" }, data: { email: login + "@example.test", token: "123456" }
  });
  assert.equal(verified.status(), 200);
  await myGames(page, p, games);
}

async function unavailable(page, p, room) {
  await page.goto(p.home() + room.hash);
  await page.locator("[data-route-status]").filter({ hasText: /unavailable for your account/i }).waitFor();
  assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
}

async function fleet(page, p, room, side) {
  const view = await state(page, p, room);
  const own = side === "us" ? "yorktown" : "akagi";
  const enemy = side === "us" ? "akagi" : "yorktown";
  assert.equal(view.game.human, side);
  assert.equal(view.game.phase, "setup");
  assert.equal(view.game.bases[enemy], undefined);
  assert.deepEqual(view.game.intel, { [side]: {} });
  const panel = frame(page);
  await panel.locator('.base-button[data-key="' + own + '"]').waitFor();
  assert.equal(await panel.locator('.base-button[data-key="' + enemy + '"], [data-aircraft], .orders-buttons').count(), 0);
  assert.equal(await panel.locator("#toggle-aircraft-guide").getAttribute("aria-expanded"), "false");
  await panel.locator("#toggle-aircraft-guide").click();
  await panel.locator(".guide-ship").filter({ hasText: new RegExp(enemy, "i") }).waitFor();
  await panel.locator('[data-guide-type="' + (side === "us" ? "zero" : "wildcat") + '"]').click();
  await panel.locator(".guide-detail").waitFor();
  const after = await state(page, p, room);
  assert.deepEqual(after.game, view.game);
  assert.equal(after.revision, view.revision);
  return view;
}

async function gliders(page, p, room, seat, events) {
  const panel = frame(page);
  await panel.locator(".seat").filter({ hasText: new RegExp(seat, "i") }).waitFor();
  const view = await state(page, p, room);
  assert.equal(view.seat, seat);
  assert.equal(view.game.phase, "play");
  assert.equal(view.game.history.length, events);
  if (events) await panel.locator(".history li").nth(events - 1).waitFor();
  assert.equal(await panel.locator(".history li").count(), events);
  assert.deepEqual(view.game.capabilities.modules, ["map", "selection", "orders", "scoreboard", "history", "result"]);
  assert.deepEqual(view.game.capabilities.actions, ["advance", "circle"]);
  assert.equal(await panel.locator("#start, #fleet, #toggle-aircraft-guide, #organization, #invite-url").count(), 0);
  assert.doesNotMatch(await panel.locator("body").innerText(), /\b(hull|deck|ship|carrier|embark|deploy|heading)\b/i);
  const marker = id => panel.locator('.map button[data-aircraft="' + id + '"]');
  const other = view.game.aircraft.find(a => a.id !== seat);
  assert.deepEqual(other.actions, []);
  await marker(other.id).click();
  assert.equal((await panel.locator(".selected-pilot").innerText()).toLowerCase(), other.id);
  assert.equal(await panel.locator(".orders button").count(), 0);
  await marker(seat).click();
  const offered = await panel.locator(".orders button").evaluateAll(nodes => nodes.map(n => n.dataset.focus));
  assert.deepEqual(offered, view.game.active === seat ? ["advance", "circle"] : []);
  return view;
}

test("F01 Play binds inspection and commands to the current room and account in one browser profile",
  { timeout: 240000 }, async t => {
    const p = await pilot(t);
    const profile = await browserTest(t, p);
    const page = await profile();
    const guest = await profile();
    const naval = await sponsoredGame(page, guest, p);
    const orders = [];
    const assets = new Set();
    const base = p.origin + p.basePath + "/circuit/";
    page.on("request", request => {
      const url = new URL(request.url());
      if (request.method() === "POST" && url.pathname.endsWith("/orden")) orders.push(url.pathname);
      if (!request.isNavigationRequest() && request.frame().url().startsWith(base) &&
          !url.pathname.includes("/api/")) assets.add(url.href);
    });

    const us = await fleet(page, p, naval, "us");
    assert.deepEqual(orders, []);
    const ready = await submit(page, naval.url("orden"), frame(page).locator("#start"));
    assert.deepEqual(ready.result.ready, { us: true, jp: false });
    assert.equal(ready.result.game.phase, "setup");
    const open = async () => {
      await play(page, p, circuit);
      return create(page, p, circuit, frame(page).locator('[data-focus="create"]'));
    };
    const race = await open();
    const luna = await gliders(page, p, race, "luna", 0);
    const second = await open();
    const fresh = await gliders(page, p, second, "luna", 0);
    assert.deepEqual(orders, [naval.url("orden").split("?")[0]]);
    assert.equal(luna.revision, fresh.revision);
    assert.notEqual(luna.epoch, fresh.epoch);
    await api(page, p, second.url("orden"), 409, turn(luna, advance));
    await api(page, p, second.url("orden"), 409, turn(fresh, ready.input.cmd));
    assert.deepEqual(await state(page, p, second), fresh);
    t.diagnostic("Two circuits opened directly in play. Inspection, a foreign epoch and Midway readiness did not move either glider.");

    const all = [naval, race, second];
    await myGames(page, p, all);
    await reopen(page, p, race);
    assert.deepEqual(await gliders(page, p, race, "luna", 0), luna);
    const first = await submit(page, race.url("orden"), frame(page).locator('[data-focus="advance"]'));
    assert.deepEqual(first.input, turn(luna, advance));
    assert.equal(first.result.game.active, "sol");
    const waiting = await gliders(page, p, race, "luna", 1);
    const access = await page.request.get(base + "api/access?scenarioId=" + circuit);
    const tag = access.headers()["x-midway-view"];
    assert.match(tag, /^[a-f0-9]{32}$/);

    await switchAccount(page, p, "two", [race, second]);
    // Signing out the last local P1 developer session suspends sponsorship.
    // Verify a separate host session without changing this browser's cookies.
    await api(guest, p, naval.url("estado"), 403);
    assert.deepEqual(await api(guest, p, p.basePath + "/api/partidas"), { games: [] });
    await p.request(p.basePath + "/api/access/email/verify", null, { email: "host@example.test", token: "123456" });
    assert.equal((await state(guest, p, naval)).game.human, "jp");
    await reopen(page, p, race);
    const sol = await gliders(page, p, race, "sol", 1);
    assert.equal(sol.revision, luna.revision);
    assert.notEqual(sol.epoch, waiting.epoch);
    const circle = { action: "circle" };
    const stale = await page.request.post(p.origin + race.url("orden"), {
      headers: { "X-Midway": "1", "X-Midway-View": tag }, data: turn(sol, circle)
    });
    assert.equal(stale.status(), 401);
    assert.deepEqual(await stale.json(), { error: "session_changed" });
    await api(page, p, race.url("orden"), 409, turn(luna, circle));
    assert.deepEqual(await state(page, p, race), sol);
    const reply = await submit(page, race.url("orden"), frame(page).locator('[data-focus="circle"]'));
    assert.deepEqual(reply.input, turn(sol, circle));
    assert.deepEqual(reply.result.game.history, [{ actor: "luna", order: advance }, { actor: "sol", order: circle }]);
    await api(page, p, naval.url("estado"), 401);
    await api(page, p, naval.url("orden"), 401, ready.input);
    await unavailable(page, p, naval);
    t.diagnostic("Sol rejected Luna's session tag and seat epoch before submitting the same valid order. Midway stayed private.");

    await switchAccount(page, p, "one", [naval]);
    await reopen(page, p, naval);
    const jp = await fleet(page, p, naval, "jp");
    assert.equal(jp.invitationQuota, undefined);
    assert.deepEqual(jp.ready, ready.result.ready);
    assert.equal(jp.revision, us.revision);
    assert.notEqual(jp.epoch, us.epoch);
    assert.equal(ready.input.side, "us");
    assert.deepEqual(await api(page, p, naval.url("orden"), 403, ready.input), { error: "seat" });
    // Both rejections return the current player's snapshot. Midway records
    // an invalid command at the current revision, but ignores a stale epoch.
    for (const [epoch, cmd, status] of [[us.epoch, ready.input.cmd, 409], [jp.epoch, first.input.order, 422]]) {
      const response = await page.request.post(p.origin + naval.url("orden"), {
        headers: { "X-Midway": "1" }, data: { epoch, revision: jp.revision, cmd, id: randomUUID() }
      });
      assert.equal(response.status(), status);
      const current = await response.json();
      assert.equal(current.revision, jp.revision + (status === 422 ? 1 : 0));
      assert.deepEqual(current.game, jp.game);
      assert.deepEqual(current.ready, jp.ready);
      assert.equal(current.invitationQuota, undefined);
    }
    await api(page, p, race.url("estado"), 403);
    await api(page, p, race.url("orden"), 403, turn(waiting, circle));
    await unavailable(page, p, race);

    await switchAccount(page, p, "host", all);
    await reopen(page, p, naval);
    const returned = await fleet(page, p, naval, "us");
    assert.deepEqual(returned.game, ready.result.game);
    assert.deepEqual(returned.ready, ready.result.ready);
    assert.deepEqual(returned.invitationQuota, us.invitationQuota);
    await myGames(page, p, all);
    await reopen(page, p, race);
    const again = await gliders(page, p, race, "luna", 2);
    assert.deepEqual(again.game.history, reply.result.game.history);
    await myGames(page, p, all);
    await reopen(page, p, second);
    assert.deepEqual(await gliders(page, p, second, "luna", 0), fresh);
    assert.deepEqual(orders, [naval, race, race].map(room => room.url("orden").split("?")[0]));
    assert.ok(assets.has(base + "circuit.js"));
    for (const asset of assets) assert.ok(["pilot.js", "visual.css", "messages.js", "circuit.js", "hills.svg"]
      .some(name => asset === base + name), "Unexpected circuit resource: " + asset);
    t.diagnostic("Sponsored Japan and returning US saw their own seats. Only the intended three UI commands were sent.");
  });
