"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, midway, synthetic, bases, variant, catalog, temporary, fixture } = require("./scenario-fixture.cjs");

const selection = id => "?scenarioId=" + id;
const creation = scenarioId => ({ scenarioId, mode: "pvp", side: "us", speed: 4 });
const order = ({ epoch, revision }, cmd) => ({ epoch, revision, cmd, id: randomUUID() });
const config = "/midway-configuration.js";
const art = "/unit-art.js";
const list = "/pilot/api/partidas";

async function create(request, host, scenario) {
  const base = bases[scenario];
  const { data: { id }, cookie } = await request(base + "/api/partidas", host, creation(scenario), 201);
  const api = base + "/api/partida/" + id;
  assert.ok(cookie.includes("Path=" + api + ";"));
  const state = (account, status) => request(api + "/estado", account, undefined, status).then(r => r.data);
  const initial = await state(host);
  assert.equal(initial.scenario.id, scenario);
  assert.ok(initial.invite);
  return { id, api, state, initial, join: (account, status) =>
    request(api + "/entrar", account, { invite: initial.invite }, status).then(r => r.data) };
}

test("catalog rejects ambiguity and accepts only preloaded definitions", t => {
  const root = temporary(t);
  const dir = variant(root, "first", 2, 2);
  const file = catalog(root, dir);
  const read = () => createCatalog({ file, library });
  const entries = JSON.parse(fs.readFileSync(file));
  assert.equal(read().resolve("/test/api/access").route.id, synthetic);
  for (const launchBase of ["./", "api/", "web/", "partida/", "/a/", "../", "test", "a?b/"]) {
    fs.writeFileSync(file, JSON.stringify([entries[0], { ...entries[1], launchBase }]));
    assert.throws(read);
  }
  fs.writeFileSync(file, JSON.stringify([...entries, { ...entries[1], launchBase: "extra/" }]));
  assert.throws(read, /duplicate/);
  catalog(root, dir, [dir]);
  assert.throws(read, /Duplicate scenario definition/);
  catalog(root, dir);
  const manifest = path.join(dir, "scenarios", synthetic, "scenario.json");
  fs.writeFileSync(manifest, JSON.stringify({ ...JSON.parse(fs.readFileSync(manifest)), rulesVersion: 999 }));
  assert.throws(read, /Unsupported ruleset/);
});

test("paths, creation, seat, permissions, operations and listing are scoped to each room", async t => {
  const p = await fixture(t);
  const { login, request } = p;
  const [host, one, two] = await Promise.all([login("host", synthetic), login("one"), login("two")]);
  const alt = bases[synthetic];
  const access = alt + "/api/access";
  const { data } = await request(access + selection(synthetic), host);
  assert.equal(data.scenarioId, synthetic);
  assert.equal(data.accountSession, true);
  assert.deepEqual(data.modes, ["demo", "ai", "pvp"]);
  for (const operation of ["send", "verify", "logout"]) {
    const input = { scenarioId: midway, email: "one@example.test", token: "123456" };
    await request(access + "/email/" + operation + selection(synthetic), host, input, 404);
  }
  await request(list, undefined, undefined, 401);
  await request(list, host + "0", undefined, 401);
  await request("/pilot/unknown/api/access?scenarioId=unknown", host, undefined, 404);
  await request(access + selection(synthetic) + "&scenarioId=" + midway, host, undefined, 404);
  for (const suffix of ["/", "/demo", "/api/access", "/api/partidas", config, art]) {
    await request(alt + suffix + selection(midway), host, undefined, 404);
  }
  await request(alt + "/", host, undefined, 404);
  await request(alt + "/demo" + selection(synthetic) + "&version=2", host, undefined, 404);
  await request(list, host, creation(synthetic), 404);
  await request(alt + "/api/partidas", host, { ...creation(synthetic), scenarioId: undefined }, 404);
  await request(alt + "/api/partidas", host, { ...creation(synthetic), definition: {} }, 404);
  await request(alt + "/api/partidas", one, creation(synthetic), 403);
  const [a, b] = await Promise.all([create(request, host, midway), create(request, host, synthetic)]);
  const crossed = b.api.replace(alt, bases[midway]);
  await request("/pilot/partida/" + b.id, host, undefined, 404);
  await request("/old/api/partida/" + b.id + "/migrar", host, {}, 404);
  await request(b.api + "/entrar", one, { invite: a.initial.invite }, 403);
  for (const suffix of ["/estado", config, art, "/repeticion", "/entrar", "/chat", "/orden"]) {
    const post = ["/entrar", "/chat", "/orden"].includes(suffix);
    const input = post ? { invite: b.initial.invite } : undefined;
    await request(crossed + suffix, host, input, 404);
    await request(b.api + suffix + selection(midway), host, input, 404);
    if (post) await request(b.api + suffix, host, { scenarioId: midway }, 404);
    if (!post) await request(b.api + suffix, one, undefined, 401);
  }
  await request(b.api + "/entrar", two, { invite: b.initial.invite, side: "us" }, 403);
  const [guestA, guestB] = await Promise.all([a.join(one), b.join(two)]);
  await a.state(two, 401);
  await b.state(one, 401);
  const page = alt + "/partida/" + b.id + selection(synthetic);
  await request(page, one, undefined, 404);
  await request(page, two);
  await request(b.api + "/chat", two, { side: "us", message: "no", id: randomUUID() }, 403);
  assert.equal(guestB.game.human, "jp");
  assert.equal(guestB.game.bases.yorktown, undefined);
  assert.equal(guestB.game.bases.akagi.hp, 72);
  assert.equal(guestA.game.bases.akagi.hp, 100);
  if (fs.existsSync(path.join(library, "units/visual-profiles.json"))) {
    assert.equal(b.initial.game.bases.yorktown.counter.designation, "old-yorktown");
  }
  assert.notEqual(a.initial.epoch, b.initial.epoch);
  await request(b.api + "/orden", host, order(a.initial, { kind: "ready" }), 409);
  assert.equal((await b.state(host)).ready.us, false);
  await request(b.api + "/chat", host, { message: "wrong", id: randomUUID(), roomId: a.id }, 404);
  await request(b.api + "/chat", two, { message: "only B", id: randomUUID() });
  assert.equal((await b.state(host)).chat[0].text, "only B");
  assert.deepEqual((await a.state(host)).chat, []);
  const games = account => request(list, account).then(r => r.data.games);
  const rows = await games(host);
  assert.deepEqual(rows.map(row => row.scenario), [b.initial.scenario, a.initial.scenario]);
  assert.ok(rows[0].updatedAt >= rows[1].updatedAt);
  assert.deepEqual((await games(one)).map(row => row.id), [a.id]);
  assert.deepEqual((await games(two)).map(row => row.id), [b.id]);

  p.host.subscriptions[synthetic] = { status: "revoked" };
  p.saveStore();
  assert.deepEqual((await request(access, host)).data.modes, ["demo"]);
  for (const account of [host, two]) {
    await b.state(account, 403);
    await request(page, account, undefined, 403);
    await b.join(account, 403);
    for (const suffix of [config, art, "/repeticion"]) await request(b.api + suffix, account, undefined, 403);
    await request(b.api + "/chat", account, {}, 403);
    await request(b.api + "/orden", account, {}, 403);
  }
  assert.deepEqual((await games(host)).map(row => row.id), [a.id]);
  assert.deepEqual(await games(two), []);
  await a.state(host);
  await a.state(one);
});

test("solo games use each manifest's modes and recover on the original verified session", async t => {
  const p = await fixture(t);
  const { login, request } = p;
  const host = await login("host");
  const trial = bases[synthetic];
  const manifest = path.join(p.original, "scenarios", synthetic, "scenario.json");
  const settings = JSON.parse(fs.readFileSync(manifest));
  settings.modes = ["demo", "ai"];
  fs.writeFileSync(manifest, JSON.stringify(settings));
  await p.start();
  assert.deepEqual((await request(trial + "/api/access", host)).data.modes, settings.modes);
  await request(trial + "/api/partidas", host, creation(synthetic), 400);
  const created = [];
  for (const id of [midway, synthetic]) {
    for (const mode of ["demo", "ai"]) {
      const base = bases[id];
      const { data } = await request(base + "/api/partidas", host, { ...creation(id), mode }, 201);
      const api = base + "/api/partida/" + data.id;
      const snapshot = (await request(api + "/estado", host)).data;
      assert.equal(snapshot.game.bases.yorktown.hp, id === synthetic ? 72 : 100);
      assert.equal(Boolean(snapshot.game.bases.enterprise), mode === "ai");
      assert.equal(snapshot.invite, null);
      const start = await request(api + "/orden", host, order(snapshot, { kind: "ready" }));
      assert.equal(start.data.game.phase, "play");
      created.push({ api, snapshot, mode });
    }
  }
  await p.start();
  assert.equal((await request(list, host)).data.games.length, 4);
  for (const { api, snapshot, mode } of created) {
    const { data } = await request(api + "/estado", host);
    assert.deepEqual(data.definition, snapshot.definition);
    assert.equal(data.mode, mode);
    assert.equal(data.paused, true);
    assert.notEqual(data.epoch, snapshot.epoch);
  }
});

test("P1 shared quota, parallel play, exact resources and finished replays survive revision changes", async t => {
  const p = await fixture(t, { payments: true });
  const { login, request } = p;
  let host = await login("host");
  const one = await login("one");
  const two = await login("two");
  const a = await create(request, host, midway);
  const b = await create(request, host, synthetic);
  await a.join(one);
  const quota = (await b.state(host)).invitationQuota;
  assert.equal(quota.used, 1);
  assert.equal(quota.scenarioUsed, false);
  await Promise.all([b.join(two), b.join(two)]);
  for (const room of [a, b]) {
    const { invitationQuota } = await room.state(host);
    assert.deepEqual(invitationQuota, { ...quota, used: 2, scenarioUsed: true });
    assert.equal((await request(room.api + config, host)).data.includes(room.initial.definition.sha256), true);
  }
  const oldArt = (await request(b.api + art, two)).data;
  assert.match(oldArt, /M0 0 L2 2/);
  assert.notEqual((await request(a.api + art, one)).data, oldArt);
  const perform = async (room, account, cmd) =>
    (await request(room.api + "/orden", account, order(await room.state(account), cmd))).data;
  const both = async cmd => Promise.all([[a, one], [b, two]].map(async ([room, guest]) => {
    await room.state(guest); // Presence resets on each server start.
    await perform(room, host, cmd);
    await perform(room, guest, cmd);
  }));
  await both({ kind: "ready" });
  for (let attempt = 0; attempt < 60; attempt++) {
    if ((await a.state(host)).game.time > 0 && (await b.state(host)).game.time > 0) break;
    await delay(75);
  }
  await both({ kind: "pause", paused: false });
  for (const room of [a, b]) {
    const state = await room.state(host);
    assert.ok(state.paused && state.game.time > 0);
    await request(room.api + "/repeticion", host, undefined, 403);
  }
  await p.stop();

  const file = room => path.join(p.saves, room.id + ".bin");
  // Exercise an actual terminal tick without waiting 35 minutes. Preserve
  // both original histories, RNGs, players and revisions.
  for (const [room, minutes] of [[a, 420], [b, 2]]) {
    const saved = v8.deserialize(fs.readFileSync(file(room)));
    assert.deepEqual(saved.definition, room.initial.definition);
    saved.state.time = minutes - 0.25;
    fs.writeFileSync(file(room), v8.serialize(saved));
  }
  const bytes = fs.readFileSync(file(b));
  const changed = variant(p.root, "changed", 2, 3);
  catalog(p.root, changed);
  await p.start();
  host = await login("host");
  const unavailable = await b.state(two, 409);
  assert.equal(unavailable.error, "incompatible_room");
  assert.deepEqual(Object.keys(unavailable).sort(), ["error", "message"]);
  await b.state(one, 404);
  await request(b.api + art, host, undefined, 409);
  await request(b.api + config, one, undefined, 404);
  assert.deepEqual((await request(list, host)).data.games.map(row => row.id), [a.id]);
  await a.state(one);
  assert.deepEqual(fs.readFileSync(file(b)), bytes);
  await p.stop();

  const latest = variant(p.root, "new", 3, 4);
  catalog(p.root, latest, [changed, p.original]);
  await p.start();
  host = await login("host");
  const c = await create(request, host, synthetic);
  assert.equal(c.initial.scenario.version, 3);
  assert.equal(c.initial.game.bases.yorktown.hp, 74);
  assert.equal(c.initial.invitationQuota.used, 2);
  assert.equal((await c.join(one, 409)).error, "invitation_scenario");
  assert.equal((await b.join(two)).game.human, "jp");
  assert.equal((await b.state(host)).invitationQuota.used, 2);
  assert.equal((await request(b.api + art, two)).data, oldArt);
  assert.match((await request(c.api + art, host)).data, /M0 0 L4 2/);
  for (const resource of [config, art]) {
    const preview = (await request(bases[synthetic] + resource, one)).data;
    assert.equal((await request(b.api + resource + "?fallback=lobby", one)).data, preview);
    assert.notEqual((await request(b.api + resource + "?fallback=lobby", two)).data, preview);
  }
  assert.match((await request(b.api + config, host)).data, /"fullMinutes":2,/);
  assert.match((await request(c.api + config, host)).data, /"fullMinutes":4,/);
  await both({ kind: "pause", paused: true });
  const replay = async (room, account) => {
    for (let retry = 0; retry < 80; retry++) {
      if ((await room.state(account)).game.phase === "end") break;
      await delay(75);
    }
    return (await request(room.api + "/repeticion", account)).data;
  };
  const results = await Promise.all([replay(a, one), replay(b, two)]);
  for (const [index, room] of [a, b].entries()) {
    const result = results[index];
    assert.deepEqual(result.definition, room.initial.definition);
    assert.deepEqual(result.scenario, room.initial.scenario);
    assert.equal(result.frames.at(-1).time, [420, 2][index]);
    const ship = result.frames[0].ships.find(unit => unit.id === "yorktown");
    assert.equal(ship.hp, [100, 72][index]);
    if (fs.existsSync(path.join(library, "units/visual-profiles.json"))) {
      assert.equal(ship.counter.scenarioId, room.initial.scenario.id);
    }
  }
  await request(b.api + "/repeticion", one, undefined, 401);
  await p.start();
  await login("host");
  assert.deepEqual(await Promise.all([replay(a, one), replay(b, two)]), results);
});

test("IC 004 PvP uses the private player bindings during P1 re-entry and quota lookup",
  { skip: !process.env.MIDWAY_LEGACY_SERVER }, async t => {
    const p = await fixture(t, { legacy: true, payments: true });
    const room = await p.request("/old/api/partidas", null, { side: "us", mode: "pvp", speed: 1 }, 201);
    const old = "/old/api/partida/" + room.data.id;
    const hostSeat = room.cookie.split(";")[0];
    const { invite } = (await p.request(old + "/estado", hostSeat)).data;
    const guestSeat = (await p.request(old + "/entrar", null, { invite })).cookie.split(";")[0];
    p.store.legacyRooms = { [room.data.id]: { us: p.hostId, jp: "supabase:" + p.users["one@example.test"] } };
    p.saveStore();
    await p.start();
    const host = await p.login("host");
    const guest = await p.login("one");
    const api = "/pilot/api/partida/" + room.data.id;
    const hostCookie = host + "; " + hostSeat;
    const guestCookie = guest + "; " + guestSeat;
    const revived = (await p.request(api + "/estado", hostCookie)).data;
    assert.equal(revived.game.human, "us");
    assert.equal(revived.invitationQuota.used, 0);
    assert.equal((await p.request(api + "/estado", guestCookie)).data.game.human, "jp");
    await p.request(api + "/estado", host + "; " + guestSeat, undefined, 403);
    await p.request(api + "/estado", guest, undefined, 401);
    p.host.enabled = false;
    p.saveStore();
    await p.request(api + "/estado", guestCookie, undefined, 403);
  });
