"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { fixture, midway } = require("./scenario-fixture.cjs");

// Exercise the same source the service sends, with no board, engine or DOM.
function client() {
  const script = readFileSync(require.resolve("../interface/web/game.js"), "utf8");
  const parts = script.split("(function mountLegacyBoard()");
  assert.equal(parts.length, 2);
  const timers = [], replies = [], requests = [], snapshots = [], messages = [], closed = [];
  const identity = { scenario: { id: midway, version: 4, ruleset: "aeronaval.midway", rulesVersion: 3 },
    definition: { schemaVersion: 1, sha256: "fixture" }, saveVersion: 1, historyVersion: 1 };
  const roomId = "a".repeat(24);
  const create = runInNewContext(parts[0] + "\ncreateMidwayRoomTransport", {
    crypto: { randomUUID }, AbortSignal,
    setTimeout: (callback, delay) => timers.push({ callback, delay }),
    async fetch(url, options) {
      requests.push({ url, options });
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return Response.json(reply);
    }
  });
  const transport = create({ basePath: "/pilot", roomId, identity, boundRoomId: roomId }, {
    snapshot: (state, change) => snapshots.push({ state, change }),
    chatMessage: entry => messages.push(entry.seq),
    chatReady() {},
    closed: reason => closed.push(reason)
  });
  const state = (version, chat = [], epoch = "first") => ({
    ...identity, roomId, epoch, version, game: { human: "us", phase: "play" },
    chat: chat.map(seq => ({ seq, side: "jp", text: "Message " + seq }))
  });
  async function poll(delay, reply) {
    assert.equal(timers.length, 1);
    const timer = timers.shift();
    assert.equal(timer.delay, delay);
    replies.push(reply);
    await timer.callback();
  }
  return { transport, state, poll, timers, replies, requests, messages, snapshots, closed };
}

test("Room polling skips stale snapshots, accepts a new epoch and delivers each chat sequence once", async () => {
  const { transport, state, poll, timers, messages, snapshots } = client();
  await transport.enterBoard(state(8, [1]));
  await poll(500, state(7, [2]));
  assert.equal(snapshots.length, 1);
  assert.deepEqual(messages, [1]);
  await poll(500, new Error("offline"));
  assert.equal(transport.connected, false);
  assert.equal(await transport.remote({ kind: "ready" }), null);
  await poll(1600, state(8, [1, 2]));
  assert.equal(transport.connected, true);
  assert.equal(snapshots.at(-1).change.changed, false);
  await poll(500, { ...state(1, [1, 2, 3], "second"), waitingForResume: true });
  assert.equal(snapshots.at(-1).change.newEpoch, true);
  assert.equal(snapshots.at(-1).change.enteredWait, true);
  assert.deepEqual(messages, [1, 2, 3]);
  await poll(500, { ...state(2, [], "second"), game: { human: "jp", phase: "play" } });
  assert.equal(transport.leaving, true);
  assert.equal(timers.length, 0);
  assert.equal(snapshots.length, 3);
});

test("Replay transport requires the finished seat's exact room identity", async () => {
  const { transport, state, poll, replies, requests, closed } = client();
  await transport.enterBoard(state(1));
  await assert.rejects(transport.loadReplay(), /unfinished/);
  assert.equal(requests.length, 0);
  const end = { ...state(2), game: { human: "us", phase: "end" } };
  await poll(500, end);
  const replay = { ...end, frames: [{ time: 0 }, { time: 420 }] };
  delete replay.game;
  replies.push(replay, { ...replay, definition: { ...replay.definition, sha256: "different" } });
  assert.deepEqual((await transport.loadReplay()).frames, replay.frames);
  assert.equal(requests.at(-1).url, transport.api + "/repeticion?scenarioId=" + midway);
  await assert.rejects(transport.loadReplay(), /Incompatible room/);
  assert.equal(closed.length, 1);
  assert.equal(transport.leaving, true);
});

test("A matching digest alone cannot authorize a different replay reader", async () => {
  for (const change of [
    r => r.definition.schemaVersion++, r => r.scenario.version++, r => r.scenario.rulesVersion++,
    r => r.scenario.ruleset = "air.sector", r => r.saveVersion++, r => r.historyVersion++
  ]) {
    const { transport, state, replies, closed } = client();
    const end = { ...state(1), game: { human: "us", phase: "end" } };
    await transport.enterBoard(end);
    const replay = structuredClone({ ...end, frames: [] });
    delete replay.game;
    change(replay);
    replies.push(replay);
    await assert.rejects(transport.loadReplay(), /Incompatible room/);
    assert.equal(closed.length, 1);
  }
});

test("A PvP seat reconnects and retries lost chat and ready responses without duplicate effects",
  { skip: !process.env.CHROME_BIN, timeout: 45000 }, async t => {
    const { chromium } = require("playwright");
    const server = await fixture(t);
    const us = await server.login("host"), jp = await server.login("one");
    const { data: { id } } = await server.request("/pilot/api/partidas", us,
      { scenarioId: midway, mode: "pvp", side: "us", speed: 1 }, 201);
    const api = "/pilot/api/partida/" + id;
    const state = async cookie => (await server.request(api + "/estado", cookie)).data;
    await server.request(api + "/entrar", jp, { invite: (await state(us)).invite });
    const initial = await state(us);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ locale: "en", viewport: { width: 1440, height: 900 } });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const [name, value] = us.split(/=(.*)/s);
    await page.context().addCookies([{ name, value, url: server.origin }]);
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#game-area").waitFor();
    await page.locator("#language").selectOption("en");

    const attempts = { chat: [], orden: [] };
    let offline = false;
    await page.route(url => url.pathname.startsWith(api + "/"), async route => {
      const endpoint = new URL(route.request().url()).pathname.split("/").at(-1);
      if (offline && endpoint === "estado") return route.abort("internetdisconnected");
      if (!Object.hasOwn(attempts, endpoint)) return route.continue();
      const sent = attempts[endpoint];
      sent.push(route.request().postDataJSON());
      if (sent.length === 1) {
        // Commit on the real server, then lose only the response.
        const response = await route.fetch();
        assert.equal(response.status(), 200);
        return route.abort("failed");
      }
      return route.continue();
    });

    await page.locator("#chat-toggle").click();
    await page.locator("#chat-input").fill("First message");
    await page.locator("#chat-input").press("Enter");
    await page.waitForFunction(() => document.getElementById("chat-input").value === "");
    offline = true;
    await page.locator("#room-status").filter({ hasText: "Reconnecting" }).waitFor();
    assert(await page.locator("#start").isDisabled());
    await server.request(api + "/chat", jp, { id: randomUUID(), message: "While offline" });
    offline = false;
    await page.locator("#chat-messages li").filter({ hasText: "While offline" }).waitFor();
    await page.locator("#start").click();
    await page.waitForFunction(() => document.getElementById("room-status").textContent.includes("You are ready"));
    for (const [endpoint, sent] of Object.entries(attempts)) {
      assert.equal(sent.length, 2, endpoint);
      assert.deepEqual(sent[0], sent[1]);
      assert.equal(sent[0].roomId, id);
      assert.equal(sent[0].side, "us");
    }
    const current = await state(us);
    assert.equal(current.epoch, initial.epoch);
    assert.equal(current.revision, initial.revision + 1);
    assert.equal(current.ready.us, true);
    assert.deepEqual(current.chat.map(m => m.text), ["First message", "While offline"]);
    assert.equal(await page.locator("#chat-messages li").count(), 2);
    await page.reload();
    await page.locator("#game-area").waitFor();
    assert.equal(await page.locator("#chat-messages li").count(), 2);
    assert.equal((await state(jp)).ready.us, true);
    assert.deepEqual(errors, []);
  });
