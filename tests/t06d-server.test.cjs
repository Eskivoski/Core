"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createExercise, host } = require("./fixtures/t06d/server.cjs");
const { openAuthority } = require("./fixtures/t06c/authority.cjs");

async function exercise(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "t06d-http-"));
  const { server, links } = createExercise({ directory, delay: 60000, replayFor: ["ada"] });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  });
  server.listen(0, host);
  await once(server, "listening");
  assert.equal(server.address().address, "127.0.0.1");
  const { roomId, seats } = JSON.parse(fs.readFileSync(path.join(directory, "exercise.json")));
  const room = openAuthority(directory, roomId, { replayFor: ["ada"] });
  const { origin } = new URL(links().ada);
  async function send(player, route, expected, body, headers = {}) {
    const key = links()[player]?.split("#")[1] ?? "missing";
    const response = await fetch(origin + route, {
      method: body === undefined ? "GET" : "POST", body: JSON.stringify(body),
      headers: { authorization: "Bearer " + key, "content-type": "application/json", origin, ...headers }
    });
    assert.equal(response.status, expected, route);
    assert.equal(response.headers.get("cache-control"), "no-store");
    return response.json();
  }
  return { origin, room, seats, send };
}

test("T06D keeps grants, the adapter, saves and replay permission off the player API", async t => {
  assert.throws(() => createExercise({ directory: path.join(__dirname, "unwanted") }), /outside/);
  const { send, origin, room, seats } = await exercise(t);
  const [{ actor: ada }, { actor: bea }] = seats;
  await new Promise((resolve, reject) => {
    http.get(origin, { headers: { Host: "other.example" } }, response => {
      response.resume();
      if (response.statusCode !== 403) reject(new Error("Non-loopback Host accepted"));
      resolve();
    }).on("error", reject);
  });
  for (const route of ["/view", "/replay", "/orders"]) {
    await send("unknown", route, 403, route === "/orders" ? {} : undefined);
  }
  for (const route of ["/exercise.json", "/" + ada.roomId + ".sqlite", "/server.cjs", "/pending", "/view?player=bea"]) {
    await send("ada", route, 404);
  }
  await send("ada", "/settle", 404, { status: "confirmed" });
  await send("ada", "/orders", 403, {}, { origin: "https://other.example" });
  await send("ada", "/orders", 422, {}, { "content-type": "text/plain" });
  await send("ada", "/orders", 422, "a".repeat(4097));
  const blue = await send("ada", "/view", 200);
  const red = await send("bea", "/view", 200);
  assert.deepEqual(blue.view, room.view(ada));
  assert.deepEqual(red.view, room.view(bea));
  assert.equal(red.replay, false);
  assert.deepEqual(await send("bea", "/replay", 403), { error: "denied" });
  assert.doesNotMatch(JSON.stringify(blue), /fern|spring|grove|"bea"|ticket|ledger|seatId|token/);
  assert.doesNotMatch(JSON.stringify(red), /iris|orchard|harbour|"ada"|ticket|ledger|seatId|token/);
  const from = blue.view.counters[0].ref;
  const order = { kind: "split", from, elements: ["f"] };
  const request = { requestId: "test", revision: 0, order };
  for (const input of [
    { ...request, actor: ada }, { ...request, status: "confirmed" }, { ...request, replayFor: ["bea"] },
    { ...request, order: { ...order, part: "1/2" } }, { ...request, order: { ...order, kind: "zoom" } },
    { ...request, order: { kind: "merge", from, to: blue.view.counters[1].ref } }
  ]) assert.deepEqual(await send("ada", "/orders", 422, input), { error: "invalid" });
  assert.deepEqual(await send("bea", "/orders", 422, request), { error: "invalid" });
  assert.deepEqual(await send("ada", "/view", 200), blue);
  const pending = await send("ada", "/orders", 200, request);
  assert.deepEqual(pending.receipt, { requestId: "test", revision: 1, status: "pending" });
  assert.deepEqual(pending.view, room.view(ada));
  assert.deepEqual(pending.menu, []);
  assert.deepEqual(await send("ada", "/orders", 200, request), pending);
  await send("ada", "/orders", 409, { ...request, requestId: "stale" });
  await send("ada", "/orders", 409, { ...request, order: { ...order, elements: ["e"] } });
  assert.deepEqual(await send("bea", "/view", 200), red);
  assert.deepEqual(await send("ada", "/replay", 200), room.replay(ada));
  assert.equal(room.adapter.pending().length, 1);
});
