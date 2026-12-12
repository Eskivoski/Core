"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { supervise } = require("./fixtures/t05f/supervisor.cjs");

const ready = { kind: "ready" };
const first = { action: "advance", target: "nube" };
const request = ({ epoch, revision }, order) => ({ epoch, revision, order });
const advance = view => view.game.aircraft.flatMap(unit => unit.actions)
  .find(choice => choice.enabled && choice.order.action === "advance").order;

async function denied(client, room, command, status, options) {
  await client.open(room, status, options);
  await client.submit(room, command, status, options);
}

test("T05F serves only the current seat and rejects misplaced sessions, keys, routes and orders", async t => {
  const { naval, circuit, alex, blair, outsider, unchanged } = await supervise(t);
  const intact = unchanged();
  const us = await alex.open(naval);
  const sol = await alex.open(circuit);
  const luna = await blair.open(circuit);
  const jp = await blair.open(naval);
  assert.equal(new Set([us, jp, luna, sol].map(view => view.epoch)).size, 4);
  for (const field of ["bases", "flights"]) {
    const own = new Set(us.game[field].map(unit => unit.id));
    assert.ok(own.size && jp.game[field].length && jp.game[field].every(unit => !own.has(unit.id)));
  }
  assert.deepEqual(luna.game.capabilities.actions, ["advance", "circle"]);
  assert.deepEqual(advance(luna), first);
  assert.ok(sol.game.aircraft.find(unit => unit.id === "sol").actions.every(choice => !choice.enabled));

  const start = request(us, ready);
  const fly = request(luna, first);
  for (const [client, room, other, command, account, opponent] of [
    [alex, naval, circuit, start, "test-alex", "test-blair"],
    [blair, circuit, naval, fly, "test-blair", "test-alex"]
  ]) {
    await denied(client, room, command, 401, { headers: { cookie: "" } });
    await denied(client, room, command, 403, { headers: { "x-t05f-seat": "" } });
    await denied(client, room, command, 403, { keyFrom: other });
    await denied(client, room, command, 403, { asSeatOf: opponent });
    await denied(outsider, room, command, 403, { asSeatOf: account });
    const crossed = other.path.replace(other.id, room.id);
    await client.open(room, 404, { path: crossed });
    await client.submit(room, command, 404, { path: crossed + "/orders" });
    await client.open(room, 404, { path: room.path + "?viewer=" + opponent });
  }
  for (const path of ["/", "/rooms", "/api/partidas", "/catalog.json", "/access.json",
    "/circuit/rooms", circuit.path + "/replay", circuit.path + "/config.js", circuit.path + "/units.js"]) {
    await blair.open(circuit, 404, { path });
  }
  await alex.submit(naval, start, 404, { path: naval.path + "/tick" });
  await alex.submit(naval, start, 403, { headers: { origin: "https://other.example" } });
  await alex.submit(naval, start, 400, { headers: { "content-type": "text/plain" } });
  await alex.submit(naval, "x".repeat(4097), 400);
  await alex.submit(naval, request(jp, ready), 409);
  await alex.submit(naval, request(sol, ready), 409);
  await alex.submit(naval, request(us, first), 409);
  await alex.submit(naval, request(us, { kind: "tick" }), 409);
  await alex.submit(circuit, request(sol, first), 409);
  for (const invalid of [request(sol, first), request(jp, first), request(luna, ready),
    { ...fly, actor: "sol" }, { ...fly, viewer: "sol" }, { ...fly, roomId: naval.id },
    { ...fly, revision: 1 }, { ...fly, order: { ...first, actor: "sol" } }]) {
    await blair.submit(circuit, invalid, 409);
  }
  intact();
  assert.deepEqual(await alex.open(naval), us);
  assert.deepEqual(await blair.open(circuit), luna);
});

test("T05F alternates HTTP turns and clock steps, then requires a new view on both archived releases", async t => {
  const { naval, circuit, alex, blair, tick, restart, unchanged } = await supervise(t);
  const start = request(await alex.open(naval), ready);
  const waiting = await alex.submit(naval, start);
  assert.equal(waiting.revision, 1);
  assert.equal(waiting.game.phase, "setup");
  const noRepeat = unchanged();
  await alex.submit(naval, start, 409);
  noRepeat();

  const luna = await blair.open(circuit);
  const stillWaiting = unchanged(naval);
  const turn = await blair.submit(circuit, request(luna, advance(luna)));
  assert.equal(turn.game.active, "sol");
  stillWaiting();
  const stillSol = unchanged(circuit);
  const jp = await blair.submit(naval, request(await blair.open(naval), ready));
  assert.equal(jp.game.phase, "play");
  await tick();
  stillSol();

  const us = await alex.open(naval);
  assert.equal(us.game.time, 0.25);
  assert.equal(us.revision, waiting.revision);
  const stopped = unchanged(naval);
  const sol = await alex.open(circuit);
  assert.equal(sol.revision, 0);
  const half = await alex.submit(circuit, request(sol, { action: "circle" }));
  assert.equal(half.game.active, "luna");
  stopped();
  const before = await blair.open(circuit);
  const pending = request(before, advance(before));
  assert.deepEqual(pending.order, { action: "advance", target: "arco" });
  const intact = unchanged();
  await restart();
  await blair.submit(circuit, pending, 409);
  const current = await blair.open(circuit);
  const reopened = await alex.open(naval);
  for (const [old, fresh] of [[before, current], [us, reopened]]) {
    assert.notEqual(fresh.epoch, old.epoch);
    assert.deepEqual(fresh, { ...old, epoch: fresh.epoch });
  }
  intact();

  const next = await blair.submit(circuit, request(current, pending.order));
  assert.equal(next.revision, 2);
  assert.equal(next.game.history.length, 3);
  const lastTurn = unchanged(circuit);
  for (let i = 0; i < 3; i++) await tick();
  const minute = await blair.open(naval);
  assert.equal(minute.game.time, 1);
  assert.equal(minute.game.phase, "play");
  lastTurn();
  const clock = unchanged(naval);
  const last = await alex.open(circuit);
  const final = await alex.submit(circuit, request(last, advance(last)));
  assert.deepEqual(final.game.route, ["nube", "arco"]);
  assert.deepEqual(final.game.aircraft.map(unit => unit.score), [2, 1]);
  assert.equal(final.game.result.winner, "luna");
  assert.deepEqual((await blair.open(circuit)).game, final.game);
  clock();
});

test("T05F revoking one reference stops both reads and orders for that session alone", async t => {
  const { naval, circuit, blair, secondBlair, alex, unchanged } = await supervise(t);
  const luna = await blair.open(circuit);
  const jp = await blair.open(naval);
  const intact = unchanged();
  blair.invalidate();
  await denied(blair, circuit, request(luna, first), 401);
  await denied(blair, naval, request(jp, ready), 401);
  const back = await secondBlair.open(circuit);
  assert.deepEqual(back, luna);
  assert.deepEqual(await secondBlair.open(naval), jp);
  assert.equal((await alex.open(naval)).game.ready, false);
  intact();
  const clock = unchanged(naval);
  assert.equal((await secondBlair.submit(circuit, request(back, first))).revision, 1);
  clock();
  const race = unchanged(circuit);
  assert.equal((await alex.submit(naval, request(await alex.open(naval), ready))).revision, 1);
  race();
});

test("T05F a revoked circuit grant blocks that pilot across sessions and leaves Midway playable", async t => {
  const { naval, circuit, blair, secondBlair, alex, unchanged } = await supervise(t);
  const luna = await blair.open(circuit);
  const sol = await alex.open(circuit);
  const jp = await blair.open(naval);
  const intact = unchanged();
  blair.revoke(circuit);
  for (const client of [blair, secondBlair]) await denied(client, circuit, request(luna, first), 403);
  assert.deepEqual(await alex.open(circuit), sol);
  assert.deepEqual(await blair.open(naval), jp);
  intact();
  const race = unchanged(circuit);
  const waiting = await blair.submit(naval, request(jp, ready));
  assert.equal(waiting.revision, 1);
  race();
});

test("T05F losing the Midway host grant closes both seats but allows the next circuit turn", async t => {
  const { naval, circuit, alex, blair, unchanged } = await supervise(t);
  const us = await alex.open(naval);
  const jp = await blair.open(naval);
  await blair.submit(circuit, request(await blair.open(circuit), first));
  const sol = await alex.open(circuit);
  const both = unchanged();
  alex.revoke(naval);
  await denied(alex, naval, request(us, ready), 403);
  await denied(blair, naval, request(jp, ready), 403);
  assert.deepEqual(await alex.open(circuit), sol);
  both();
  const fleet = unchanged(naval);
  const next = await alex.submit(circuit, request(sol, advance(sol)));
  assert.equal(next.game.active, "luna");
  fleet();
});

test("T05F a missing circuit archive preserves the save and leaves Midway available", async t => {
  const { naval, circuit, alex, blair, restart, unchanged } = await supervise(t);
  const luna = await blair.open(circuit);
  const intact = unchanged();
  await restart({ archiveCircuit: false });
  await denied(blair, circuit, request(luna, first), 404);
  const us = await alex.open(naval);
  intact();
  const race = unchanged(circuit);
  assert.equal((await alex.submit(naval, request(us, ready))).revision, 1);
  race();
  await restart();
  const restored = await blair.open(circuit);
  assert.equal((await blair.submit(circuit, request(restored, first))).revision, 1);
});
