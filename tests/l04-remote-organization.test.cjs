"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const v8 = require("node:v8");
const { remote, organization, both, order, basePath } = require("./fixtures/l04/remote.cjs");
const { withoutReadTime } = require("./fixtures/midway-view.cjs");
const { library } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const organizer = require("../server/rooms/midway-organization.cjs");
const grouping = require("../server/adapters/midway-1942/operational-groups.cjs");

const us = "yorktown-wildcat-1", jp = "akagi-zero-1";
const command = (action, from, extra) => ({ kind: "organization", action, from, ...extra });
const split = from => command("split", from, { count: 4 });
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const parts = (view, id) => Object.values(view.game.flights).filter(g => g.counter.entryId === id);

test("L04 rejects mixed or incomplete remote settings before opening the save directory", async t => {
  const { server, restart } = await remote(t);
  const directory = path.join(server.root, "unopened");
  for (const [options, reason] of [
    [{ MIDWAY_REMOTE_GROUPING: "1", MIDWAY_REMOTE_ORGANIZATION: "0" }, /requires MIDWAY_REMOTE_ORGANIZATION/],
    [{ MIDWAY_REMOTE_GROUPING: "true" }, /must be 0 or 1/],
    [{ MIDWAY_REMOTE_ORGANIZATION: "yes" }, /must be 0 or 1/],
    [{ MIDWAY_PILOT_ORGANIZATION: "1" }, /mix remote and pilot/],
    [{ MIDWAY_PILOT_GROUPING: "1" }, /mix remote and pilot/],
    [{ TRUSTED_PROXY_IP: "" }, /trusted proxy/],
    [{ TRUSTED_PROXY_IP: "invalid" }, /Invalid TRUSTED_PROXY_IP/],
    [{ PUBLIC_ORIGIN: "http://127.0.0.1" }, /HTTPS/],
    [{ PUBLIC_ORIGIN: "https://example.test/unexpected" }, /HTTPS/],
    [{ PUBLIC_BASE_PATH: "" }, /dedicated base path/],
    [{ MIDWAY_PAYMENTS_FILE: "" }, /P1/],
    [{ MIDWAY_SUPABASE_AUTH_URL: "", MIDWAY_SUPABASE_PUBLISHABLE_KEY: "", MIDWAY_SESSION_SECRET_FILE: "" },
      /email sign-in/],
    [{ MIDWAY_PUBLIC_DEMO_ONLY: "1" }, /demo-only/],
    [{ MIDWAY_PILOT_LOGIN: "1" }, /email sign-in/]
  ]) {
    await assert.rejects(restart({ ...both, ...options, DATA_DIR: directory }), reason);
    assert.ok(!fs.existsSync(directory));
  }
});

function ordinary(view) {
  assert.equal(view.saveVersion, 1);
  assert.equal(view.historyVersion, 1);
  assert.equal(view.game.organization, undefined);
  assert.equal(view.game.operationalGroups, undefined);
}

test("L04 preserves standard saves and recovers new organized rooms in every mode", async t => {
  const { login, create, restart, server } = await remote(t, {});
  let host = await login("host");
  const original = await create(host);
  ordinary(await original.view(host));
  const standard = [original, await create(host, "demo"), await create(host, "ai")];
  const before = standard.map(room => room.bytes());
  await restart(organization);
  host = await login("host");
  for (const [index, room] of standard.entries()) {
    ordinary(await room.view(host));
    assert.ok(room.bytes().equals(before[index]));
    ordinary(await room.act(host, split(us), 422));
  }

  const solo = [];
  for (const mode of ["demo", "ai"]) {
    const room = await create(host, mode);
    const divided = await room.act(host, split(us));
    assert.equal(divided.saveVersion, 2);
    assert.equal(divided.historyVersion, 2);
    assert.deepEqual(parts(divided, us).map(g => g.count), [9, 4]);
    assert.equal(divided.game.operationalGroups, undefined);
    await room.act(host, split(jp), 422);
    solo.push({ room, divided, saved: room.bytes() });
  }
  const room = await create(host);
  const divided = await room.act(host, split(us));
  assert.equal(divided.saveVersion, 2);
  assert.equal(divided.game.operationalGroups, undefined);
  const saved = room.bytes();
  await restart({});
  host = await login("host");
  ordinary(await original.view(host));
  assert.equal((await room.view(host, 409)).error, "incompatible_room");
  assert.equal((await room.view(await login("other"), 404)).error, "missing");
  for (const { room } of solo) assert.equal((await room.view(host, 409)).error, "incompatible_room");
  await server.stop();
  assert.ok(room.bytes().equals(saved));
  for (const { room, saved } of solo) assert.ok(room.bytes().equals(saved));
  await restart(both);
  host = await login("host");
  const restored = await room.view(host);
  assert.deepEqual(restored.game.operationalGroups, []);
  assert.deepEqual(parts(restored, us), parts(divided, us));
  for (const room of standard) ordinary(await room.view(host));
  for (const { room, divided } of solo) {
    const restored = await room.view(host);
    assert.deepEqual(restored.game.operationalGroups, []);
    assert.deepEqual(parts(restored, us), parts(divided, us));
    assert.equal(restored.invite, null);
  }
});

test("L04 remote recovery never adopts or expires an organized local demo", async t => {
  const { login, restart, server, request } = await remote(t);
  const guest = await login("one");
  await restart({ NODE_ENV: "test", PUBLIC_ORIGIN: "http://127.0.0.1", TRUSTED_PROXY_IP: "", MIDWAY_PILOT_ORGANIZATION: "1" });
  const { data: { id } } = await server.request(basePath + "/api/partidas", guest,
    { mode: "demo", side: "us", speed: 1 }, 201);
  const file = path.join(server.saves, id + ".bin");
  await server.stop();
  const demo = v8.deserialize(fs.readFileSync(file));
  assert.equal(demo.saveVersion, 2);
  demo.activeAt = 0;
  const bytes = v8.serialize(demo);
  fs.writeFileSync(file, bytes);
  await restart();
  await request("/api/partida/" + id + "/estado", guest, undefined, 409);
  await server.stop();
  assert.ok(fs.readFileSync(file).equals(bytes));
});

test("A demo Task Force requires two eligible ships from the human fleet", () => {
  const { engine } = createCatalog({ library }).main.current;
  const route = [{ x: 130, y: 120 }];
  const usDemo = engine.create({ human: "us", computerSide: "jp", demo: true });
  engine.start(usDemo);
  for (const ids of [["yorktown"], ["yorktown", "midway"], ["yorktown", "enterprise"], ["yorktown", "akagi"]]) {
    assert.equal(engine.taskForces.command(usDemo, "us", { action: "create", ids, route }), false);
  }
  assert.deepEqual(engine.taskForces.view(usDemo, "us"), []);

  const jpDemo = engine.create({ human: "jp", computerSide: "us", demo: true });
  engine.start(jpDemo);
  const ids = ["akagi", "kaga"];
  assert.equal(engine.taskForces.command(jpDemo, "jp", { action: "create", ids, route }), true);
  assert.deepEqual(engine.taskForces.view(jpDemo, "jp")[0].memberIds, ids);
});

test("L04 proxy traffic still needs a current P1 grant, an authenticated account and its own seat", async t => {
  const { server, request, login, create, restart } = await remote(t);
  const host = await login("host"), guest = await login("one"), other = await login("other");
  await request("/api/partidas", guest, { side: "us", mode: "pvp", speed: 1 }, 403);
  const room = await create(host);
  const { invite } = await room.view(host);
  await room.call("entrar", null, { invite }, 403);
  await room.call("entrar", guest, { invite, side: "us" }, 403);
  const japanese = await room.call("entrar", guest, { invite });
  assert.equal(japanese.game.human, "jp");
  await room.call("entrar", other, { invite }, 403);
  const initial = await room.view(host);
  assert.equal(initial.invitationQuota.used, 1);
  const input = order(initial, split(us));
  const saved = room.bytes();
  for (const [cookie, status] of [[null, 401], [room.seat, 403], [other + "; " + room.seat, 401]]) {
    await room.view(cookie, status);
    await room.call("orden", cookie, input, status);
  }
  await room.call("orden", host, { ...input, side: "jp" }, 403);
  await room.call("orden", host, input, 403, { Origin: "https://other.example.test" });
  const tag = (await request("/api/access", host)).headers["x-midway-view"];
  await room.call("orden", guest, input, 401, { "X-Midway-View": tag });
  for (const headers of [{}, { "X-Midway-Client-IP": "invalid" },
    { "X-Midway-Client-IP": "127.0.0.1", "X-Forwarded-Proto": "http" }]) {
    await server.request(basePath + room.api + "/orden", host, input, 403, headers);
  }
  assert.ok(room.bytes().equals(saved));
  const denied = await room.act(guest, split(us), 422);
  assert.deepEqual(denied.game, japanese.game);
  const deniedHost = await room.act(host, split(jp), 422);
  assert.deepEqual(deniedHost.game, initial.game);
  const own = order(denied, split(jp));
  const divided = await room.call("orden", guest, own);
  assert.deepEqual(parts(divided, jp).map(g => g.count), [8, 4]);
  assert.equal(digest(withoutReadTime(await room.view(host))), digest(withoutReadTime(deniedHost)));
  const after = room.bytes();
  const guestId = "supabase:" + server.users["one@example.test"];
  server.store.accounts[guestId] = { enabled: false };
  server.saveStore();
  await room.call("orden", guest, own, 403);
  assert.equal((await room.view(host)).game.human, "us");
  delete server.store.accounts[guestId];
  server.host.enabled = false;
  server.saveStore();
  await room.call("orden", host, order(deniedHost, split(us)), 403);
  await room.call("orden", guest, own, 403);
  await room.view(guest, 403);
  server.host.enabled = true;
  server.saveStore();
  await request("/api/access/email/logout", host, {});
  await room.view(guest, 403);
  await room.view(host, 403);
  assert.ok(room.bytes().equals(after));
  const config = path.join(server.root, "p1.json");
  const p1 = JSON.parse(fs.readFileSync(config));
  fs.writeFileSync(config, JSON.stringify({ ...p1, developers: {} }));
  await restart();
  await room.view(await login("host"), 403);
  await room.call("orden", guest, own, 403);
  fs.writeFileSync(config, JSON.stringify(p1));
  await restart({ ...both, TRUSTED_PROXY_IP: "127.0.0.2" });
  await room.view(await login("host"), 403);
  assert.ok(room.bytes().equals(after));
});

// Use the same stopped-writer acceleration as T06H after the live group check.
// No changes to the deployment, clock rate, rules, outcome or authorization.
async function finish(server, room) {
  await server.stop();
  const saved = v8.deserialize(room.bytes());
  const catalog = createCatalog({ library });
  const context = catalog.context(saved);
  organizer.recover(context, saved, room.id, true);
  const ops = serverOperations();
  const capture = grouping.withGroups(ops.capture(catalog.context), catalog.context);
  const { engine } = context;
  while (saved.state.phase === "play") {
    engine.tick(saved.state);
    saved.version++;
    if (saved.state.phase === "end" || saved.state.time % 1 === 0 || organizer.changedHome(saved)) capture(saved);
    assert.ok(saved.state.time <= engine.LIMIT);
  }
  ops.persist(saved, server.saves, fs, v8, path);
}

test("L04 plays both perspectives through a live formation, restart, reassignment and full replay",
  { timeout: 100000 }, async t => {
    const { server, request, restart, login, create } = await remote(t);
    let host = await login("host");
    const guest = await login("one");
    const room = await create(host, "pvp", 4);
    const { invite } = await room.view(host);
    const initial = await room.call("entrar", guest, { invite });
    const opening = await room.view(host);
    const definitions = {
      1: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
      4: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279"
    };
    assert.ok(Object.hasOwn(definitions, opening.scenario.version), "Unverified L04 scenario version");
    assert.equal(opening.definition.sha256, definitions[opening.scenario.version]);
    const division = order(opening, split(us));
    const divided = await room.call("orden", host, division);
    const child = parts(divided, us)[1].id;
    assert.deepEqual(parts(divided, us).map(g => g.count), [9, 4]);
    assert.equal(digest(withoutReadTime(await room.view(guest))), digest(withoutReadTime(initial)));
    const moved = await room.act(host, command("reorganize", us, { to: child, count: 2 }));
    assert.deepEqual(parts(moved, us).map(g => g.count), [7, 6]);
    const reunited = await room.act(host, command("merge", child, { to: us }));
    assert.deepEqual(parts(reunited, us).map(g => g.count), [13]);
    assert.equal(reunited.game.flights[child], undefined);
    await room.act(host, { kind: "ready" });
    await room.act(guest, { kind: "ready" });
    const pair = ["akagi-val-1", "akagi-val-2"];
    const group = { side: "jp", memberIds: pair };
    const sent = await room.act(guest, { kind: "order", ids: pair, order: { kind: "attack", target: "midway" } });
    assert.deepEqual(sent.accepted, pair);
    const transfer = await room.act(host, command("reassign", us, { assignmentId: "midway" }));
    assert.equal(transfer.game.flights[us].transferDestination, "midway");
    assert.equal(transfer.game.flights[us].counter.assignmentId, "yorktown");

    // Let the real listener form and sample the wave while both seats poll.
    let live;
    do {
      await wait(1000);
      const american = await room.view(host);
      assert.deepEqual(american.game.operationalGroups, []);
      assert.ok(pair.every(id => !JSON.stringify(american.game).includes(id)));
      live = await room.view(guest);
      assert.equal(live.paused, false);
    } while (live.game.time < 7);
    assert.deepEqual(live.game.operationalGroups, [group]);
    assert.ok(!JSON.stringify(live.game).includes(child));
    await room.call("repeticion", guest, undefined, 403);
    await room.act(host, { kind: "pause", paused: false });
    const paused = await room.act(guest, { kind: "pause", paused: false });
    assert.ok(paused.paused);

    await restart();
    await room.view(host, 403);
    await room.view(guest, 403);
    host = await login("host");
    for (const [cookie, side] of [[host, "us"], [guest, "jp"]]) {
      const { data: { games } } = await request("/api/partidas", cookie);
      assert.deepEqual(games.map(game => [game.id, game.side]), [[room.id, side]]);
      const reentry = await room.call("entrar", cookie, { side });
      assert.equal(reentry.game.human, side);
      assert.equal(reentry.game.time, paused.game.time);
      assert.deepEqual(reentry.game.operationalGroups, side === "jp" ? [group] : []);
    }
    const retry = await room.call("orden", host, division);
    assert.equal(retry.invitationQuota.used, 1);
    assert.equal(retry.game.flights[child], undefined);
    assert.equal(retry.game.flights[us].count, 13);
    await room.call("orden", host, order(opening, split(us)), 409);
    await room.act(host, split(us), 422);

    await finish(server, room);
    await restart();
    host = await login("host");
    assert.equal((await room.view(host)).game.phase, "end");
    await room.call("repeticion", await login("other"), undefined, 401);
    const replay = await room.call("repeticion", host);
    assert.equal(replay.historyVersion, 2);
    assert.equal(digest(await room.call("repeticion", guest)), digest(replay));
    const events = replay.audit.filter(e => e.kind === "organization");
    assert.deepEqual(events.map(e => e.action), ["split", "reorganize", "merge", "reassign"]);
    assert.equal(events[0].childId, child);
    const { frames } = replay;
    assert.ok(frames.every(frame => !("activeWaves" in frame)));
    assert.ok(frames.some(frame => frame.flights.some(g => g.id === us && g.counter.assignmentId === "midway")));
    assert.deepEqual(frames.find(frame => frame.operationalGroups)?.operationalGroups, [group]);
    assert.equal(frames.at(-1).time, 420);
    await restart(organization);
    host = await login("host");
    const hidden = await room.call("repeticion", host);
    assert.ok(hidden.frames.every(f => !("operationalGroups" in f) && !("activeWaves" in f)));
    await restart();
    await login("host");
    assert.equal(digest(await room.call("repeticion", guest)), digest(replay));
  });
