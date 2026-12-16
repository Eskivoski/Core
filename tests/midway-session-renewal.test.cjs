"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: wait } = require("node:timers/promises");
const { deserialize } = require("node:v8");
const { remote, both } = require("./fixtures/l04/remote.cjs");

// Only wall time moves. Keep the simulation timer, service and TLS proxy real.
async function fixture(t, own = false) {
  const p = await remote(t);
  const { root, users } = p.server;
  const clock = path.join(root, "time");
  const preload = path.join(root, "time.cjs");
  function at(seconds) {
    fs.writeFileSync(clock + ".tmp", String(1800000000000 + seconds * 1000));
    fs.renameSync(clock + ".tmp", clock);
  }
  at(0);
  fs.writeFileSync(preload, "const fs = require('node:fs'); Date.now = () => Number(fs.readFileSync(" +
    JSON.stringify(clock) + ", 'ascii'));");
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
  const restart = () => p.restart({ ...both, NODE_OPTIONS: '--require="' + preload.replaceAll("\\", "/") + '"',
    MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:" + auth.address().port });
  await restart();
  const view = async cookie => (await p.request("/api/access", cookie)).headers["x-midway-view"];
  const list = async cookie => (await p.request("/api/partidas", cookie)).data.games.map(g => g.id);
  return { ...p, provider, secrets, at, restart, view, list };
}

test("Two verified rotations keep the same private views during play and agreed pause", async t => {
  const { at, login, create, request, provider, view, secrets, restart, list } = await fixture(t);
  const host = await login("host"), guest = await login("one");
  const tag = await view(host);
  const room = await create(host, "pvp", 4);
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
