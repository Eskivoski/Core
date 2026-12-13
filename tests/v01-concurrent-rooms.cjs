"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");
const { setup, turn, command, persisted } = require("./fixtures/v01/rooms.cjs");

const ready = { kind: "ready" };
const pause = paused => ({ kind: "pause", paused });
const statuses = results => results.map(r => r.status);

async function invitations(t, { p, first, second, host, guest, third, batch, games, modes }) {
  const rooms = [first, second];
  const initial = await Promise.all(rooms.map(room => room.open(host, "us")));
  const tokens = initial.map(view => view.invite);
  assert.ok(tokens.every(token => /^[a-f0-9]{48}$/.test(token)) && tokens[0] !== tokens[1]);
  assert.ok(initial.every(view => !view.joined && view.invitationQuota.used === 0));
  const crossed = await batch(rooms.map((room, i) => room.join(guest, tokens[1 - i])));
  assert.deepEqual(statuses(crossed), [403, 403]);
  const joins = await batch(rooms.map((room, i) => room.join(guest, tokens[i])));
  assert.deepEqual(statuses(joins).sort(), [200, 409]);
  const index = statuses(joins).indexOf(200);
  const naval = rooms[index], other = rooms[1 - index];
  assert.deepEqual(joins[1 - index].data, { error: "invitation_scenario" });
  const jp = joins[index].data;
  assert.equal(jp.roomId, naval.id);
  assert.equal(jp.game.human, "jp");
  assert.equal(jp.invite, null);
  assert.equal(jp.invitationQuota, undefined);
  const [us, waiting] = await Promise.all([naval.open(host, "us"), other.open(host, "us")]);
  assert.ok(us.joined && us.invite === null && !waiting.joined && waiting.invite === tokens[1 - index]);
  const quota = { ...initial[index].invitationQuota, limit: 3, used: 1, scenarioUsed: true };
  assert.deepEqual(us.invitationQuota, quota);
  assert.deepEqual(waiting.invitationQuota, quota);
  const before = [naval.hash(), other.hash()];
  const retry = await batch([naval.join(third, tokens[index]), naval.join(guest, tokens[index]),
    other.join(guest, tokens[1 - index])]);
  assert.deepEqual(statuses(retry), [403, 200, 409]);
  assert.deepEqual(retry[1].data, jp);
  assert.deepEqual([naval.hash(), other.hash()], before);
  await p.request(other.url("estado"), guest, undefined, 401);
  await games(third, []);
  assert.deepEqual(await modes(third), []);
  t.diagnostic("Crossed invitations denied. Concurrent sponsorships consumed one slot. Re-entry preserved both files");
  return { naval, other, us, jp, waiting };
}

async function tick(room, host, time) {
  const timeout = AbortSignal.timeout(10000);
  for (;;) {
    const view = await room.open(host, "us");
    assert.ok(view.game.phase === "play" && !view.paused);
    if (view.game.time > time) return view.game.time;
    await delay(100, null, { signal: timeout });
  }
}

function privateRound(first, second, seat) {
  assert.notEqual(first.roomId, second.roomId);
  assert.notEqual(first.epoch, second.epoch);
  assert.equal(first.game.active, "raf");
  assert.equal(first.revision, Number(seat === "lw"));
  assert.deepEqual(first.game.history, []);
  // With opposite pending sectors, even nested fields must be identical.
  assert.deepEqual(first, { ...second, roomId: first.roomId, epoch: first.epoch });
}

function recovered(before, after) {
  assert.notEqual(after.epoch, before.epoch);
  assert.ok(isDeepStrictEqual(after, { ...before, epoch: after.epoch }), "Changed private view after recovery");
}

test("V01 concurrent grants, room isolation and recovery with two different pending choices",
  { timeout: 60000 }, async t => {
    const pilot = await setup(t);
    const { p, login, batch, host, guest, third, a, b, games, setRAF, modes } = pilot;
    const { naval, other, us, jp, waiting } = await invitations(t, pilot);
    const rooms = [naval, other, a, b];
    const [lwA, lwB, rafA] = await Promise.all([a.open(guest, "lw"), b.open(guest, "lw"), a.open(host, "raf")]);
    assert.equal(new Set([us, jp, waiting, lwA, lwB, rafA].map(view => view.epoch)).size, 6);
    const left = turn(lwA), right = turn(lwB, 1);
    assert.notEqual(left.order.sectorId, right.order.sectorId);
    const initial = persisted(p, naval, rooms);
    const crossed = await batch([
      a.order(guest, right), b.order(guest, left), a.order(host, left), a.order(third, left),
      other.order(host, command(us, ready)), naval.order(host, command(waiting, ready)),
      naval.order(guest, { ...command(jp, ready), side: "us" })
    ]);
    assert.deepEqual(statuses(crossed), [409, 409, 409, 403, 409, 409, 403]);
    for (const result of crossed.slice(0, 3)) assert.deepEqual(result.data, { error: "rejected" });
    for (const room of [naval, a]) {
      const wrong = room === a ? naval : a;
      await p.request(room.url("estado").replace(room.id, wrong.id), host, undefined, 404);
    }
    assert.deepEqual(persisted(p, naval, rooms), initial);

    // Both seats can advance independently, but two distinct US commands
    // for the same revision must not toggle readiness twice.
    const commands = [command(us, ready), command(us, ready)];
    const start = await batch([naval.order(host, commands[0]), naval.order(host, commands[1]),
      naval.order(guest, command(jp, ready)), a.order(guest, left), b.order(guest, right)]);
    assert.deepEqual(statuses(start.slice(0, 2)).sort(), [200, 409]);
    assert.deepEqual(statuses(start.slice(2)), [200, 200, 200]);
    const accepted = commands[statuses(start).indexOf(200)];
    const pending = await Promise.all([a.open(host, "raf"), b.open(host, "raf"),
      a.open(guest, "lw"), b.open(guest, "lw")]);
    privateRound(pending[0], pending[1], "raf");
    privateRound(pending[2], pending[3], "lw");
    assert.deepEqual(start.slice(3).map(r => r.data), pending.slice(2));
    const [now, rival] = await Promise.all([naval.open(host, "us"), naval.open(guest, "jp")]);
    for (const view of [now, rival]) {
      assert.deepEqual(view.ready, { us: true, jp: true });
      assert.equal(view.revision, 1);
      assert.equal(view.game.phase, "play");
    }
    assert.equal(other.hash(), initial.saves[1]);
    const time = await tick(naval, host, now.game.time);
    const replies = pending.slice(0, 2).map(view => turn(view));
    const before = [a.hash(), b.hash()];
    const changed = await batch([a.order(host, replies[0]), b.order(host, replies[1]),
      naval.order(host, command(now, pause(false))), naval.order(guest, command(rival, pause(false))),
      other.order(host, command(waiting, ready))], () => setRAF(false));
    assert.deepEqual(statuses(changed), [403, 403, 200, 200, 200]);
    for (const result of changed.slice(0, 2)) assert.deepEqual(result.data, { error: "access" });
    assert.deepEqual([a.hash(), b.hash()], before);
    const hostGames = [[naval, "us", "play"], [other, "us", "setup"]];
    const lwGames = [[a, "lw", "play"], [b, "lw", "play"]];
    const guestGames = [[naval, "jp", "play"], ...lwGames];
    async function revoked(cookie) {
      assert.deepEqual(await modes(cookie), []);
      assert.deepEqual(await modes(guest), ["local"]);
      for (const room of [a, b]) await p.request(room.url("estado"), cookie, undefined, 403);
    }
    async function visible(cookie) {
      return Promise.all([naval.open(cookie, "us"), naval.open(guest, "jp"), other.open(cookie, "us"),
        a.open(guest, "lw"), b.open(guest, "lw")]);
    }
    await revoked(host);
    const saved = await visible(host);
    assert.ok(saved[0].paused && saved[0].pauseReason === "agreed" && saved[0].game.time >= time);
    assert.equal(saved[0].revision, 2);
    assert.equal(saved[1].revision, 2);
    assert.equal(saved[2].revision, 1);
    assert.deepEqual(saved[2].ready, { us: true, jp: false });
    assert.deepEqual(saved.slice(3), pending.slice(2));
    const lists = await Promise.all([games(host, hostGames), games(guest, guestGames)]);
    const snapshot = persisted(p, naval, rooms);
    assert.equal(snapshot.profiles, initial.profiles);
    assert.equal(snapshot.invitations, initial.invitations);
    assert.notEqual(snapshot.grants, initial.grants);
    t.diagnostic("Two distinct pending choices hidden. In-flight RAF writes denied while both Midway rooms advanced");

    await p.start();
    // P1 developer verification is process-local. Neither a stale host
    // session nor a sponsored guest can use Midway until re-verification.
    await revoked(host);
    await Promise.all([games(host, []), games(guest, lwGames), games(third, []),
      ...[host, guest].map(cookie => p.request(naval.url("estado"), cookie, undefined, 403))]);
    const renewed = await login("host");
    await revoked(renewed);
    assert.deepEqual(await Promise.all([games(renewed, hostGames), games(guest, guestGames)]), lists);
    await Promise.all([naval.open(renewed, "us"), naval.open(guest, "jp")]); // Restore volatile presence.
    const restored = await visible(renewed);
    restored.forEach((view, i) => recovered(saved[i], view));
    assert.deepEqual(persisted(p, naval, rooms), snapshot);
    t.diagnostic("Restart preserved four saves, three profiles, one sponsorship, revoked grants, lists and views");

    setRAF(true);
    assert.deepEqual(await modes(renewed), ["local"]);
    await games(renewed, [...hostGames, [a, "raf", "play"], [b, "raf", "play"]]);
    const [raf, otherRAF] = await Promise.all([a.open(renewed, "raf"), b.open(renewed, "raf")]);
    recovered(pending[0], raf);
    recovered(pending[1], otherRAF);
    const stale = await batch([a.order(renewed, replies[0]), b.order(renewed, replies[1]),
      naval.order(renewed, command(saved[0], pause(true))), naval.order(renewed, accepted)]);
    assert.deepEqual(statuses(stale), [409, 409, 409, 200]);
    assert.deepEqual(stale[3].data, restored[0]); // Exact retry returns its receipt without applying again.
    assert.deepEqual(persisted(p, naval, rooms), { ...snapshot, grants: initial.grants });
    const resolve = await batch([a.order(renewed, turn(raf)), b.order(renewed, turn(otherRAF)),
      naval.order(renewed, command(restored[0], pause(true))), naval.order(guest, command(restored[1], pause(true)))]);
    assert.deepEqual(statuses(resolve), [200, 200, 200, 200]);
    for (const [i, room] of [a, b].entries()) {
      const view = resolve[i].data;
      assert.equal(view.revision, 1);
      assert.equal(view.game.history.length, 1);
      const [round] = view.game.history;
      assert.equal(round.lw.sectorId, [left, right][i].order.sectorId);
      assert.equal(round.raf.sectorId, replies[i].order.sectorId);
      assert.equal(round.winner, i === 0 ? "raf" : "lw");
      assert.deepEqual((await room.open(guest, "lw")).game.history, view.game.history);
    }
    const resumed = await tick(naval, renewed, saved[0].game.time);
    assert.equal(other.hash(), snapshot.saves[1]);
    t.diagnostic("Old epochs rejected, exact retry idempotent. Opposite results and live Midway clock " +
      saved[0].game.time + " -> " + resumed);

    // Removing the host's developer session withdraws sponsorship. The
    // guest can still play as LW, with the other air room left untouched.
    const unchanged = b.hash();
    const [active, japan] = await Promise.all([a.open(guest, "lw"), naval.open(guest, "jp")]);
    await p.request(p.basePath + "/api/access/email/logout", renewed, {});
    const withdrawn = await batch([naval.order(guest, command(japan, pause(false))), a.order(guest, turn(active))]);
    assert.deepEqual(statuses(withdrawn), [403, 200]);
    assert.deepEqual(withdrawn[0].data, { error: "access" });
    assert.equal(withdrawn[1].data.revision, active.revision + 1);
    await games(guest, lwGames);
    assert.equal(b.hash(), unchanged);
    assert.equal(other.hash(), snapshot.saves[1]);
    t.diagnostic("After host logout JP lost sponsorship while LW advanced only the selected air room");
  });
