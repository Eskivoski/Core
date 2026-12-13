"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize, serialize } = require("node:v8");
const { digest } = require("../server/authorization/policy.cjs");
const { createRoomLifecycle } = require("../server/rooms/lifecycle.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { fixture, library, midway, temporary } = require("./scenario-fixture.cjs");
const { pilotPlayers } = require("../server/rooms/circuit-pilot.cjs");

const scenarioId = "t05a-circuit";
const libraryDir = path.join(__dirname, "fixtures/t05a");
const home = { id: midway, launchBase: "./" };
const gliders = { id: scenarioId, launchBase: "circuit/", libraryDir };
const query = "?scenarioId=" + scenarioId;
const circuit = "/pilot/circuit";
const api = circuit + "/api";
const access = api + "/access" + query;
const list = "/pilot/api/partidas";
const create = api + "/partidas" + query;
const setup = { scenarioId, mode: "local" };
const room = id => api + "/partida/" + id;
const state = id => room(id) + "/estado" + query;
const order = id => room(id) + "/orden" + query;
const turn = ({ epoch, revision }, choice) => ({ epoch, revision, order: choice });
const advance = target => ({ action: "advance", target });
const circle = { action: "circle" };
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data));
const read = file => JSON.parse(fs.readFileSync(file));

async function pilot(t, payments = false) {
  const p = await fixture(t, { payments });
  const players = { luna: p.hostId, sol: "supabase:" + p.users["one@example.test"] };
  const grant = { status: "approved", expiresAt: Date.now() + 3600000 };
  p.host.subscriptions[scenarioId] = { ...grant };
  // Even an individually entitled third account has no circuit seat.
  for (const id of [players.sol, "supabase:" + p.users["two@example.test"]]) {
    p.store.accounts[id] = { enabled: true, subscriptions: { [scenarioId]: { ...grant } } };
  }
  p.saveStore();
  const file = path.join(p.root, "players.json");
  const catalog = path.join(p.root, "catalog.json");
  const directory = path.join(p.saves, "circuit");
  const env = p.overrides;
  env.CIRCUIT_PILOT_PLAYERS_FILE = file;
  write(file, players);
  write(catalog, [home, gliders]);
  const restart = () => p.start();
  await restart();
  const [luna, sol, third] = await Promise.all(["host", "one", "two"].map(name => p.login(name)));
  const { request } = p;
  const open = async (id, cookie, status) => (await request(state(id), cookie, undefined, status)).data;
  const play = async (id, cookie, input, status) => (await request(order(id), cookie, input, status)).data;
  const games = async cookie => (await request(list, cookie)).data.games;
  const save = id => path.join(directory, id + ".bin");
  const bytes = id => fs.readFileSync(save(id));
  async function race(cookie = luna) {
    const { data, cookie: issued } = await request(create, cookie, setup, 201);
    assert.equal(issued, null);
    assert.match(data.id, /^[a-f0-9]{24}$/);
    assert.deepEqual(Object.keys(data).sort(), ["id", "scenario"]);
    assert.equal(data.scenario.id, scenarioId);
    return data.id;
  }
  return { p, players, grant, file, catalog, directory, env, restart, luna, sol, third,
    request, open, play, games, save, bytes, race };
}

test("T05H shares a verified account across Midway and the circuit without sharing sponsorship or quota", async t => {
  const { p, luna, sol, third, request, race, games, open, play, bytes, restart } = await pilot(t, true);
  const options = await request(access, luna);
  const verify = api + "/access/email/verify";
  const login = { email: "one@example.test", token: "123456" };
  await request(verify, null, { ...login, scenarioId: midway }, 404);
  const cookie = (await request(verify, null, login)).cookie.split(";")[0];
  assert.deepEqual((await request(access, cookie)).data.modes, ["local"]);
  const tag = options.headers.get("x-midway-view");
  assert.match(tag, /^[a-f0-9]{32}$/);
  assert.equal(tag, (await request("/pilot/api/access", luna)).headers.get("x-midway-view"));
  assert.deepEqual(options.data.modes, ["local"]);
  assert.deepEqual((await request(access, sol)).data.modes, ["local"]);
  assert.deepEqual((await request("/pilot/api/access", sol)).data.modes, ["demo"]);
  assert.deepEqual((await request(access, third)).data.modes, []);
  await request(create, third, setup, 403);
  await request(create, sol, setup, 401, { "X-Midway-View": tag });
  await request(create, luna, setup, 403, { "X-Midway": "0" });
  await request(create, luna, setup, 403, { Origin: "https://example.test" });
  await request(create, luna, { ...setup, seat: "sol" }, 400);
  await request(create, luna, { ...setup, scenarioId: midway }, 404);
  await request(create, luna, { ...setup, mode: "pvp" }, 400);
  await request(list, luna, setup, 404);
  const id = await race(sol);
  const initial = await open(id, luna);
  const waiting = await open(id, sol);
  assert.equal(initial.seat, "luna");
  assert.equal(waiting.seat, "sol");
  assert.notEqual(initial.epoch, waiting.epoch);
  for (const view of [initial, waiting]) {
    assert.equal(view.roomId, id);
    assert.deepEqual(view.game.aircraft.find(unit => unit.id !== view.seat).actions, []);
    assert.doesNotMatch(JSON.stringify(view), /supabase:|players|seats|seatKey|secret|invite|hash/);
  }
  const before = bytes(id);
  const first = turn(initial, advance("nube"));
  await open(id, third, 403);
  await open(id, undefined, 401);
  await play(id, third, first, 403);
  await play(id, sol, first, 409);
  await play(id, sol, turn(waiting, circle), 409);
  await play(id, luna, { ...first, seat: "sol" }, 409);
  await request(order(id), sol, first, 401, { "X-Midway-View": tag });
  assert.deepEqual(await games(third), []);
  assert.deepEqual(bytes(id), before);
  const { data: naval } = await request(list, luna, { scenarioId: midway, mode: "pvp", side: "us", speed: 1 }, 201);
  const base = "/pilot/api/partida/" + naval.id;
  const fleet = async cookie => (await request(base + "/estado", cookie)).data;
  const host = await fleet(luna);
  assert.equal(host.invitationQuota.used, 0);
  const join = () => request(base + "/entrar", sol, { invite: host.invite });
  assert.equal((await join()).data.game.human, "jp");
  const ready = await request(base + "/orden", luna, { ...turn(host), id: randomUUID(), cmd: { kind: "ready" } });
  assert.equal(ready.data.ready.us, true);
  assert.match((await request(base + "/midway-configuration.js", sol)).data, new RegExp(host.definition.sha256));
  await request(base + "/repeticion", sol, undefined, 403);
  await request(state(naval.id), luna, undefined, 404);
  await request("/pilot/api/partida/" + id + "/estado", luna, undefined, 404);
  const navalFile = path.join(p.saves, naval.id + ".bin");
  const navalBytes = fs.readFileSync(navalFile);
  const duplicate = async () => {
    const response = await fetch(p.origin + order(id), { method: "POST",
      headers: { Cookie: luna, "Content-Type": "application/json", "X-Midway": "1", "X-Midway-View": tag },
      body: JSON.stringify(first) });
    await response.json();
    return response.status;
  };
  const results = await Promise.all([duplicate(), duplicate()]);
  assert.deepEqual(results.sort(), [200, 409]);
  assert.equal((await open(id, sol)).game.history.length, 1);
  await play(id, sol, turn(waiting, circle));
  await play(id, luna, turn(await open(id, luna), advance("arco")));
  const end = await play(id, sol, turn(await open(id, sol), advance("nube")));
  assert.deepEqual(end.game.aircraft.map(unit => unit.score), [2, 1]);
  assert.equal(end.game.result.winner, "luna");
  assert.deepEqual(fs.readFileSync(navalFile), navalBytes);
  await play(id, sol, turn(end, circle), 409);
  for (const [cookie, side] of [[luna, "luna"], [sol, "sol"]]) {
    const rows = await games(cookie);
    assert.deepEqual(rows.map(row => row.id), [id, naval.id]);
    assert.deepEqual(rows[0], { id, scenario: initial.scenario, mode: "local", phase: "finished",
      side, updatedAt: deserialize(bytes(id)).activeAt });
    assert.doesNotMatch(JSON.stringify(rows), /supabase:|seatKey|players|hash|invite/);
  }
  await restart();
  assert.deepEqual((await open(id, luna)).game, end.game);
  assert.deepEqual((await open(id, sol)).game, end.game);
  const again = await p.login("host");
  await join();
  const reentered = await fleet(again);
  assert.equal(reentered.invitationQuota.used, 1);
  assert.equal(reentered.invitationQuota.scenarioUsed, true);
  assert.equal(reentered.ready.us, true);
  assert.equal((await games(sol)).length, 2);
});

test("T05H resumes the exact circuit revision in a new process and preserves unavailable files", async t => {
  const { p, catalog, luna, sol, restart, race, games, open, play, bytes, request } = await pilot(t);
  const id = await race();
  const first = await play(id, luna, turn(await open(id, luna), advance("nube")));
  const waiting = await open(id, sol);
  const pending = turn(waiting, circle);
  const saved = bytes(id);
  const next = path.join(p.root, "reversed");
  fs.cpSync(libraryDir, next, { recursive: true });
  const objectives = path.join(next, "scenarios", scenarioId, "objectives.json");
  write(objectives, { ...read(objectives), route: ["arco", "nube"] });
  const changed = { ...gliders, libraryDir: next };
  write(catalog, [home, changed]);
  await restart();
  assert.deepEqual(await open(id, luna, 404), { error: "missing" });
  await play(id, sol, pending, 404);
  assert.deepEqual(await games(sol), []);
  const other = await race();
  const active = await open(other, sol);
  assert.deepEqual(active.scenario, first.scenario);
  assert.notDeepEqual(active.definition, first.definition);
  assert.deepEqual(active.game.route, ["arco", "nube"]);
  await request(list, luna, { mode: "demo", side: "jp", speed: 1 }, 201);
  assert.deepEqual(bytes(id), saved);
  write(catalog, [home, { ...changed, previousLibraries: [libraryDir] }]);
  await restart();
  for (const [cookie, previous] of [[luna, first], [sol, waiting]]) {
    const current = await open(id, cookie);
    assert.notEqual(current.epoch, previous.epoch);
    assert.deepEqual(current, { ...previous, epoch: current.epoch });
    assert.ok((await games(cookie)).some(row => row.id === id));
  }
  await play(id, sol, pending, 409);
  await play(id, sol, turn(await open(other, sol), circle), 409);
  assert.deepEqual(bytes(id), saved);
  const after = await play(id, sol, turn(await open(id, sol), circle));
  assert.equal(after.game.history.length, 2);
  assert.deepEqual(after.game.route, ["nube", "arco"]);
  assert.equal((await open(other, sol)).game.history.length, 0);
});

async function delayedPost(url, cookie, view, input, beforeLastByte) {
  const data = JSON.stringify(input);
  const req = http.request(url, { method: "POST", signal: AbortSignal.timeout(6000),
    headers: { Cookie: cookie, "X-Midway": "1", "X-Midway-View": view, "Content-Type": "application/json",
      Expect: "100-continue", "Content-Length": Buffer.byteLength(data) } });
  const response = once(req, "response");
  await once(req, "continue");
  await new Promise(resolve => req.write(data.slice(0, -1), resolve));
  await beforeLastByte();
  req.end(data.slice(-1));
  const [res] = await response;
  res.resume();
  return res.statusCode;
}

test("T05H checks the live individual grant on listing, creation and after the last byte of a turn", async t => {
  const { p, players, grant, luna, sol, request, race, games, open, play, bytes, directory } = await pilot(t);
  const id = await race();
  const first = turn(await open(id, luna), advance("nube"));
  const saved = bytes(id);
  const view = (await request(access, luna)).headers.get("x-midway-view");
  const subscription = p.host.subscriptions[scenarioId];
  const revoke = () => {
    subscription.status = "revoked";
    p.saveStore();
  };
  for (const [url, input] of [[order(id), first], [create, setup]]) {
    subscription.status = "approved";
    p.saveStore();
    assert.equal(await delayedPost(p.origin + url, luna, view, input, revoke), 403);
    assert.deepEqual(fs.readdirSync(directory), [id + ".bin"]);
    assert.deepEqual(bytes(id), saved);
  }
  await request(circuit + "/partida/" + id + query, luna, undefined, 403);
  await open(id, luna, 403);
  await play(id, luna, first, 403);
  assert.deepEqual((await request(access, luna)).data.modes, []);
  assert.deepEqual(await games(luna), []);
  assert.equal((await games(sol))[0].id, id);
  assert.equal((await open(id, sol)).seat, "sol");
  assert.ok((await request("/pilot/api/access", luna)).data.modes.includes("pvp"));
  p.host.subscriptions[scenarioId] = { ...grant, expiresAt: Date.now() - 1 };
  p.saveStore();
  await open(id, luna, 403);
  p.host.subscriptions[scenarioId] = grant;
  const reference = "a".repeat(64);
  p.store.references[digest(reference)] = { accountId: players.luna, expiresAt: grant.expiresAt };
  p.saveStore();
  const legacy = "eskivoski_access=" + reference;
  assert.deepEqual((await request(access, legacy)).data.modes, []);
  await open(id, legacy, 401);
  await play(id, legacy, first, 401);
  await request(order(id), luna + "0", first, 401, { "X-Midway-View": view });
  await request(list, undefined, undefined, 401);
  const logout = await request("/pilot/api/access/email/logout", luna, {});
  assert.match(logout.cookie, /Max-Age=0/);
  await open(id, logout.cookie.split(";")[0], 401);
  assert.deepEqual(bytes(id), saved);
  assert.equal((await play(id, await p.login("host"), first)).revision, 1);
});

test("T05H never repairs a partial save, reassigns a seat or sweeps the circuit as Midway", async t => {
  const { p, players, file, catalog, restart, luna, sol, race, games, open, play, save, bytes } = await pilot(t);
  const id = await race();
  await play(id, luna, turn(await open(id, luna), circle));
  const pending = turn(await open(id, sol), advance("nube"));
  const valid = bytes(id);
  for (const damage of [
    room => { delete room.definition; },
    room => { delete room.seats.luna; },
    room => { room.seats.luna.hash = "0".repeat(64); },
    room => { room.seats.luna.revision = 0; },
    room => { room.seats.sol.revision = 1; },
    room => { room.version++; },
    room => { room.players.luna = "supabase:" + randomUUID(); },
    room => { room.state.progress.luna++; },
    room => { room.history = []; }
  ]) {
    const data = deserialize(valid);
    damage(data);
    const damaged = serialize(data);
    fs.writeFileSync(save(id), damaged);
    assert.deepEqual(await games(sol), []);
    await open(id, sol, 404);
    await play(id, sol, pending, 404);
    assert.deepEqual(bytes(id), damaged);
  }
  fs.writeFileSync(save(id), valid.subarray(0, 40));
  await open(id, luna, 404);
  assert.deepEqual(bytes(id), valid.subarray(0, 40));
  const old = serialize({ ...deserialize(valid), activeAt: 1 });
  fs.writeFileSync(save(id), old);
  const misplaced = path.join(p.saves, id + ".bin");
  fs.writeFileSync(misplaced, old);
  write(file, { luna: players.sol, sol: players.luna });
  await restart();
  await open(id, sol, 404);
  assert.deepEqual(await games(luna), []);
  write(catalog, [home]);
  delete p.overrides.CIRCUIT_PILOT_PLAYERS_FILE;
  await p.start();
  await p.request(access, luna, undefined, 404);
  assert.deepEqual(await games(sol), []);
  assert.deepEqual(bytes(id), old);
  write(file, players);
  write(catalog, [home, gliders]);
  p.overrides.CIRCUIT_PILOT_PLAYERS_FILE = file;
  await restart();
  assert.equal((await open(id, sol)).seat, "sol");
  assert.deepEqual(fs.readFileSync(misplaced), old);
  assert.deepEqual(bytes(id), old);
});

test("T05H requires an explicit local pilot with a distinct roster and no external payment service", async t => {
  const { p, env, file, players, request, luna } = await pilot(t, true);
  await request(access, luna, undefined, 403, { "X-Forwarded-Host": "example.test" });
  const spoofed = http.get(p.origin + access, { headers: { Host: "example.test", Cookie: luna } });
  const [response] = await once(spoofed, "response");
  response.resume();
  assert.equal(response.statusCode, 403);
  const valid = { ...env, PORT: "8181", PUBLIC_ORIGIN: "http://127.0.0.1:8181",
    MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:8182", SCENARIO_CATALOG_FILE: path.join(p.root, "catalog.json") };
  assert.deepEqual(pilotPlayers(valid), players);
  for (const change of [
    { NODE_ENV: "production" }, { HOST: "0.0.0.0" }, { TRUSTED_PROXY_IP: "127.0.0.1" },
    { PUBLIC_ORIGIN: "" }, { PUBLIC_ORIGIN: "https://example.test" }, { PUBLIC_ORIGIN: "http://127.0.0.1:8183" },
    { MIDWAY_SUPABASE_AUTH_URL: "" }, { MIDWAY_SUPABASE_AUTH_URL: "https://example.test" },
    { MIDWAY_PILOT_LOGIN: "1" }, { MIDWAY_PUBLIC_DEMO_ONLY: "1" }, { SCENARIO_CATALOG_FILE: "" }
  ]) assert.throws(() => pilotPlayers({ ...valid, ...change }), /Circuit pilot/);
  for (const invalid of [null, {}, { luna: players.luna }, { ...players, sol: players.luna },
    { ...players, sol: "sol" }, { ...players, extra: "test" }]) {
    write(file, invalid);
    assert.throws(() => pilotPlayers(valid), /distinct test accounts/);
  }
  write(file, players);
  delete env.CIRCUIT_PILOT_PLAYERS_FILE;
  await assert.rejects(p.start(), /Unsupported ruleset/);
  env.CIRCUIT_PILOT_PLAYERS_FILE = file;
  env.MIDWAY_SUPABASE_AUTH_URL = "https://example.test";
  await assert.rejects(p.start(), /Circuit pilot/);
  delete env.MIDWAY_SUPABASE_AUTH_URL;
  const paymentFile = path.join(p.root, "p1.json");
  const config = read(paymentFile);
  for (const change of [{ environment: "live" }, { merchants: { test: {} } }, { subscriptions: { test: {} } }]) {
    write(paymentFile, { ...config, ...change });
    await assert.rejects(p.start(), /sandbox developers/);
  }
});

test("T05H an interrupted replacement leaves the same revision available for a fresh read", t => {
  const root = temporary(t);
  const directory = path.join(root, "saves");
  const file = path.join(root, "catalog.json");
  write(file, [home, gliders]);
  const catalog = createCatalog({ file, library }, { enableTestCircuit: true });
  const rooms = createRoomLifecycle(catalog, directory);
  const players = { luna: "test-a", sol: "test-b" };
  const { roomId, keys } = rooms.create(catalog.resolve("/circuit/").route, { mode: "local", players });
  const principal = { accountId: players.luna, seatKey: keys.luna };
  const before = rooms.open(roomId, principal);
  const saved = path.join(directory, roomId + ".bin");
  const bytes = fs.readFileSync(saved);
  const replace = t.mock.method(fs, "renameSync", () => { throw new Error("Write interrupted"); });
  assert.throws(() => rooms.submit(roomId, principal, turn(before, circle)), /Write interrupted/);
  replace.mock.restore();
  assert.deepEqual(fs.readdirSync(directory), [roomId + ".bin"]);
  assert.deepEqual(fs.readFileSync(saved), bytes);
  assert.deepEqual(rooms.open(roomId, principal), before);
  assert.equal(rooms.submit(roomId, principal, turn(before, circle)).revision, 1);
});

test("T05H serves only the circuit client allowlist on configurable bases and keeps the API independent", async t => {
  const { p, env, catalog, request, race, luna, sol, third } = await pilot(t);
  const id = await race();
  const copy = path.join(p.root, "core");
  for (const dir of ["server", "engine"]) {
    fs.cpSync(path.join(__dirname, "..", dir), path.join(copy, dir), { recursive: true });
  }
  const client = path.join(copy, "interface/circuit");
  env.PUBLIC_BASE_PATH = "/other/base";
  const start = () => p.start({ coreServer: path.join(copy, "server/server.cjs") });
  write(catalog, [home, { ...gliders, launchBase: "gliders/" }]);
  const root = "/other/base/gliders";
  const page = root + "/partida/" + id + query;
  const lobby = root + "/" + query;
  const snapshot = root + "/api/partida/" + id + "/estado" + query;
  await start();
  await request(lobby, undefined, undefined, 503);
  await request(page, luna, undefined, 503);
  assert.equal((await request(snapshot, sol)).data.seat, "sol");
  fs.mkdirSync(client, { recursive: true });
  const manifest = path.join(client, "assets.json");
  fs.writeFileSync(path.join(client, "index.html"), '<script src="{{CIRCUIT_BASE_PATH}}/pilot.js"></script>');
  fs.writeFileSync(path.join(client, "pilot.js"), "const pilot = true;");
  fs.writeFileSync(path.join(client, "private.js"), "never serve");
  fs.writeFileSync(path.join(client, "style.css"), "body {}");
  write(manifest, ["pilot.js", "style.css"]);
  await start();
  for (const url of [page, lobby]) {
    const { data, headers } = await request(url, luna);
    assert.equal(data, '<script src="/other/base/gliders/pilot.js"></script>');
    assert.match(headers.get("content-security-policy"), /frame-ancestors 'self'/);
    assert.equal(headers.get("cache-control"), "no-store");
  }
  assert.equal((await request(root + "/pilot.js")).data, "const pilot = true;");
  assert.match((await request(root + "/style.css")).headers.get("content-type"), /^text\/css/);
  await request(page, third, undefined, 403);
  await request(page, undefined, undefined, 401);
  for (const suffix of ["/", "/?scenarioId=midway-1942", "/api/access" + query + query,
    "/api/access" + query + "&seat=luna", "/api/partida/" + id + "/estado",
    "/index.html", "/assets.json", "/private.js", "/demo", "/game.js", "/unit-art.js",
    "/midway-configuration.js", "/aeronaval-engine.js", "/flight-operations.js"]) {
    await request(root + suffix, luna, undefined, 404);
  }
  for (const endpoint of ["repeticion", "midway-configuration.js", "unit-art.js", "chat", "migrar", "entrar"]) {
    const post = ["chat", "migrar", "entrar"].includes(endpoint);
    await request(root + "/api/partida/" + id + "/" + endpoint + query, luna, post ? {} : undefined, 404);
  }
  for (const bad of ["../private.js", "index.html", "assets.json", "pilot.js", "missing.js"]) {
    write(manifest, ["pilot.js", bad]);
    await start();
    await request(lobby, sol, undefined, 503);
    await request(root + "/pilot.js", sol, undefined, 404);
    await request(snapshot, luna);
  }
});
