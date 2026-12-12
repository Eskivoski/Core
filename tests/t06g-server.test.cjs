"use strict";

const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { temporary, library, midway } = require("./scenario-fixture.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createLab, host } = require("./fixtures/t06g/server.cjs");

const scenario = loadScenario(process.env.M04_LIBRARY_DIR || library, midway);
const options = scenario.map.chart ? {} : { skip: "Use Library M04" };

async function start(t, directory, delay = 60000) {
  const { server, links } = createLab(directory, callback => setTimeout(callback, delay));
  server.listen(0, host);
  await once(server, "listening");
  const stop = async () => {
    if (!server.listening) return;
    server.close();
    await once(server, "close");
  };
  t.after(stop);
  const { ada, bea } = links();
  const { origin } = new URL(ada);
  async function send(link, order, status = 200, headers = {}, url = order ? "/orders" : "/view") {
    const response = await fetch(origin + url, {
      method: order ? "POST" : "GET",
      headers: { Origin: origin, Authorization: "Bearer " + new URL(link).hash.slice(1),
        "Content-Type": "application/json", ...headers },
      body: JSON.stringify(order)
    });
    const data = await response.json();
    assert.equal(response.status, status);
    if (status !== 200) assert.deepEqual(data, { error: "Request refused" });
    return data;
  }
  return { ada, bea, send, stop };
}

test("T06G binds seats to private links and checks the full request before writing", options, async t => {
  const directory = temporary(t);
  const { ada, bea, send } = await start(t, directory);
  const us = await send(ada), jp = await send(bea);
  const [a, b] = us.units;
  const checkpoint = () => fs.readFileSync(path.join(directory, "checkpoint"));
  const before = checkpoint();
  const order = { kind: "split", from: a.ref, elements: [a.elements[2]] };
  const split = { requestId: "one", revision: 0, order };
  await send(ada, undefined, 403, { Authorization: "" });
  await send(ada, split, 403, { Origin: "http://127.0.0.1" });
  await send(ada, split, 415, { "Content-Type": "text/plain" });
  await send(ada, split, 404, {}, "/confirm");
  await send(ada, { ...split, player: "bea" }, 422);
  await send(ada, { ...split, revision: 1 }, 409);
  await send(bea, split, 422);
  for (const bad of [
    { ...order, elements: [] }, { ...order, elements: a.elements }, { ...order, elements: [b.elements[0]] },
    { ...order, elements: [a.elements[0], a.elements[0]] }, { ...order, childId: "mine" },
    { ...order, from: { ...a.ref, roomId: "a".repeat(24) } },
    { ...order, from: { ...a.ref, scenarioId: "other" } },
    { ...order, from: { ...a.ref, typeId: "other" } },
    { ...order, from: { ...a.ref, instanceId: "1/2" } },
    { kind: "reassign", from: a.ref, assignmentId: "akagi" },
    { kind: "merge", from: a.ref, to: b.ref },
    { kind: "merge", from: a.ref, to: jp.units[0].ref }
  ]) await send(ada, { ...split, order: bad }, 422);
  assert.deepEqual(await send(ada), us);
  assert.deepEqual(await send(bea), jp);
  assert.deepEqual(checkpoint(), before);

  const replies = await Promise.all([send(ada, split), send(ada, split)]);
  assert.deepEqual(replies.map(r => r.admitted).sort(), [false, true]);
  assert.deepEqual(replies[0].view, replies[1].view);
  assert.equal(replies[0].view.frames.length, 2);
  assert.equal(replies[0].view.revision, 1);
  const committed = checkpoint();
  await send(ada, { ...split, requestId: "two" }, 409);
  await send(ada, { ...split, order: { ...order, elements: [a.elements[0]] } }, 409);
  assert.deepEqual(checkpoint(), committed);
  assert.deepEqual(await send(bea), jp);
});

test("T06G reopens a pending assignment and rejects a stale grant without replaying effects", options, async t => {
  const directory = temporary(t);
  const first = await start(t, directory);
  const opening = await first.send(first.ada);
  const from = opening.units[0].ref;
  const order = { kind: "reassign", from, assignmentId: "midway" };
  const request = { requestId: "change", revision: 0, order };
  const { view } = await first.send(first.ada, request);
  assert.deepEqual(view.pending, request);
  assert.deepEqual(view.frames, opening.frames);
  assert.deepEqual(view.units, opening.units);
  await first.send(first.ada, { ...request, requestId: "second", revision: 1 }, 409);
  await first.stop();

  const { send, ada } = await start(t, directory, 400);
  await send(first.ada, undefined, 403);
  assert.deepEqual(await send(ada), view);
  const until = Date.now() + 5000;
  let current;
  do {
    await new Promise(resolve => setTimeout(resolve, 50));
    current = await send(ada);
  } while (current.pending && Date.now() < until);
  assert.equal(current.pending, null);
  assert.equal(current.frames.length, 2);
  assert.equal(current.units[0].counter.assignmentId, "midway");
  assert.deepEqual(current.units[0].ref, from);
  assert.deepEqual(await send(ada, request), { admitted: false, view: current });
});
