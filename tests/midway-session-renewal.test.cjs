"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { deserialize, serialize } = require("node:v8");
const { remote, both, order, basePath } = require("./fixtures/l04/remote.cjs");
const { library, midway } = require("./scenario-fixture.cjs");

// Only wall time moves. Keep the simulation timer, service and TLS proxy real.
async function fixture(t, own = false) {
  const p = await remote(t);
  const { root, users } = p.server;
  const clock = path.join(root, "time");
  const preload = path.join(root, "time.cjs");
  // Read one timestamp per tick. Replacing a file being read can fail on Windows.
  fs.writeFileSync(clock, "");
  function at(seconds) {
    const instant = 1800000000000 + seconds * 1000;
    fs.utimesSync(clock, instant / 1000, instant / 1000);
    assert.equal(Math.round(fs.statSync(clock).mtimeMs), instant);
  }
  at(0);
  fs.writeFileSync(preload, "const fs = require('node:fs'); Date.now = () => Math.round(fs.statSync(" +
    JSON.stringify(clock) + ").mtimeMs);");
  if (own) {
    const file = path.join(root, "p1.json");
    const config = JSON.parse(fs.readFileSync(file));
    config.developers["supabase:" + users["one@example.test"]] = "one@example.test";
    fs.writeFileSync(file, JSON.stringify(config));
  }
  const tokens = new Map();
  const secrets = [];
  const provider = { calls: 0 };
  const auth = http.createServer(async (req, res) => {
    let source = "";
    for await (const chunk of req) source += chunk;
    const data = JSON.parse(source);
    if (req.method !== "POST" || req.headers.apikey !== "local") return res.writeHead(400).end();
    if (req.url === "/otp") return res.end("{}");
    let email;
    if (req.url === "/verify" && data.token === "123456") email = data.email;
    if (req.url === "/token?grant_type=refresh_token") {
      email = tokens.get(data.refresh_token);
      provider.calls++;
      if (provider.pending) {
        provider.started();
        await provider.pending;
      }
      if (provider.error) return res.writeHead(provider.error).end();
      tokens.delete(data.refresh_token);
      if (provider.other) email = "other@example.test";
    }
    if (!users[email]) return res.writeHead(400).end();
    const refresh = randomUUID(), access = randomUUID();
    secrets.push(refresh, access);
    tokens.set(refresh, email);
    res.end(JSON.stringify({ access_token: access, expires_in: 3600, refresh_token: refresh,
      user: { id: users[email], email, email_confirmed_at: new Date().toISOString() } }));
  });
  auth.listen(0, "127.0.0.1");
  await once(auth, "listening");
  t.after(() => { auth.close(); auth.closeAllConnections(); });
  const restart = () => p.restart({ ...both, MIDWAY_V07_REFERENCE_ASSETS: "1", NODE_OPTIONS: '--require="' + preload.replaceAll("\\", "/") + '"',
    MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:" + auth.address().port });
  await restart();
  const view = async cookie => (await p.request("/api/access", cookie)).headers["x-midway-view"];
  const list = async cookie => (await p.request("/api/partidas", cookie)).data.games.map(g => g.id);
  return { ...p, provider, secrets, at, restart, view, list };
}

// Reuse the HTTPS proxy, OTP provider and private files across an upgrade.
// The installed entry point requires a sibling Library and external storage.
async function installation(t, flags = both, own = false) {
  const p = await fixture(t, own);
  const { root, overrides, start } = p.server;
  const runtime = path.join(root, "runtime");
  for (const file of require("../scripts/midway-runtime-files.json")) {
    const target = path.join(runtime, "Core", file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(__dirname, "..", file), target);
  }
  const data = path.join(runtime, "Library");
  for (const dir of ["units", "scenarios/" + midway]) {
    fs.cpSync(path.join(library, dir), path.join(data, dir), { recursive: true });
  }
  Object.assign(overrides, { PREVIOUS_BASE_PATHS: "", LIBRARY_DIR: data,
    MIDWAY_REMOTE_ORGANIZATION: "0", MIDWAY_REMOTE_GROUPING: "0", ...flags });
  const restart = () => start({ coreServer: path.join(runtime, "Core/server/midway-service.cjs") });
  const link = async (room, host, kind) => {
    const { headers, data } = await p.request(room.api + "/link", host, { scenarioId: midway }, 200,
      { "X-Midway-View": await p.view(host) });
    assert.equal(headers["cache-control"], "no-store");
    assert.deepEqual(Object.keys(data).sort(), ["kind", "token"]);
    assert.equal(data.kind, kind);
    assert.ok(/^[a-f0-9]{64}$/.test(data.token));
    return data.token;
  };
  return { ...p, restart, link };
}

test("Switching saves the source once and preserves both rooms through restart", async t => {
  const { restart, login, create, link, list, server, controlView } = await installation(t, both, true);
  await restart();
  let player = await login("one"), rival = await login("two"), host = await login("host");
  const source = await create(player, "pvp", 4);
  const target = await create(host, "pvp", 4);
  await source.call("entrar", rival, { invite: await link(source, player, "invite") });
  await target.call("entrar", player, { invite: await link(target, host, "invite") });

  async function playAndPause(room, first, second) {
    await room.act(first, { kind: "ready" });
    await room.act(second, { kind: "ready" });
    for (let attempt = 0; attempt < 30; attempt++) {
      if ((await room.view(first)).game.time > 0) break;
      await wait(50);
    }
    await room.act(first, { kind: "pause", paused: false });
    const paused = await room.act(second, { kind: "pause", paused: false });
    assert.ok(paused.game.time > 0);
    return paused.game.time;
  }
  const sourceTime = await playAndPause(source, player, rival);
  await source.call("release-control", player, {});
  const targetTime = await playAndPause(target, host, player);
  await target.call("release-control", player, {});
  const sourceState = await source.view(player);
  const original = source.bytes(), targetOriginal = target.bytes();
  const post = { confirm: true, destination: target.id, epoch: sourceState.epoch };
  const stillClosed = async () => assert.equal((await target.call("estado", player, undefined, 409,
    { "X-Midway-Control-Entry": "0" })).error, "control_other_room");

  assert.ok((await list(player)).includes(target.id));
  await source.call("switch-room", player, { ...post, confirm: false }, 400);
  server.host.enabled = false;
  server.saveStore();
  assert.equal((await source.call("switch-room", player, post, 409)).error, "switch_access");
  assert.equal((await source.view(player)).epoch, sourceState.epoch);
  server.host.enabled = true;
  server.saveStore();
  await stillClosed();

  const blocker = source.file + ".tmp";
  fs.mkdirSync(blocker);
  try {
    assert.equal((await source.call("switch-room", player, post, 503)).error, "switch_save");
    assert.equal((await source.view(player)).epoch, sourceState.epoch);
    assert.equal((await source.view(rival)).rivalLeft, false);
    await stillClosed();
    assert.deepEqual(source.bytes(), original);
    assert.deepEqual(target.bytes(), targetOriginal);
  } finally {
    fs.rmdirSync(blocker);
  }

  const late = http.request(server.origin + basePath + source.api + "/orden", {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { Expect: "100-continue",
      Cookie: player, "X-Midway": "1", "Content-Type": "application/json",
      "X-Midway-Client-IP": "127.0.0.1", "X-Midway-Control": controlView }
  });
  t.after(() => late.destroy());
  await once(late, "continue");
  const results = await Promise.all([source.call("switch-room", player, post),
    source.call("switch-room", player, post)]);
  assert.deepEqual(results, [{ switched: target.id }, { switched: target.id }]);
  const freshSource = { "X-Midway-Control": randomUUID(), "X-Midway-Control-Entry": "1" };
  const freshTarget = { "X-Midway-Control": randomUUID(), "X-Midway-Control-Entry": "1" };
  assert.equal((await source.call("estado", player, undefined, 409, freshSource)).error, "control_other_room");
  assert.equal(deserialize(source.bytes()).version, deserialize(original).version + 1);
  const response = once(late, "response");
  // Use the same controlling document as the original order.
  late.end(JSON.stringify(order(sourceState, { kind: "pause", paused: true })));
  const [delayed] = await response;
  delayed.resume();
  assert.equal(delayed.statusCode, 409);
  assert.equal((await source.view(player, 409)).error, "control_available");
  const notice = await source.view(rival);
  assert.equal(notice.rivalLeft, true);
  assert.equal(notice.rivalConnected, false);
  assert.equal(notice.waitingForResume, true);
  const arrived = await target.call("estado", player, undefined, 200, freshTarget);
  assert.equal(arrived.game.time, targetTime);
  assert.equal((await target.call("orden", player, order(arrived, { kind: "pause", paused: true }),
    200, freshTarget)).pauseVote, "jp");
  assert.equal((await source.call("estado", player, undefined, 409, freshSource)).error, "control_other_room");

  await restart();
  [player, rival, host] = await Promise.all(["one", "two", "host"].map(login));
  const recovered = await source.view(rival);
  assert.equal(recovered.rivalLeft, true);
  assert.equal(recovered.game.time, sourceTime);
  assert.equal(recovered.waitingForResume, true);
  assert.equal((await source.view(player)).game.time, sourceTime);
  assert.equal((await source.act(player, { kind: "pause", paused: true })).paused, true);
  assert.equal((await source.act(rival, { kind: "pause", paused: true })).paused, false);
  await source.call("release-control", player, {});
  assert.equal((await target.view(player)).game.time, targetTime);
  await target.view(host);
  assert.equal((await target.act(player, { kind: "pause", paused: true })).paused, true);
  assert.equal((await target.act(host, { kind: "pause", paused: true })).paused, false);
});

test("Website confirms a saved-room switch once for the verified session and live controller", async t => {
  const { restart, at, login, create, link, view, request, server } = await installation(t, both, true);
  await restart();
  const player = await login("one"), rival = await login("two"), host = await login("host");
  at(61);
  const otherSession = await login("one");
  const source = await create(player);
  const target = await create(host);
  await source.call("entrar", rival, { invite: await link(source, player, "invite") });
  await target.call("entrar", player, { invite: await link(target, host, "invite") });
  await target.call("release-control", player, {});
  await source.view(player);
  const playerView = await view(player);
  const switchRoom = async (data, status = 200, cookie = player, viewTag = playerView) =>
    (await request("/api/switch-room", cookie, data, status, {
      "X-Midway-Control": "", "X-Midway-View": viewTag
    })).data;

  assert.deepEqual(await switchRoom({ destination: source.id }), { open: source.id });
  const preview = await switchRoom({ destination: target.id });
  assert.deepEqual(Object.keys(preview).sort(), ["confirmation", "destination", "source"]);
  assert.deepEqual(Object.keys(preview.source).sort(), ["id", "mode", "scenario", "side", "updatedAt"]);
  assert.equal(preview.source.id, source.id);
  assert.deepEqual(preview.source.scenario, (await source.view(player)).scenario);
  assert.equal(preview.destination, target.id);
  const confirm = { destination: target.id, confirmation: preview.confirmation };
  assert.equal((await switchRoom(confirm, 409, otherSession, await view(otherSession))).error, "switch_changed");
  assert.equal((await switchRoom({ ...confirm, destination: source.id }, 409)).error, "switch_changed");

  for (const second of [71, 81, 91]) {
    at(second);
    await source.view(player);
  }
  assert.equal((await switchRoom(confirm, 409)).error, "switch_changed");
  const stale = await switchRoom({ destination: target.id });
  const freshView = { "X-Midway-Control": randomUUID(), "X-Midway-Control-Entry": "1" };
  const challenge = await source.call("estado", player, undefined, 409, freshView);
  const transferred = await source.call("entrar", player, { controlTransfer: challenge.transfer }, 200, freshView);
  assert.equal((await switchRoom({ ...confirm, confirmation: stale.confirmation }, 409)).error, "switch_changed");

  const ready = await switchRoom({ destination: target.id });
  const approved = { destination: target.id, confirmation: ready.confirmation };
  const saved = source.bytes(), destination = target.bytes();
  server.host.enabled = false;
  server.saveStore();
  assert.equal((await switchRoom(approved, 403)).error, "switch_access");
  server.host.enabled = true;
  server.saveStore();
  const blocker = source.file + ".tmp";
  fs.mkdirSync(blocker);
  try {
    assert.equal((await switchRoom(approved, 503)).error, "switch_save");
    assert.deepEqual(source.bytes(), saved);
    assert.deepEqual(target.bytes(), destination);
    assert.equal((await source.view(rival)).rivalLeft, false);
  } finally { fs.rmdirSync(blocker); }

  assert.deepEqual(await Promise.all([switchRoom(approved), switchRoom(approved)]),
    [{ switched: target.id }, { switched: target.id }]);
  assert.equal(deserialize(source.bytes()).version, deserialize(saved).version + 1);
  assert.deepEqual(target.bytes(), destination);
  assert.equal((await source.view(rival)).rivalLeft, true);
  assert.equal((await source.call("orden", player, order(transferred, { kind: "ready" }), 409, freshView)).error,
    "control_available");
  assert.equal((await source.view(player, 409)).error, "control_other_room");
  assert.equal((await target.view(player)).game.human, "jp");
  assert.deepEqual(await switchRoom(approved), { switched: target.id });
});

test("An account can claim only one room across concurrent views and links", async t => {
  const { restart, at, login, create, link } = await installation(t, both, true);
  await restart();
  const firstLogin = await login("host"), rival = await login("one");
  at(61);
  const secondLogin = await login("host");
  const a = await create(firstLogin, "ai"), b = await create(firstLogin, "demo");
  const invited = await create(rival);
  const invitation = await link(invited, rival, "invite");
  const headers = () => ({ "X-Midway-Control": randomUUID(), "X-Midway-Control-Entry": "1" });
  const aView = headers(), bView = headers(), guestView = headers();
  const contestants = [[a, firstLogin, aView], [b, secondLogin, bView]];
  const results = await Promise.allSettled(contestants.map(([room, cookie, view]) =>
    room.call("estado", cookie, undefined, 200, view)));
  const winner = results.findIndex(result => result.status === "fulfilled");
  assert.notEqual(winner, -1);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.match(results[1 - winner].reason.message, /returned 409/);
  const [active, activeLogin, activeView] = contestants[winner];
  const [blocked, blockedLogin, blockedView] = contestants[1 - winner];
  const conflict = { error: "control_other_room" };
  assert.deepEqual(await blocked.call("estado", blockedLogin, undefined, 409, blockedView), conflict);
  assert.deepEqual(await blocked.call("entrar", blockedLogin, {}, 409, blockedView), conflict);
  assert.deepEqual(await invited.call("entrar", blockedLogin, { invite: invitation }, 409, guestView), conflict);
  assert.equal((await invited.view(rival)).joined, false);

  const state = results[winner].value;
  await active.call("orden", activeLogin, order(state, { kind: "ready" }), 200, activeView);
  at(72.9);
  assert.deepEqual(await blocked.call("estado", blockedLogin, undefined, 409, blockedView), conflict);
  at(73);
  await invited.call("entrar", blockedLogin, { invite: invitation }, 200, guestView);
  const joined = await invited.call("estado", blockedLogin, undefined, 200, guestView);
  assert.equal(joined.game.human, "jp");
  assert.deepEqual(await active.call("orden", activeLogin, order(state, { kind: "ready" }), 409, activeView), conflict);

  // The account can leave this room voluntarily and enter a different one.
  await invited.call("release-control", blockedLogin, {}, 200, guestView);
  const other = await blocked.call("estado", blockedLogin, undefined, 200, blockedView);
  const returnLink = await link(invited, rival, "return");
  assert.deepEqual(await invited.call("entrar", blockedLogin, { return: returnLink }, 409, {
    ...headers(), "X-Midway-Control-Entry": "0"
  }), conflict);
  await active.call("release-control", activeLogin, {}, 200, activeView);
  assert.equal((await blocked.call("estado", blockedLogin, undefined, 200, blockedView)).epoch, other.epoch);
  await blocked.call("release-control", blockedLogin, {}, 200, blockedView);
  const returned = await invited.call("entrar", blockedLogin, { return: returnLink }, 200, guestView);
  assert.equal(returned.game.human, "jp");
  await invited.call("switch-room", blockedLogin, { confirm: true, destination: blocked.id, epoch: returned.epoch },
    200, guestView);
  // A failed destination launch leaves the reservation in place for one grace period.
  const recoveredView = headers();
  at(84.9);
  assert.deepEqual(await invited.call("estado", blockedLogin, undefined, 409, recoveredView), conflict);
  at(85);
  assert.equal((await invited.call("estado", blockedLogin, undefined, 200, recoveredView)).game.human, "jp");
});

test("A saved seat using legacy account bindings shares the installed account control limit", async t => {
  const { restart, login, create, server } = await installation(t);
  await restart();
  const host = await login("host");
  const legacy = await create(host, "demo"), modern = await create(host, "ai");
  await server.stop();
  const saved = deserialize(legacy.bytes());
  server.store.legacyRooms = { [legacy.id]: saved.players };
  server.saveStore();
  delete saved.players;
  fs.writeFileSync(legacy.file, serialize(saved));

  await restart();
  const session = await login("host");
  const oldSeat = session + "; " + legacy.seat;
  const source = await legacy.view(oldSeat);
  assert.equal((await modern.view(session, 409)).error, "control_other_room");
  await legacy.call("switch-room", oldSeat, { confirm: true, destination: modern.id, epoch: source.epoch });
  assert.equal((await modern.view(session)).game.human, "us");
  assert.equal((await legacy.call("estado", oldSeat, undefined, 409, {
    "X-Midway-Control": randomUUID()
  })).error, "control_other_room");
});

test("My Games can cancel a switch and recover from a failed destination launch",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { origin, restart, login, create } = await installation(t);
    await restart();
    const host = await login("host");
    const source = await create(host, "ai"), target = await create(host, "demo");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1280, height: 800 } });
    const [name, value] = host.split("=");
    await context.addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
    const page = await context.newPage();
    await page.route(url => url.pathname === "/", route => route.fulfill({
      contentType: "text/html", body: '<iframe data-demo-frame></iframe><script>' +
        'const openGame = () => document.querySelector("iframe").src = decodeURIComponent(location.hash.slice(6));' +
        'addEventListener("hashchange", openGame); openGame();</script>'
    }));
    const bookmark = url => origin + "/#play=" + encodeURIComponent(new URL(url).pathname + new URL(url).search);
    await page.goto(bookmark(source.url));
    const board = page.frameLocator("iframe");
    const choose = async () => {
      await board.locator("#switch-games").click();
      await board.locator("#switch-list button").click();
      await board.locator("#switch-review").waitFor();
    };
    let confirmations = 0;
    page.on("request", req => { if (new URL(req.url()).pathname.endsWith("/switch-room")) confirmations++; });
    await choose();
    await board.locator("#switch-cancel").click();
    assert.equal(confirmations, 0);
    assert.equal(page.url(), bookmark(source.url));
    await choose();
    await page.route(url => url.pathname === new URL(target.url).pathname, route => route.fulfill({
      status: 503, contentType: "text/plain", body: "Temporary launch failure"
    }), { times: 1 });
    const failed = page.waitForResponse(response => response.url() === target.url && response.status() === 503);
    await board.locator("#switch-confirm").click();
    await page.waitForURL(bookmark(target.url));
    await failed;
    await page.reload();
    await board.locator("#switch-games").waitFor();
    assert.equal(confirmations, 1);
  });

test("Installed Midway keeps one controller per seat through transfers and the disconnect deadline", async t => {
  const { restart, login, create, link, at, server } = await installation(t);
  await restart();
  const host = await login("host"), guest = await login("one");
  at(61);
  const secondLogin = await login("host");
  const room = await create(host);
  await room.call("entrar", guest, { invite: await link(room, host, "invite") });

  const tabs = Array.from({ length: 4 }, () => randomUUID());
  const headers = (index, enter = false) => ({
    "X-Midway-Control": tabs[index], "X-Midway-Control-Entry": enter ? "1" : "0"
  });
  const state = (cookie, index, status = 200, enter = false) =>
    room.call("estado", cookie, undefined, status, headers(index, enter));
  const post = (cookie, index, endpoint, body, status = 200) =>
    room.call(endpoint, cookie, body, status, headers(index));

  const original = await state(host, 0, 200, true);
  await post(host, 0, "orden", order(original, { kind: "ready" }));
  await room.act(guest, { kind: "ready" });
  await post(host, 0, "orden", order(await state(host, 0), { kind: "pause", paused: false }));
  const paused = await room.act(guest, { kind: "pause", paused: false });
  assert.equal(paused.pauseReason, "agreed");
  const old = await state(host, 0);

  at(72.9);
  const challenge = await state(secondLogin, 1, 409, true);
  assert.equal(challenge.error, "control_occupied");
  assert.equal((await state(host, 2, 409, true)).transfer, challenge.transfer);
  assert.equal((await post(secondLogin, 1, "orden", order(old, { kind: "pause", paused: true }), 409)).error,
    "control_occupied");
  assert.equal((await room.call("orden", host, order(old, { kind: "pause", paused: true }), 400,
    { "X-Midway-Control": "" })).error, "control_view");

  // Deliver an old order body only after another view has acquired the seat.
  const delayed = http.request(server.origin + basePath + room.api + "/orden", {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { Expect: "100-continue",
      Cookie: host, "X-Midway": "1", "Content-Type": "application/json",
      "X-Midway-Client-IP": "127.0.0.1", ...headers(0) }
  });
  t.after(() => delayed.destroy());
  await once(delayed, "continue");
  const transfer = { controlTransfer: challenge.transfer };
  const races = await Promise.allSettled([1, 2].map(index => post(secondLogin, index, "entrar", transfer)));
  assert.equal(races.filter(result => result.status === "fulfilled").length, 1);
  const winner = races.findIndex(result => result.status === "fulfilled") + 1;
  const loser = 3 - winner;
  assert.match(races[loser - 1].reason.message, /returned 409/);
  const current = await state(secondLogin, winner);
  assert.equal(current.game.human, old.game.human);
  assert.equal(current.game.time, paused.game.time);
  assert.equal(current.revision, old.revision);
  assert.notEqual(current.epoch, old.epoch);
  const response = once(delayed, "response");
  delayed.end(JSON.stringify(order(old, { kind: "pause", paused: true })));
  const [late] = await response;
  late.resume();
  assert.equal(late.statusCode, 409);
  assert.equal((await state(host, 0, 409)).error, "control_occupied");
  assert.equal((await post(host, 0, "orden", order(old, { kind: "pause", paused: true }), 409)).error,
    "control_occupied");
  await post(host, 2, "entrar", transfer, 409);
  await post(host, 0, "release-control", {});
  assert.equal((await state(secondLogin, winner)).epoch, current.epoch);
  assert.equal((await room.view(guest)).game.human, "jp");
  assert.ok((await post(secondLogin, winner, "orden",
    order(current, { kind: "pause", paused: true }))).pauseVote);

  at(84.8);
  assert.equal((await state(host, 3, 409, true)).error, "control_occupied");
  await room.view(guest);
  at(84.9);
  assert.equal((await state(secondLogin, winner, 409)).error, "control_available");
  const recovered = await state(host, 3, 200, true);
  assert.equal(recovered.game.human, old.game.human);
  assert.equal(recovered.game.time, paused.game.time);
  assert.equal(recovered.waitingForResume, true);
  assert.equal(recovered.pauseVote, null);
  await post(secondLogin, winner, "orden", order(current, { kind: "pause", paused: true }), 409);
  await post(host, 3, "orden", order(recovered, { kind: "pause", paused: true }));
  assert.equal((await room.act(guest, { kind: "pause", paused: true })).paused, false);
});

test("Two browser tabs sharing one verified session require an explicit transfer",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { origin, restart, login, create } = await installation(t);
    await restart();
    const host = await login("host");
    const room = await create(host, "ai");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const [name, value] = host.split("=");
    await context.addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
    const original = await context.newPage();
    const second = await context.newPage();
    const standalone = room.url.split("?")[0];
    await original.goto(standalone);
    await original.locator("#game-area").waitFor();
    await second.goto(standalone);
    const transfer = second.locator("#view-control-transfer");
    await transfer.waitFor();
    assert.equal(await original.locator("#view-control").evaluate(dialog => dialog.open), false);
    await transfer.click();
    await second.locator("#game-area").waitFor();
    await second.locator("#view-control").waitFor({ state: "hidden" });
    await original.locator("#view-control").waitFor();
    assert.equal(await original.locator("#view-control-transfer").isVisible(), false);
    assert.equal(await original.locator("#view-control-games").getAttribute("href"), "/#my-games");
  });

const deletion = { scenarioId: midway, confirm: true };

test("Deletion requires the installed service, explicit consent and the verified host view", async t => {
  const { restart, login, create, link, view, server, at } = await installation(t);
  const pilot = await login("host");
  const room = await create(pilot);
  const headers = async cookie => ({ "X-Midway-View": await view(cookie) });
  await room.call("delete", pilot, deletion, 404, await headers(pilot));
  await restart();
  const host = await login("host"), guest = await login("one"), stranger = await login("two");
  const auth = await headers(host);
  await room.call("entrar", guest, { invite: await link(room, host, "invite") });
  const before = room.bytes();
  await room.call("delete", host, undefined, 404, auth);
  await room.call("delete", host, deletion, 403);
  await room.call("delete", host, deletion, 403, { ...auth, "X-Midway": "0" });
  await room.call("delete", host, deletion, 403, { ...auth, Origin: "https://other.example.test" });
  await room.call("delete", host, { confirm: true }, 404, auth);
  await room.call("delete", host, { ...deletion, scenarioId: "other" }, 404, auth);
  for (const confirm of [undefined, false, 1, "true"]) {
    await room.call("delete", host, { ...deletion, confirm }, 400, auth);
  }
  await room.call("delete", room.seat, deletion, 401, auth);
  await room.call("delete", guest, deletion, 401, auth);
  await room.call("delete", guest, deletion, 403, await headers(guest));
  await room.call("delete", guest, { ...deletion, side: "us" }, 403, await headers(guest));
  await room.call("delete", stranger + "; " + room.seat, deletion, 403, await headers(stranger));
  at(61);
  const otherHost = await login("host");
  await room.call("delete", otherHost, deletion, 401, auth);
  server.host.enabled = false;
  server.saveStore();
  await room.call("delete", host, deletion, 403, auth);
  server.host.enabled = true;
  server.saveStore();
  at(3601);
  await room.call("delete", host, deletion, 401, auth);
  assert.ok(room.bytes().equals(before));
});

test("Deleting a live game closes both seats and a delayed write without refunding sponsorship", async t => {
  const { restart, login, create, link, view, server, list, request } = await installation(t);
  await restart();
  const host = await login("host"), guest = await login("one");
  const auth = { "X-Midway-View": await view(host) };
  const room = await create(host), other = await create(host);
  const otherBytes = other.bytes();
  const invite = await link(other, host, "invite");
  await room.call("entrar", guest, { invite: await link(room, host, "invite") });
  const back = await link(room, host, "return");
  await room.act(host, { kind: "ready" });
  assert.equal((await room.act(guest, { kind: "ready" })).game.phase, "play");
  const db = path.join(server.saves, "profiles-and-invitations.sqlite");
  const profiles = fs.readFileSync(db);
  fs.writeFileSync(room.file + ".tmp", room.bytes());

  // Hold a valid guest chat POST open after the listener accepts its headers.
  const pending = http.request(server.origin + basePath + room.api + "/chat", {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { Expect: "100-continue",
      Cookie: guest, "X-Midway": "1", "Content-Type": "application/json", "X-Midway-Client-IP": "127.0.0.1" }
  });
  t.after(() => pending.destroy());
  await once(pending, "continue");
  const { data, headers } = await request(room.api + "/delete", host, deletion, 200, auth);
  assert.deepEqual(data, { deleted: true });
  assert.equal(headers["cache-control"], "no-store");
  const response = once(pending, "response");
  pending.end(JSON.stringify({ id: randomUUID(), message: "Too late" }));
  const [late] = await response;
  late.resume();
  assert.equal(late.statusCode, 404);
  assert.ok(!fs.existsSync(room.file) && !fs.existsSync(room.file + ".tmp"));
  for (const cookie of [host, guest]) {
    await room.view(cookie, 404);
    await room.call("repeticion", cookie, undefined, 404);
    await request("/partida/" + room.id, cookie, undefined, 404);
  }
  await room.call("entrar", guest, { return: back }, 404);
  await room.call("link", host, { scenarioId: midway }, 404, auth);
  await room.call("delete", host, deletion, 404, auth);
  assert.deepEqual(await list(guest), []);
  assert.deepEqual(await list(host), [other.id]);
  assert.ok(fs.readFileSync(db).equals(profiles) && other.bytes().equals(otherBytes));
  assert.ok(await link(other, host, "invite") === invite);
  await restart();
  const renewed = await login("host");
  assert.deepEqual(await list(renewed), [other.id]);
  assert.deepEqual(await list(await login("one")), []);
  assert.equal((await other.view(renewed)).invitationQuota.used, 1);
  await room.view(renewed, 404);
  assert.ok(!fs.existsSync(room.file));
});

test("Host deletion covers waiting, paused and finished games across modes", async t => {
  const { restart, login, create, link, view, server, list } = await installation(t, {});
  await restart();
  const host = await login("host");
  const auth = { "X-Midway-View": await view(host) };
  const waiting = await create(host), solo = await create(host, "ai"), demo = await create(host, "demo");
  const invite = await link(waiting, host, "invite");
  await waiting.call("delete", host, deletion, 200, auth);
  await waiting.call("entrar", await login("one"), { invite }, 404);
  await solo.act(host, { kind: "ready" });
  assert.ok((await solo.act(host, { kind: "pause", paused: false })).paused);
  await solo.call("delete", host, deletion, 200, auth);
  await demo.act(host, { kind: "ready" });
  await server.stop();
  const saved = deserialize(demo.bytes());
  Object.assign(saved.state, { phase: "end", time: saved.history.at(-1).time,
    results: { winner: "draw", us: 0, jp: 0 } });
  fs.writeFileSync(demo.file, serialize(saved));
  await restart();
  const owner = await login("host");
  await demo.call("repeticion", owner);
  await demo.call("delete", owner, deletion, 200, { "X-Midway-View": await view(owner) });
  await demo.call("repeticion", owner, undefined, 404);
  await restart();
  assert.deepEqual(await list(await login("host")), []);
  for (const game of [waiting, solo, demo]) assert.ok(!fs.existsSync(game.file));
});

test("Deletion takes both embedded and direct boards back to My Games on the next poll",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { origin, restart, login, create, link, view } = await installation(t);
    await restart();
    const host = await login("host"), guest = await login("one");
    const room = await create(host);
    await room.call("entrar", guest, { invite: await link(room, host, "invite") });
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const pages = [];
    for (const cookie of [host, guest]) {
      const page = await browser.newPage({ ignoreHTTPSErrors: true });
      page.setDefaultTimeout(10000);
      const [name, value] = cookie.split("=");
      await page.context().addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
      // Only stand in for the Website shell. All board and API requests reach Core.
      const embedded = cookie === host;
      let showBoard = embedded;
      await page.route(url => url.pathname === "/", route => {
        const body = showBoard ? '<iframe data-demo-frame src="' + room.url + '"></iframe>' : "<h1>My Games</h1>";
        showBoard = false;
        return route.fulfill({ contentType: "text/html", body });
      });
      // The noncanonical path still exercises a standalone board.
      await page.goto(embedded ? origin + "/#play=" + encodeURIComponent(room.url.slice(origin.length)) :
        room.url.split("?")[0]);
      const board = embedded ? page.frameLocator("iframe") : page;
      await board.locator("#game-area").waitFor();
      pages.push(page);
    }
    const missing = pages.map(page => page.waitForResponse(response =>
      new URL(response.url()).pathname === basePath + room.api + "/estado" && response.status() === 404));
    await room.call("delete", host, deletion, 200, { "X-Midway-View": await view(host) });
    await Promise.all(missing);
    for (const page of pages) {
      await page.waitForURL(origin + "/#my-games");
      await page.getByRole("heading", { name: "My Games" }).waitFor();
      assert.equal(await page.locator("iframe, #game-area").count(), 0);
    }
  });

test("Installed links follow one verified session, including renewal, logout, replacement and expiry", async t => {
  const { restart, at, login, request, view, create, link, provider } = await installation(t);
  await restart();
  const host = await login("host");
  const room = await create(host);
  const tag = await view(host);
  const post = (cookie, headers, body = { scenarioId: midway }, status = 403) =>
    room.call("link", cookie, body, status, headers);
  await post(host, {});
  await post(host, { "X-Midway-View": tag, "X-Midway": "0" });
  await post(host, { "X-Midway-View": tag }, {}, 404);
  await post(host, { "X-Midway-View": tag }, { scenarioId: "other" }, 404);
  const solo = await create(host, "ai");
  await solo.call("link", host, { scenarioId: midway }, 403, { "X-Midway-View": tag });
  const first = await link(room, host, "invite");
  at(3490);
  assert.ok(await link(room, host, "invite") === first);
  assert.equal(provider.calls, 1);
  at(3601);
  const guest = await login("one");
  await post(guest, { "X-Midway-View": tag }, undefined, 401);
  await post(guest, { "X-Midway-View": await view(guest) });
  const joined = await room.call("entrar", guest, { invite: first });
  assert.equal(joined.game.human, "jp");
  const back = await link(room, host, "return");
  assert.ok(back !== first);
  const otherSession = await login("host");
  const other = await link(room, otherSession, "return");
  assert.ok(other !== back);
  await request("/api/access/email/logout", host, {});
  await room.call("entrar", guest, { return: back }, 403);
  await room.call("entrar", guest, { return: other });
  const replacement = await request("/api/access/email/verify", otherSession,
    { email: "host@example.test", token: "123456" });
  const next = replacement.headers["set-cookie"][0].split(";")[0];
  await room.call("entrar", guest, { return: other }, 403);
  const current = await link(room, next, "return");
  assert.ok(current !== back && current !== other);
  at(7100);
  await view(guest);
  at(7202);
  await room.call("entrar", guest, { return: current }, 403);
  assert.equal((await room.view(guest)).game.human, "jp");
});

test("Only one account can claim the installed invitation and only acceptance spends quota", async t => {
  const { restart, login, create, link, view, request, server, list } = await installation(t);
  await restart();
  const host = await login("host"), one = await login("one"), two = await login("two");
  const room = await create(host), other = await create(host);
  const before = room.bytes();
  const invite = await link(room, host, "invite");
  const second = await link(other, host, "invite");
  assert.ok(second !== invite && await link(room, host, "invite") === invite);
  assert.ok(room.bytes().equals(before) && deserialize(before).invitation === null);
  const waiting = await room.view(host);
  assert.equal(waiting.invite, null);
  assert.equal(waiting.invitationQuota.used, 0);
  const row = async cookie => (await request("/api/partidas", cookie)).data.games.find(g => g.id === room.id);
  assert.deepEqual(await row(host), { id: room.id, scenario: waiting.scenario, mode: "pvp", side: "us",
    phase: "setup", role: "host", joined: false, paused: false, updatedAt: deserialize(before).activeAt });
  await room.call("entrar", one, {}, 403);
  await room.call("entrar", one, { invite: second }, 403);
  await room.call("entrar", one, { invite, return: invite }, 403);
  await room.call("entrar", one, { return: invite }, 403);
  await room.call("entrar", one, { invite, side: "us" }, 403);
  await room.call("entrar", host, { invite }, 403);
  server.host.enabled = false;
  server.saveStore();
  await room.call("entrar", one, { invite }, 403);
  server.host.enabled = true;
  server.saveStore();
  const results = await Promise.all([one, two].map(async cookie => {
    const response = await fetch(server.origin + "/play/midway" + room.api + "/entrar", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Midway": "1",
        "X-Midway-Client-IP": "127.0.0.1", Cookie: cookie }, body: JSON.stringify({ invite })
    });
    await response.body.cancel();
    return response.status;
  }));
  assert.deepEqual([...results].sort(), [200, 403]);
  const [guest, stranger] = results[0] === 200 ? [one, two] : [two, one];
  assert.deepEqual(await list(stranger), []);
  assert.equal((await row(guest)).role, "guest");
  assert.equal((await row(host)).joined, true);
  await room.call("entrar", guest, { invite }, 403);
  await room.call("link", guest, { scenarioId: midway }, 403, { "X-Midway-View": await view(guest) });
  const back = await link(room, host, "return");
  assert.ok(back !== invite && await link(room, host, "return") === back);
  await room.call("entrar", stranger, { return: back }, 403);
  await room.call("entrar", guest, { return: back });
  await room.call("entrar", guest, { return: back });
  assert.equal((await other.call("entrar", stranger, { invite: second }, 409)).error, "invitation_scenario");
  assert.equal((await room.view(host)).invitationQuota.used, 1);
  for (const token of [invite, second, back]) {
    assert.ok(!JSON.stringify([await row(host), await row(guest), waiting, await room.view(host)]).includes(token));
    for (const file of fs.readdirSync(server.saves)) {
      assert.ok(!fs.readFileSync(path.join(server.saves, file)).includes(token));
    }
  }
});

for (const version of [1, 2]) {
  test("Installed upgrade keeps paused version " + version + " and disables permanent invitations", async t => {
    const { server, restart, login, request, link, create, list } = await installation(t, version === 1 ? {} : both);
    // By default the development server still writes the prior format.
    // For release checks repeat with an exported pre-upgrade Core tree.
    const previous = process.env.MIDWAY_PREVIOUS_CORE;
    await server.start(previous ? { coreServer: path.join(previous, "server/server.cjs") } : {});
    const original = await login("host"), partner = await login("one");
    const room = await create(original), waiting = await create(original);
    const legacy = (await waiting.view(original)).invite;
    assert.ok(/^[a-f0-9]{48}$/.test(legacy));
    await room.call("entrar", partner, { invite: (await room.view(original)).invite });
    await room.act(original, { kind: "ready" });
    await room.act(partner, { kind: "ready" });
    await room.act(original, { kind: "pause", paused: false });
    const paused = await room.act(partner, { kind: "pause", paused: false });
    const bytes = room.bytes();
    assert.equal(paused.saveVersion, version);
    assert.equal(paused.historyVersion, version);
    assert.equal(paused.pauseReason, "agreed");
    await restart();
    const guest = await login("one");
    assert.deepEqual(await list(guest), [room.id]);
    const recovered = await room.view(guest);
    assert.deepEqual(recovered.game, paused.game);
    assert.equal(recovered.pauseReason, "agreed");
    assert.equal((await request("/api/partidas", guest)).data.games[0].paused, true);
    await request("/api/access/email/logout", guest, {});
    const host = await login("host");
    assert.equal((await room.view(host)).game.time, paused.game.time);
    assert.ok(room.bytes().equals(bytes));
    await room.call("release-control", host, {});
    assert.equal((await waiting.view(host)).invite, null);
    const third = await login("two");
    await waiting.call("entrar", third, { invite: legacy }, 403);
    const current = await link(waiting, host, "invite");
    const back = await link(room, host, "return");
    await restart();
    const h = await login("host"), g = await login("one");
    await waiting.call("entrar", g, { invite: current }, 403);
    await room.call("entrar", g, { return: back }, 403);
    assert.ok(await link(room, h, "return") !== back);
    assert.equal((await room.view(h)).invitationQuota.used, 1);
    assert.deepEqual((await room.view(g)).game, paused.game);
    assert.ok(room.bytes().equals(bytes));
    await room.act(g, { kind: "pause", paused: true });
    assert.equal((await room.act(h, { kind: "pause", paused: true })).paused, false);
  });
}

test("A recovered guest can inspect but cannot order until two present players agree", async t => {
  const { at, create, link, login, restart } = await installation(t);
  await restart();
  const host = await login("host"), guest = await login("one");
  const room = await create(host, "pvp", 4);
  await room.call("entrar", guest, { invite: await link(room, host, "invite") });
  await room.act(host, { kind: "ready" });
  await room.act(guest, { kind: "ready" });
  await room.act(host, { kind: "pause", paused: false });
  const saved = await room.act(guest, { kind: "pause", paused: false });
  await room.act(host, { kind: "pause", paused: true });

  await restart();
  const returningGuest = await login("one");
  const returningHost = await login("host");
  const recovered = await room.view(returningGuest);
  assert.equal(recovered.waitingForResume, true);
  assert.equal(recovered.rivalConnected, false);
  assert.equal(recovered.pauseVote, null);
  assert.deepEqual(recovered.game, saved.game);
  assert.deepEqual(Object.keys(recovered.game.events), ["jp"]);
  assert.ok(Object.values(recovered.game.flights).length > 0);
  assert.ok(Object.values(recovered.game.flights).every(unit => unit.side === "jp"));
  const ship = Object.values(recovered.game.bases).find(unit => unit.side === "jp");
  const course = { kind: "course", ids: [ship.id], route: [] };
  await wait(1500);
  assert.equal((await room.view(returningGuest)).game.time, saved.game.time);
  await room.act(returningGuest, course, 422);
  await room.act(returningGuest, { kind: "pause", paused: true }, 422);

  const hostView = await room.view(returningHost);
  assert.deepEqual(Object.keys(hostView.game.events), ["us"]);
  assert.ok(Object.values(hostView.game.flights).every(unit => unit.side === "us"));
  const request = await room.act(returningGuest, { kind: "pause", paused: true });
  assert.equal(request.pauseVote, "jp");
  assert.equal(request.paused, true);
  assert.equal(request.game.time, saved.game.time);
  await wait(1500);
  assert.equal((await room.view(returningGuest)).game.time, saved.game.time);
  assert.deepEqual((await room.act(returningGuest, course, 422)).game, saved.game);

  // Keep the host present while the guest misses the presence deadline.
  at(7);
  await room.view(returningHost);
  at(13);
  const expired = await room.act(returningHost, { kind: "pause", paused: true }, 422);
  assert.equal(expired.paused, true);
  assert.equal(expired.game.time, saved.game.time);
  assert.equal((await room.view(returningGuest)).pauseVote, null);
  const secondRequest = await room.act(returningHost, { kind: "pause", paused: true });
  assert.equal(secondRequest.pauseVote, "us");
  assert.equal(secondRequest.game.time, saved.game.time);
  const resumed = await room.act(returningGuest, { kind: "pause", paused: true });
  assert.equal(resumed.paused, false);
  assert.equal(resumed.waitingForResume, false);
  await room.act(returningGuest, course);
  const deadline = performance.now() + 10000;
  while (performance.now() < deadline) {
    if ((await room.view(returningGuest)).game.time > saved.game.time) return;
    await wait(100);
  }
  assert.fail("The simulation clock did not advance after both players agreed");
});

for (const interruption of ["presence timeout", "timeout with a pending vote", "logout"]) {
  test("An agreed pause requires fresh consent after " + interruption, async t => {
    const { at, create, link, login, request, restart } = await installation(t);
    await restart();
    let host = await login("host");
    const guest = await login("one");
    const room = await create(host, "pvp", 4);
    await room.call("entrar", guest, { invite: await link(room, host, "invite") });
    await room.act(host, { kind: "ready" });
    await room.act(guest, { kind: "ready" });
    await room.act(host, { kind: "pause", paused: false });
    const agreed = await room.act(guest, { kind: "pause", paused: false });
    assert.equal(agreed.pauseReason, "agreed");
    assert.equal(agreed.waitingForResume, false);
    const ship = Object.values(agreed.game.bases).find(unit => unit.side === "jp");
    const course = { kind: "course", ids: [ship.id], route: [] };
    const frozen = await room.act(guest, course);
    assert.equal(frozen.waitingForResume, false);

    if (interruption === "logout") {
      await request("/api/access/email/logout", host, {});
    } else if (interruption === "timeout with a pending vote") {
      assert.equal((await room.act(host, { kind: "pause", paused: true })).pauseVote, "us");
      at(7);
      await room.view(guest);
      at(13);
    } else {
      // The timer must detect the absence even before a player returns.
      const version = deserialize(room.bytes()).version;
      at(15);
      const deadline = performance.now() + 2000;
      while (deserialize(room.bytes()).version === version && performance.now() < deadline) await wait(25);
      assert.ok(deserialize(room.bytes()).version > version);
    }

    const returning = await room.view(guest);
    const waiting = await room.call("orden", guest, order(returning, course), 422);
    assert.equal(waiting.rivalConnected, false);
    assert.equal(waiting.paused, true);
    assert.equal(waiting.waitingForResume, true);
    assert.equal(waiting.pauseVote, null);
    assert.deepEqual(waiting.game, frozen.game);

    if (interruption === "logout") {
      at(90);
      host = await login("host");
      await room.view(guest);
    }
    assert.equal((await room.view(host)).waitingForResume, true);
    const first = await room.act(guest, { kind: "pause", paused: true });
    assert.equal(first.pauseVote, "jp");
    assert.equal(first.paused, true);
    assert.equal(first.game.time, frozen.game.time);
    const resumed = await room.act(host, { kind: "pause", paused: true });
    assert.equal(resumed.paused, false);
    assert.equal(resumed.waitingForResume, false);
    assert.deepEqual(Object.keys(resumed.game.events), ["us"]);
  });
}

test("Two verified rotations keep the same private views during play and agreed pause", async t => {
  const { at, login, create, request, provider, view, secrets, restart, list } = await fixture(t);
  const host = await login("host"), guest = await login("one");
  const tag = await view(host);
  // Keep the play lease active across both account rotations.
  const room = await create(host, "pvp", 2);
  const { invite } = await room.view(host);
  await room.call("entrar", guest, { invite });
  const poll = async (status = 200) => request(room.api + "/estado", host, undefined, status, { "X-Midway-View": tag });
  at(3479);
  await room.act(host, { kind: "ready" });
  await room.act(guest, { kind: "ready" });
  assert.equal(provider.calls, 0);
  at(3481);
  const [first, second] = await Promise.all([poll(), poll()]);
  assert.equal(provider.calls, 1);
  assert.ok(!first.headers["set-cookie"] && !second.headers["set-cookie"]);
  assert.equal(first.data.game.human, "us");
  assert.equal((await room.view(guest)).game.human, "jp");
  assert.equal(provider.calls, 2);
  // Keep both seats present across the original hour boundary.
  for (let time = 3491; time <= 3601; time += 10) {
    at(time);
    await Promise.all([poll(), room.view(guest)]);
  }
  assert.equal((await poll()).data.paused, false);
  await room.act(host, { kind: "pause", paused: false });
  const paused = await room.act(guest, { kind: "pause", paused: false });
  assert.equal(paused.pauseReason, "agreed");
  const saved = () => deserialize(room.bytes());
  const before = saved();
  assert.equal(before.saveVersion, 2);
  assert.equal(before.historyVersion, 2);
  at(6962);
  await Promise.all([poll(), room.view(guest)]);
  at(7202);
  assert.equal(provider.calls, 4);
  assert.ok(await view(host) === tag);
  assert.equal((await poll()).data.game.time, paused.game.time);
  assert.equal((await room.view(guest)).pauseReason, "agreed");
  for (const token of secrets) {
    assert.ok(!room.bytes().includes(token) && !JSON.stringify(first).includes(token) &&
      !host.includes(token) && !guest.includes(token));
  }
  await restart();
  assert.equal((await poll(401)).data.error, "session_expired");
  const h = await login("host"), g = await login("one");
  assert.deepEqual(await list(g), [room.id]);
  assert.equal((await room.view(h)).invitationQuota.used, 1);
  assert.equal((await room.view(g)).pauseReason, "agreed");
  assert.deepEqual(saved().history, before.history);
  assert.deepEqual(saved().players, before.players);
  assert.deepEqual(saved().seats, before.seats);
  await room.act(h, { kind: "pause", paused: true });
  assert.ok((await room.view(g)).paused);
  assert.equal((await room.act(g, { kind: "pause", paused: true })).paused, false);
});

for (const own of [false, true]) {
  test("Natural expiry preserves only the seated " + (own ? "entitled" : "sponsored") + " guest", async t => {
    const { at, login, create, request, provider, view, list, server } = await fixture(t, own);
    const host = await login("host");
    const tag = await view(host);
    const room = await create(host, "pvp", 0.5);
    const other = await create(host);
    const invite = (await room.view(host)).invite;
    at(300);
    const guest = await login("one");
    await room.call("entrar", guest, { invite });
    at(3595);
    provider.error = 503;
    await room.act(host, { kind: "ready" });
    await room.act(guest, { kind: "ready" });
    assert.equal(provider.calls, 1);
    at(3600);
    const expired = await request(room.api + "/estado", host, undefined, 401, { "X-Midway-View": tag });
    assert.equal(expired.data.error, "session_expired");
    assert.equal(provider.calls, 1);
    await wait(250);
    const stopped = await room.view(guest);
    assert.equal(stopped.pauseReason, "disconnect");
    assert.equal(stopped.rivalConnected, false);
    assert.deepEqual(await list(guest), [room.id]);
    await other.view(guest, 401);
    const wrong = await login("other");
    assert.deepEqual(await list(wrong), []);
    await room.view(wrong, 401);
    await room.call("entrar", wrong, { invite }, 403);
    server.host.enabled = false;
    server.saveStore();
    await room.view(guest, 403);
    assert.deepEqual(await list(guest), []);
    server.host.enabled = true;
    server.saveStore();
    provider.error = null;
    const renewed = await login("host");
    const returned = await room.view(renewed);
    assert.equal(returned.invitationQuota.used, own ? 0 : 1);
    assert.equal(returned.game.time, stopped.game.time);
    assert.equal(returned.invite, null);
    await room.act(guest, { kind: "pause", paused: true });
    assert.equal((await room.act(renewed, { kind: "pause", paused: true })).paused, false);
    await room.act(guest, { kind: "pause", paused: false });
    const frozen = await room.act(renewed, { kind: "pause", paused: false });
    await room.act(guest, { kind: "pause", paused: true });
    at(3800);
    await room.view(guest);
    at(7200);
    await wait(250);
    const agreed = await room.view(guest);
    assert.equal(agreed.pauseReason, "agreed");
    assert.equal(agreed.pauseVote, null);
    assert.equal(agreed.game.time, frozen.game.time);
    assert.deepEqual(await list(guest), [room.id]);
  });
}

test("A late provider refusal still withdraws the guest's test grant", async t => {
  const { at, login, create, request, provider, view, list } = await fixture(t, true);
  const host = await login("host");
  const tag = await view(host);
  const room = await create(host);
  at(300);
  const guest = await login("one");
  await room.call("entrar", guest, { invite: (await room.view(host)).invite });
  at(3599);
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  provider.started = started.resolve;
  provider.pending = release.promise;
  provider.error = 400;
  const poll = request(room.api + "/estado", host, undefined, 401, { "X-Midway-View": tag });
  await started.promise;
  at(3600);
  release.resolve();
  assert.equal((await poll).data.error, "session_expired");
  assert.deepEqual(await list(guest), []);
  await room.view(guest, 403);
});

test("Provider refusal closes a test grant until verified recovery and two new votes", async t => {
  const { at, login, create, request, provider, view, list } = await fixture(t, true);
  const host = await login("host");
  const tag = await view(host);
  const room = await create(host, "pvp", 4);
  const { invite } = await room.view(host);
  at(300);
  const guest = await login("one");
  await room.call("entrar", guest, { invite });
  at(3479);
  await room.act(host, { kind: "ready" });
  await room.act(guest, { kind: "ready" });
  provider.error = 400;
  at(3480);
  const denied = await request(room.api + "/estado", host, undefined, 401, { "X-Midway-View": tag });
  assert.equal(denied.data.error, "session_expired");
  assert.deepEqual(await list(guest), []);
  await room.view(guest, 403);
  await wait(250);
  const saved = deserialize(room.bytes());
  assert.equal(saved.pauseReason, "disconnect");
  const wrong = await login("other");
  await room.view(wrong, 401);
  assert.deepEqual(await list(guest), []);
  const current = await login("host");
  assert.deepEqual(await list(guest), [room.id]);
  const paused = await room.view(guest);
  assert.equal(paused.rivalConnected, false);
  assert.equal(paused.game.time, saved.state.time);
  assert.equal(paused.game.human, "jp");
  await room.act(guest, { kind: "pause", paused: true }, 422);
  const returned = await room.view(current);
  assert.equal(returned.invitationQuota.used, 0);
  assert.equal(returned.game.human, "us");
  assert.deepEqual(deserialize(room.bytes()).history, saved.history);
  assert.ok((await room.act(current, { kind: "pause", paused: true })).paused);
  assert.equal((await room.act(guest, { kind: "pause", paused: true })).paused, false);
  await wait(1600);
  assert.ok((await room.view(guest)).game.time > paused.game.time);
});

test("A temporary provider outage retries once before expiry without changing the view", async t => {
  const { at, login, request, provider, view } = await fixture(t);
  const host = await login("host");
  const tag = await view(host);
  const read = () => request("/api/access/view", host, undefined, 200, { "X-Midway-View": tag });
  at(3490);
  provider.error = 503;
  await read();
  await read();
  assert.equal(provider.calls, 1);
  provider.error = null;
  at(3506);
  await read();
  assert.equal(provider.calls, 2);
  at(3601);
  await read();
  assert.ok((await request("/api/access", host)).data.modes.includes("pvp"));
});

for (const race of ["logout", "change", "revocation", "expiry", "identity"]) {
  test("In-flight rotation cannot override " + race, { timeout: 15000 }, async t => {
    const { at, login, provider, view, request, server } = await fixture(t);
    const host = await login("host");
    const tag = await view(host);
    const started = Promise.withResolvers(), release = Promise.withResolvers();
    provider.started = started.resolve;
    provider.pending = release.promise;
    at(3500);
    const pending = () => request("/api/access/view", host, undefined, 401, { "X-Midway-View": tag });
    const checks = Promise.all([pending(), pending()]);
    await started.promise;
    let other;
    try {
      if (race === "logout") await request("/api/access/email/logout", host, {});
      if (race === "change") {
        const response = await request("/api/access/email/verify", host, { email: "one@example.test", token: "123456" });
        other = response.headers["set-cookie"][0].split(";")[0];
      }
      if (race === "revocation") { server.host.enabled = false; server.saveStore(); }
      if (race === "expiry") at(3600);
      if (race === "identity") provider.other = true;
    } finally { release.resolve(); }
    for (const response of await checks) {
      assert.equal(response.data.error, "session_expired");
      assert.ok(!response.headers["set-cookie"]);
    }
    assert.equal(provider.calls, 1);
    assert.equal((await request("/api/access", host)).data.signedIn, false);
    if (other) {
      const current = await request("/api/access", other);
      assert.deepEqual(current.data.modes, ["demo"]);
      assert.ok(current.headers["x-midway-view"] !== tag);
      const old = await request("/api/access/view", other, undefined, 401, { "X-Midway-View": tag });
      assert.equal(old.data.error, "session_changed");
    }
  });
}

test("A two-hour demo warns at four hours for twelve minutes and keeps its initial pace", async t => {
  const { at, create, login, restart, list, view } = await installation(t);
  await restart();
  const host = await login("host");
  const room = await create(host, "demo", 1);
  const started = await room.act(host, { kind: "ready" });
  await room.act(host, { kind: "pause", paused: false });
  await room.act(host, { kind: "speed", speed: 4 });
  const { expiresAt, closesAt, now } = started.playSession;
  assert.equal(expiresAt - now, 4 * 3600000);
  assert.equal(closesAt - expiresAt, 12 * 60000);
  for (const time of [3490, 6980, 10470, 13960]) {
    at(time);
    await view(host);
  }
  at(14399);
  assert.equal((await room.view(host)).playSession.status, "active");
  at(14400);
  assert.equal((await room.view(host)).playSession.status, "warning");
  const blocked = await room.act(host, { kind: "speed", speed: 2 }, 422);
  assert.equal(blocked.speed, 4);
  assert.equal(blocked.playSession.expiresAt, expiresAt);
  const renewed = await room.call("renew-play", host, { epoch: blocked.epoch });
  assert.equal(renewed.playSession.status, "active");
  assert.equal(renewed.playSession.expiresAt - renewed.playSession.now, 4 * 3600000);
  await room.call("renew-play", host, { epoch: started.epoch }, 409);
  await room.call("leave-play", host, { epoch: started.epoch }, 409);
  await room.call("leave-play", host, { epoch: renewed.epoch });
  assert.equal((await room.view(host, 410)).error, "play_session_closed");
  assert.ok((await list(host)).includes(room.id));
  const reopened = await room.call("entrar", host, {});
  assert.equal(reopened.game.human, "us");
  assert.equal(reopened.playSession.status, "active");
});

test("An AI warning uses the configured percentage and survives account revalidation", async t => {
  const { at, create, login, restart, view, list } = await installation(t,
    { MIDWAY_PLAY_SESSION_WARNING_PERCENT: "20" });
  await restart();
  const host = await login("host");
  const tag = await view(host);
  const room = await create(host, "ai", 4);
  const started = await room.act(host, { kind: "ready" });
  const { expiresAt, closesAt, now } = started.playSession;
  assert.equal(expiresAt - now, 70 * 60000);
  assert.equal(closesAt - expiresAt, 7 * 60000);
  at(4200);
  const denied = await room.call("renew-play", host, { epoch: started.epoch }, 401, { "X-Midway-View": tag });
  assert.equal(denied.error, "session_expired");
  const verified = await login("host");
  const warning = await room.view(verified);
  assert.equal(warning.playSession.status, "warning");
  assert.equal(warning.playSession.expiresAt, expiresAt);
  const renewed = await room.call("renew-play", verified, { epoch: warning.epoch });
  assert.equal(renewed.playSession.status, "active");
  await room.act(verified, { kind: "pause", paused: true });
  assert.equal((await room.view(verified)).paused, false);
  at(8820);
  assert.equal((await room.view(verified, 401)).error, "seat");
  const signedIn = await login("host");
  assert.equal((await room.call("renew-play", signedIn, { epoch: renewed.epoch }, 410)).error,
    "play_session_closed");
  assert.ok((await list(signedIn)).includes(room.id));
});

test("One or both PvP leases can expire and both players must approve resuming", async t => {
  const { at, create, link, login, restart, list, view } = await installation(t);
  await restart();
  const host = await login("host"), guest = await login("one");
  const room = await create(host, "pvp", 4);
  at(5);
  await room.call("entrar", guest, { invite: await link(room, host, "invite") });
  await room.act(host, { kind: "ready" });
  await room.act(guest, { kind: "ready" });
  at(3490);
  await view(host);
  await view(guest);

  at(4200);
  const hostWarning = await room.view(host);
  const guestActive = await room.view(guest);
  assert.equal(hostWarning.playSession.status, "warning");
  assert.equal(guestActive.playSession.status, "active");
  assert.equal(guestActive.waitingForResume, true);
  await room.act(guest, { kind: "pause", paused: true }, 422);
  at(4205);
  const guestWarning = await room.view(guest);
  assert.equal(guestWarning.playSession.status, "warning");
  await room.call("renew-play", host, { epoch: hostWarning.epoch });
  assert.equal((await room.view(guest)).playSession.status, "warning");
  await room.act(host, { kind: "pause", paused: true }, 422);
  await room.call("renew-play", guest, { epoch: guestWarning.epoch });
  assert.equal((await room.act(host, { kind: "pause", paused: true })).paused, true);
  assert.equal((await room.act(guest, { kind: "pause", paused: true })).paused, false);
  await room.call("leave-play", guest, { epoch: (await room.view(guest)).epoch });
  assert.equal((await room.view(host)).waitingForResume, true);
  assert.ok((await list(guest)).includes(room.id));
  assert.equal((await room.call("entrar", guest, {})).game.human, "jp");
});

test("A transferred warning resumes only a renewal already requested before account revalidation",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { at, origin, restart, login, create, view } = await installation(t);
    await restart();
    const host = await login("host");
    const room = await create(host, "ai", 4);
    at(3490);
    await view(host);
    at(4190);

    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ ignoreHTTPSErrors: true });
    const [name, value] = host.split("=");
    await context.addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
    await context.route(url => url.pathname === "/", route => route.fulfill({
      contentType: "text/html", body: '<iframe data-demo-frame src="' + room.url + '"></iframe>'
    }));

    const first = await context.newPage();
    await first.goto(origin + "/#play=test");
    await first.frameLocator("iframe").locator("#game-area").waitFor();
    at(4200);
    await first.frameLocator("iframe").locator("#play-session-warning").waitFor();

    const second = await context.newPage();
    const board = second.frameLocator("iframe");
    const warning = board.locator("#play-session-warning");
    const transfer = board.locator("#view-control-transfer");
    const renewing = url => url.pathname.endsWith("/renew-play");
    let attempts = 0;
    await second.route(renewing, async route => {
      if (++attempts === 1) await context.clearCookies();
      await route.continue();
    });

    await second.goto(origin + "/#play=test");
    await transfer.click();
    await warning.waitFor();
    assert.equal(attempts, 0);

    await board.locator("#play-session-renew").click();
    await board.locator("#account-email").fill("host@example.test");
    await board.locator("#account-submit").click();
    await board.locator("#account-code").fill("123456");
    await board.locator("#account-submit").click();

    const renewed = second.waitForResponse(response => renewing(new URL(response.url())) && response.ok());
    await transfer.click();
    await renewed;
    await warning.waitFor({ state: "hidden" });
    assert.equal(attempts, 2);
  });

test("The play warning handles embedded play, renewal retries and timeout over HTTPS",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { at, origin, restart, login, create, view } = await installation(t);
    await restart();
    const host = await login("host");
    const rooms = await Promise.all([create(host, "demo", 4), create(host, "ai", 4), create(host, "ai", 4)]);
    // Keep the account verified while the game-session deadlines are advanced.
    let seconds = 3490;
    at(seconds);
    await view(host);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const [name, value] = host.split("=");
    for (const [index, room] of rooms.entries()) {
      const embedded = index === 0;
      const page = await browser.newPage({ ignoreHTTPSErrors: true,
        viewport: { width: 1280, height: 800 } });
      page.setDefaultTimeout(10000);
      await page.context().addCookies([{ name, value, url: origin, secure: true, httpOnly: true }]);
      // The shell stands in for Website only. Core serves the board and API.
      let showBoard = embedded;
      await page.route(url => url.pathname === "/", route => {
        const body = showBoard ? '<iframe data-demo-frame style="width:100%;height:100vh" src="' + room.url +
          '"></iframe>' : "<h1>My Games</h1>";
        showBoard = false;
        return route.fulfill({ contentType: "text/html", body });
      });
      const shell = embedded ? origin + "/#play=" + encodeURIComponent(room.url.slice(origin.length)) :
        room.url.split("?")[0];
      const entry = page.waitForResponse(response => response.ok() &&
        new URL(response.url()).pathname === basePath + room.api + "/estado");
      await page.goto(shell);
      const board = embedded ? page.frameLocator("iframe") : page;
      await board.locator("#game-area").waitFor();
      const control = await (await entry).request().headerValue("x-midway-control");
      const state = () => room.call("estado", host, undefined, 200,
        { "X-Midway-Control": control, "X-Midway-Control-Entry": "0" });
      // Keep the browser's controller connected as the play-session clock advances.
      async function advance(target) {
        while (target - seconds > 10) {
          at(seconds += 10);
          await state();
        }
        at(seconds = target);
      }
      await advance(embedded ? 3600 : 4200);
      const dialog = board.getByRole("dialog", { name: "Your game session expired" });
      await dialog.waitFor();
      const timer = dialog.getByRole("timer");
      const initialTime = await timer.textContent();
      const renew = dialog.getByRole("button", { name: "Renew session" });
      assert.match(initialTime, /^\d+:\d{2}$/);
      assert.ok(await renew.evaluate(button => button === document.activeElement));
      await page.keyboard.press("Escape");
      assert.ok(await dialog.isVisible());
      if (embedded) {
        const exit = dialog.getByRole("button", { name: "Exit to My Games" });
        const exitBox = await exit.boundingBox();
        assert.equal(exitBox.y, (await renew.boundingBox()).y);
        assert.ok(exitBox.height >= 44);
        await exit.click();
        await page.waitForURL(/#my-games$/);
        await page.getByRole("heading", { name: "My Games" }).waitFor();
        assert.equal((await room.view(host, 410)).error, "play_session_closed");
      } else if (index === 1) {
        const exit = dialog.getByRole("button", { name: "Exit to My Games" });
        assert.equal((await exit.boundingBox()).y, (await renew.boundingBox()).y);
        const status = dialog.getByRole("status");
        const renewal = url => url.pathname.endsWith("/renew-play");
        let attempts = 0;
        let release;
        const held = new Promise(resolve => { release = resolve; });
        await page.route(renewal, async route => {
          attempts++;
          if (attempts === 1) {
            await held;
            return route.abort("timedout");
          }
          if (attempts === 2) return route.fulfill({ status: 409, json: { error: "conflict" } });
          await route.continue();
        });
        const button = await renew.boundingBox();
        await page.mouse.dblclick(button.x + button.width / 2, button.y + button.height / 2);
        await renew.locator("xpath=self::*[@disabled]").waitFor();
        assert.ok(await exit.isDisabled());
        release();
        await status.filter({ hasText: /\S/ }).waitFor();
        assert.equal(attempts, 1);
        assert.ok(await renew.evaluate(element => element === document.activeElement));
        const retryMessage = await status.textContent();
        await renew.click();
        await status.filter({ hasText: retryMessage }).waitFor();
        assert.equal(attempts, 2);
        assert.equal((await state()).playSession.status, "warning");
        await renew.click();
        await dialog.waitFor({ state: "hidden" });
        assert.equal(attempts, 3);
        assert.equal((await state()).playSession.status, "active");
        await room.call("release-control", host, {}, 200, { "X-Midway-Control": control });
      } else {
        await advance(4210);
        await timer.filter({ hasNotText: initialTime }).waitFor();
        const { now, closesAt } = (await state()).playSession;
        await advance(seconds + (closesAt - now) / 1000);
        await page.waitForURL(/#my-games$/);
        assert.equal((await room.view(host, 410)).error, "play_session_closed");
      }
      await page.close();
    }
  });
