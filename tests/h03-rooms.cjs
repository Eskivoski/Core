"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize, serialize } = require("node:v8");
const { digest } = require("../server/authorization/policy.cjs");
const { library, localServer, midway } = require("./scenario-fixture.cjs");

// Integration suite. Use the published H01 Library, H02 adapter and H04 client.
const scenarioId = "battle-of-britain-1940";
const home = { id: midway, launchBase: "./" };
const air = { id: scenarioId, launchBase: "britain/" };
const circuit = { id: "t05a-circuit", launchBase: "circuit/", libraryDir: path.join(__dirname, "fixtures/t05a") };
const base = "/pilot/britain";
const query = "?scenarioId=" + scenarioId;
const access = base + "/api/access" + query;
const create = base + "/api/partidas" + query;
const list = "/pilot/api/partidas";
const setup = { scenarioId, mode: "local" };
const page = id => base + "/partida/" + id + query;
const state = id => base + "/api/partida/" + id + "/estado" + query;
const order = id => base + "/api/partida/" + id + "/orden" + query;
const turn = ({ epoch, revision, game }, action = game.actions[0]) => ({ epoch, revision, order: action });
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });
const read = file => JSON.parse(fs.readFileSync(file));

async function setupPilot(t, mixed = false) {
  let players, roster, catalogFile;
  const p = await localServer(t, { payments: true, prepare({ root, users, host, store }) {
    const account = name => "supabase:" + users[name + "@example.test"];
    players = { raf: account("host"), lw: account("one") };
    roster = path.join(root, "roster.json");
    write(roster, players);
    const settings = { HISTORICAL_PILOT_PLAYERS_FILE: roster };
    const grant = () => ({ ...host.subscriptions[midway] });
    host.subscriptions[scenarioId] = grant();
    // An individually entitled third account has no seat in this scenario.
    for (const id of [players.lw, account("two")]) {
      store.accounts[id] = { enabled: true, subscriptions: { [scenarioId]: grant() } };
    }
    const entries = [home, air];
    if (mixed) {
      entries.push(circuit);
      settings.CIRCUIT_PILOT_PLAYERS_FILE = path.join(root, "gliders.json");
      write(settings.CIRCUIT_PILOT_PLAYERS_FILE, { luna: players.raf, sol: account("two") });
      host.subscriptions[circuit.id] = grant();
      store.accounts[account("two")].subscriptions[circuit.id] = grant();
      settings.MIDWAY_PILOT_ORGANIZATION = "1";
    }
    catalogFile = path.join(root, "catalog.json");
    write(catalogFile, entries);
    return { catalogFile, settings };
  } });
  const { request } = p;
  const [raf, lw, third] = await Promise.all(["host", "one", "two"].map(name => p.login(name)));
  const start = async (cookie = raf) => {
    const { data, cookie: issued } = await request(create, cookie, setup, 201);
    assert.equal(issued, null);
    assert.match(data.id, /^[a-f0-9]{24}$/);
    assert.deepEqual(data, { id: data.id, scenario: { id: scenarioId, ruleset: "air.sector",
      version: 1, rulesVersion: 1 } });
    return data.id;
  };
  const open = async (id, cookie, status) => (await request(state(id), cookie, undefined, status)).data;
  const play = async (id, cookie, input, status) => (await request(order(id), cookie, input, status)).data;
  const games = async cookie => (await request(list, cookie)).data.games;
  const save = id => path.join(p.saves, "historical-air", id + ".bin");
  const bytes = id => fs.readFileSync(save(id));
  return { p, players, roster, catalogFile, request, raf, lw, third, start, open, play, games, save, bytes };
}

test("H03 binds the two private views, rejects stale orders and resumes the final result", async t => {
  const { p, request, raf, lw, third, start, open, play, games, bytes } = await setupPilot(t);
  const options = await request(access, lw);
  assert.equal(options.data.scenarioId, scenarioId);
  assert.deepEqual(options.data.modes, ["local"]);
  const tag = options.headers.get("x-midway-view");
  assert.match(tag, /^[a-f0-9]{32}$/);
  assert.equal(tag, (await request("/pilot/api/access", lw)).headers.get("x-midway-view"));
  assert.deepEqual((await request(access, raf)).data.modes, ["local"]);
  assert.deepEqual((await request(access, third)).data.modes, []);
  assert.deepEqual((await request(access)).data.modes, []);
  await request(create, third, setup, 403);
  await request(create, null, setup, 401);
  await request(create, raf, setup, 401, { "X-Midway-View": tag });
  await request(create, lw, setup, 403, { "X-Midway": "0" });
  await request(create, lw, setup, 403, { Origin: "https://example.test" });
  await request(create, lw, { ...setup, seat: "raf" }, 400);
  await request(create, lw, { ...setup, mode: "demo" }, 400);

  const id = await start(lw);
  const initial = await open(id, lw);
  const waiting = await open(id, raf);
  assert.notEqual(initial.epoch, waiting.epoch);
  for (const [view, seat] of [[initial, "lw"], [waiting, "raf"]]) {
    assert.equal(view.seat, seat);
    assert.equal(view.roomId, id);
    assert.equal(view.revision, 0);
    assert.equal(view.game.active, "lw");
    assert.ok(view.game.units.length && view.game.units.every(unit => unit.side === seat));
    assert.ok(view.game.bases.length && view.game.bases.every(entry => entry.side === seat));
    assert.doesNotMatch(JSON.stringify(view), /supabase:|players|seats|seatKey|secret|invite|pending/);
  }
  assert.deepEqual(waiting.game.actions, []);
  const first = turn(initial);
  const before = bytes(id);
  await open(id, null, 401);
  await open(id, third, 403);
  await play(id, third, first, 403);
  await play(id, raf, first, 409);
  await play(id, lw, { ...first, seat: "raf" }, 409);
  assert.deepEqual(await games(third), []);
  assert.deepEqual(bytes(id), before);
  const next = await play(id, lw, first);
  assert.equal(next.revision, 1);
  const response = await open(id, raf);
  assert.equal(response.revision, 0);
  assert.deepEqual(response.game.history, []);
  assert.ok(!JSON.stringify(response).includes(first.order.unitId));
  const saved = bytes(id);
  assert.deepEqual(await play(id, raf, turn(response, first.order), 409), { error: "rejected" });
  assert.deepEqual(await play(id, lw, first, 409), { error: "rejected" });
  assert.deepEqual(bytes(id), saved);
  assert.deepEqual(await games(raf), [{ id, scenario: initial.scenario, mode: "local",
    phase: "play", side: "raf", updatedAt: deserialize(saved).activeAt }]);

  let result = await play(id, raf, turn(response));
  assert.equal(result.game.history[0].lw.unitId, first.order.unitId);
  // A stale revision must fail even when that seat is active again.
  await play(id, lw, first, 409);
  for (let round = 1; round < initial.game.rounds; round++) {
    await play(id, lw, turn(await open(id, lw)));
    result = await play(id, raf, turn(await open(id, raf)));
  }
  assert.equal(result.game.phase, "finished");
  assert.equal(result.game.history.length, initial.game.rounds);
  const finalBytes = bytes(id);
  await p.start();
  for (const [cookie, side] of [[raf, "raf"], [lw, "lw"]]) {
    const current = await open(id, cookie);
    assert.equal(current.seat, side);
    assert.equal(current.revision, initial.game.rounds);
    assert.equal(current.game.winner, result.game.winner);
    assert.deepEqual(current.game.history, result.game.history);
    assert.equal((await games(cookie))[0].phase, "finished");
    await play(id, cookie, turn(current, first.order), 409);
  }
  assert.deepEqual(bytes(id), finalBytes);
});

// Withdraw the grant before sending the final byte of a real HTTP write.
async function revokeDuringWrite(url, cookie, payload, revoke) {
  const data = JSON.stringify(payload);
  const req = http.request(url, { method: "POST", signal: AbortSignal.timeout(6000),
    headers: { Cookie: cookie, "X-Midway": "1", "Content-Type": "application/json",
      Expect: "100-continue", "Content-Length": Buffer.byteLength(data) } });
  const reply = once(req, "response");
  await once(req, "continue");
  await new Promise(resolve => req.write(data.slice(0, -1), resolve));
  revoke();
  req.end(data.slice(-1));
  const [res] = await reply;
  res.resume();
  assert.equal(res.statusCode, 403);
}

test("H03 withdraws access on every operation without granting a seat through P1 or a reference", async t => {
  const { p, players, request, raf, lw, start, open, play, games, bytes } = await setupPilot(t);
  const id = await start();
  await play(id, lw, turn(await open(id, lw)));
  const input = turn(await open(id, raf));
  const saved = bytes(id);
  const grant = p.host.subscriptions[scenarioId];
  const tag = (await request(access, raf)).headers.get("x-midway-view");
  const check = status => request(base + "/api/access/view" + query, raf, undefined, status, { "X-Midway-View": tag });
  await check(200);
  const set = value => { p.host.subscriptions[scenarioId] = value; p.saveStore(); };
  for (const [url, body] of [[order(id), input], [create, setup]]) {
    set(grant);
    await revokeDuringWrite(p.origin + url, raf, body, () => set({ ...grant, status: "revoked" }));
    assert.deepEqual(bytes(id), saved);
  }
  for (const denied of [undefined, { ...grant, expiresAt: Date.now() - 1 }, { ...grant, status: "revoked" }]) {
    set(denied);
    assert.deepEqual((await request(access, raf)).data.modes, []);
    await check(403);
    assert.deepEqual(await games(raf), []);
    await request(page(id), raf, undefined, 403);
    await request(create, raf, setup, 403);
    await open(id, raf, 403);
    await play(id, raf, input, 403);
    assert.ok((await request("/pilot/api/access", raf)).data.modes.includes("pvp"));
    assert.deepEqual((await games(lw)).map(row => row.id), [id]);
    assert.equal((await open(id, lw)).seat, "lw");
  }
  set(grant);
  p.host.enabled = false;
  p.saveStore();
  await open(id, raf, 401);
  p.host.enabled = true;
  const reference = "1".repeat(64);
  p.store.references[digest(reference)] = { accountId: players.raf, expiresAt: grant.expiresAt };
  p.saveStore();
  const legacy = "eskivoski_access=" + reference;
  assert.deepEqual((await request(access, legacy)).data.modes, []);
  await open(id, legacy, 401);
  await play(id, legacy, input, 401);
  assert.deepEqual(bytes(id), saved);
  assert.equal((await play(id, await p.login("host"), input)).revision, 1);
});

test("H03 preserves missing definitions, incomplete revisions and changed seat bindings", async t => {
  const { p, players, roster, catalogFile, raf, lw, start, open, play, games, save, bytes } = await setupPilot(t);
  const id = await start();
  await play(id, lw, turn(await open(id, lw)));
  const pending = await open(id, raf);
  const original = bytes(id);
  for (const damage of [
    room => { delete room.definition; },
    room => { room.seats.lw.revision--; },
    room => { room.seats.lw.hash = "0".repeat(64); },
    room => { room.version++; },
    room => { room.history = []; }
  ]) {
    const room = deserialize(original);
    damage(room);
    const damaged = serialize(room);
    fs.writeFileSync(save(id), damaged);
    await open(id, raf, 404);
    await play(id, raf, turn(pending), 404);
    assert.deepEqual(await games(lw), []);
    assert.deepEqual(bytes(id), damaged);
  }
  fs.writeFileSync(save(id), original);
  write(roster, { raf: players.lw, lw: players.raf });
  await p.start();
  await open(id, raf, 404);
  assert.deepEqual(await games(lw), []);
  write(roster, players);

  // The same version number with a new fingerprint cannot resume the room.
  const next = path.join(p.root, "next");
  for (const dir of ["units", "scenarios/" + scenarioId]) {
    fs.cpSync(path.join(library, dir), path.join(next, dir), { recursive: true });
  }
  const folder = path.join(next, "scenarios", scenarioId);
  const file = path.join(folder, read(path.join(folder, "scenario.json")).balance.file);
  const balance = read(file);
  write(file, { ...balance, pointsPerRound: balance.pointsPerRound + 1 });
  const changed = { ...air, libraryDir: next };
  write(catalogFile, [home, changed]);
  await p.start();
  assert.deepEqual(await open(id, lw, 404), { error: "missing" });
  await play(id, raf, turn(pending), 404);
  assert.deepEqual(await games(raf), []);
  const other = await start();
  const fresh = await open(other, lw);
  assert.deepEqual(fresh.scenario, pending.scenario);
  assert.notDeepEqual(fresh.definition, pending.definition);
  write(catalogFile, [home, { ...changed, previousLibraries: [library] }]);
  await p.start();
  const resumed = await open(id, raf);
  assert.notEqual(resumed.epoch, pending.epoch);
  assert.deepEqual(resumed, { ...pending, epoch: resumed.epoch });
  await play(id, raf, turn(pending), 409);
  const foreign = await open(other, raf);
  await play(id, raf, turn(foreign, turn(resumed).order), 409);
  assert.deepEqual(bytes(id), original);
  assert.equal((await play(id, raf, turn(resumed))).game.history.length, 1);
  assert.deepEqual((await open(other, lw)).game, fresh.game);
});

test("H03 isolates all three routes, rosters and saves with Midway organization enabled", async t => {
  const { p, catalogFile, request, raf, third, lw, start, open, games, bytes, save } = await setupPilot(t, true);
  const id = await start();
  const gliderBase = "/pilot/circuit/api";
  const gliderQuery = "?scenarioId=" + circuit.id;
  const gliderSetup = { scenarioId: circuit.id, mode: "local" };
  const { data: race } = await request(gliderBase + "/partidas" + gliderQuery, third, gliderSetup, 201);
  const { data: naval } = await request(list, raf, { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
  const fleet = "/pilot/api/partida/" + naval.id + "/estado";
  const glider = gliderBase + "/partida/" + race.id + "/estado" + gliderQuery;
  assert.ok((await request(fleet, raf)).data.game.organization);
  assert.equal((await request(glider, raf)).data.seat, "luna");
  assert.deepEqual((await games(raf)).map(row => row.id).sort(), [id, race.id, naval.id].sort());
  assert.deepEqual((await games(lw)).map(row => row.id), [id]);
  assert.deepEqual((await games(third)).map(row => row.id), [race.id]);
  const saved = bytes(id);
  const first = turn(await open(id, lw));
  await request(create, raf, gliderSetup, 404);
  await request(gliderBase + "/partidas" + gliderQuery, raf, setup, 404);
  await request(list, raf, setup, 404);
  for (const other of [naval.id, race.id]) {
    await open(other, raf, 404);
    await request(page(other), raf, undefined, 404);
    await request(order(other), lw, first, 404);
  }
  for (const crossed of [fleet.replace(naval.id, id), glider.replace(race.id, id)]) {
    await request(crossed, raf, undefined, 404);
    await request(crossed.replace("/estado", "/orden"), raf, first, 404);
  }
  for (const bad of [base + "/", base + "/api/access", access + query, access + "&seat=raf",
    access.replace(scenarioId, midway), access.replace(scenarioId, circuit.id), create,
    state(id).replace(query, ""), state(id).replace("/estado", "/repeticion")]) {
    await request(bad, raf, undefined, 404);
  }

  // A binary moved to another family's directory must not enter its list or clock.
  const misplaced = path.join(p.saves, id + ".bin");
  const old = serialize({ ...deserialize(saved), activeAt: 1 });
  fs.writeFileSync(misplaced, old);
  fs.writeFileSync(path.join(p.saves, "circuit", id + ".bin"), saved);
  fs.copyFileSync(path.join(p.saves, "circuit", race.id + ".bin"), save(race.id));
  await p.start();
  await open(race.id, raf, 404);
  await request(glider.replace(race.id, id), raf, undefined, 404);
  // P1 developer verification is process-local. Only the two individual
  // pilot grants survive without a new developer verification.
  assert.deepEqual((await games(raf)).map(row => row.id).sort(), [id, race.id].sort());
  const renewed = await p.login("host");
  assert.deepEqual((await games(renewed)).map(row => row.id).sort(), [id, race.id, naval.id].sort());
  write(catalogFile, [home, circuit]);
  p.overrides.HISTORICAL_PILOT_PLAYERS_FILE = "";
  await p.start();
  await request(access, raf, undefined, 404);
  const host = await p.login("host");
  assert.deepEqual((await games(host)).map(row => row.id).sort(), [race.id, naval.id].sort());
  assert.equal((await request(glider, third)).data.seat, "sol");
  assert.ok((await request(fleet, host)).data.game.organization);
  assert.deepEqual(fs.readFileSync(misplaced), old);
  assert.deepEqual(bytes(id), saved);
});

test("H03 serves only H04 assets and keeps the game API available without the package", async t => {
  const { p, request, raf, lw, third, start } = await setupPilot(t);
  const id = await start();
  const client = path.join(__dirname, "../interface/historical-air");
  const html = fs.readFileSync(path.join(client, "index.html"), "utf8");
  assert.ok(html.includes("{{HISTORICAL_BASE_PATH}}"));
  for (const url of [base + "/" + query, page(id)]) {
    const { data, headers } = await request(url, raf);
    assert.equal(data, html.replaceAll("{{HISTORICAL_BASE_PATH}}", base));
    assert.match(headers.get("content-security-policy"), /frame-ancestors 'self'/);
    assert.equal(headers.get("cache-control"), "no-store");
  }
  for (const name of read(path.join(client, "assets.json"))) {
    const response = await fetch(p.origin + base + "/" + name);
    assert.equal(response.status, 200);
    const file = fs.readFileSync(path.join(client, name));
    const colorsFile = path.join(library, "scenarios", scenarioId, "colors.json");
    if (name === "visual.css" && fs.existsSync(colorsFile)) {
      const css = await response.text();
      const colors = read(colorsFile);
      assert.ok(css.endsWith(file.toString()));
      assert.ok(css.includes("--sea:" + colors.ui.sea + ";"));
      assert.ok(css.includes(":root.contrast{--sea:" + colors.contrast.sea + ";"));
    } else assert.deepEqual(Buffer.from(await response.arrayBuffer()), file);
  }
  await request(page(id), third, undefined, 403);
  await request(page(id), null, undefined, 401);
  for (const asset of ["index.html", "assets.json", "roster.json", "midway-configuration.js", "unit-art.js",
    "aeronaval-engine.js", "flight-operations.js"]) await request(base + "/" + asset, lw, undefined, 404);
  const copy = path.join(p.root, "core");
  for (const dir of ["server", "engine"]) {
    fs.cpSync(path.join(__dirname, "..", dir), path.join(copy, dir), { recursive: true });
  }
  const restart = () => p.start({ coreServer: path.join(copy, "server/server.cjs") });
  p.overrides.PUBLIC_BASE_PATH = "/another/path";
  const address = url => url.replace("/pilot", "/another/path");
  await restart();
  await request(address(page(id)), raf, undefined, 503);
  assert.equal((await request(address(state(id)), lw)).data.seat, "lw");
  const packageDir = path.join(copy, "interface/historical-air");
  fs.cpSync(client, packageDir, { recursive: true });
  await restart();
  assert.equal((await request(address(page(id)), raf)).data,
    html.replaceAll("{{HISTORICAL_BASE_PATH}}", address(base)));
  const manifest = path.join(packageDir, "assets.json");
  const files = read(manifest);
  write(manifest, [...files, "../private.js"]);
  await restart();
  await request(address(page(id)), raf, undefined, 503);
  await request(address(base) + "/" + files[0], raf, undefined, 404);
  await request(address(state(id)), raf);
});

test("H03 alone rejects forwarded requests, external services and inconsistent catalog switches", async t => {
  const { p, catalogFile, request, raf } = await setupPilot(t);
  await request(access, raf, undefined, 403, { Forwarded: "host=example.test" });
  await request(list, raf, undefined, 403, { "X-Forwarded-Host": "example.test" });
  const verify = base + "/api/access/email/verify";
  const login = { email: "one@example.test", token: "123456" };
  await request(verify, null, { ...login, scenarioId: midway }, 404);
  const session = (await request(verify, null, login)).cookie.split(";")[0];
  assert.deepEqual((await request(access, session)).data.modes, ["local"]);
  p.overrides.HISTORICAL_PILOT_PLAYERS_FILE = "";
  await assert.rejects(p.start(), /Unsupported ruleset/);
  delete p.overrides.HISTORICAL_PILOT_PLAYERS_FILE;
  write(catalogFile, [home]);
  await assert.rejects(p.start(), /Missing catalog route/);
  write(catalogFile, [home, air]);
  p.overrides.MIDWAY_SUPABASE_AUTH_URL = "https://example.test";
  await assert.rejects(p.start(), /Historical pilot/);
  delete p.overrides.MIDWAY_SUPABASE_AUTH_URL;
  const config = path.join(p.root, "p1.json");
  write(config, { ...read(config), environment: "live" });
  await assert.rejects(p.start(), /sandbox developers/);
  p.overrides.MIDWAY_PAYMENTS_FILE = "";
  await p.start();
  assert.deepEqual((await request(access, session)).data.modes, ["local"]);
});
