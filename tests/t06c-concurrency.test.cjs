"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { once } = require("node:events");
const path = require("node:path");
const { test } = require("node:test");
const { east, exercise, request, split } = require("./fixtures/t06c/exercise.cjs");

async function race(directory, ...jobs) {
  const children = jobs.map(() => fork(path.join(__dirname, "fixtures/t06c/process.cjs"), [], {
    timeout: 10000
  }));
  try {
    const results = children.map(async child => {
      const messages = [];
      child.on("message", data => messages.push(data));
      const [code] = await once(child, "exit");
      assert.equal(code, 0);
      assert.equal(messages.length, 2);
      return messages[1];
    });
    await Promise.all(children.map(async child => {
      const [ready] = await once(child, "message", { signal: AbortSignal.timeout(5000) });
      assert.equal(ready, "ready");
    }));
    children.forEach((child, i) => child.send({ directory, roomId: east, ...jobs[i] }));
    return await Promise.all(results);
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
  }
}

const submit = (actor, request) => ({ action: "submit", actor, request });
const confirm = ticket => ({ action: "settle", ticket, status: "confirmed" });

test("T06C two processes race for one revision, then redeliver the winner and its effect after restart", async t => {
  const { directory, room, ada, iris, read } = exercise(t);
  const before = read();
  const orders = ["a", "b"].map(id => submit(ada, request(id, 0, split(iris, id))));
  const results = await race(directory, ...orders);
  const winner = results.findIndex(r => r.value);
  assert.notEqual(winner, -1);
  const job = orders[winner];
  const pending = { requestId: job.request.requestId, revision: 1, status: "pending" };
  assert.deepEqual(results[winner], { value: pending });
  assert.deepEqual(results[1 - winner], { error: "Stale revision" });
  assert.deepEqual(read().paper, before.paper);
  const tickets = room.adapter.pending();
  assert.equal(tickets.length, 1);
  assert.deepEqual(tickets[0].request, job.request);
  assert.deepEqual(await race(directory, job, job), [{ value: pending }, { value: pending }]);
  assert.equal(read().ledger.log.length, 1);

  const effect = confirm(tickets[0]);
  const [first, duplicate] = await race(directory, effect, effect);
  assert.ok(first.value?.childId);
  assert.deepEqual(first, duplicate);
  assert.deepEqual(first.value, { ...pending, status: "confirmed", childId: first.value.childId });
  const committed = read();
  assert.equal(committed.ledger.log.length, 2);
  assert.deepEqual(committed.events, [{
    kind: "order", playerId: "ada", order: job.request.order, childId: first.value.childId
  }]);
  const current = room.view(ada);
  assert.equal(current.revision, 1);
  assert.equal(current.pending, null);
  assert.deepEqual(current.counters.find(c => c.ref.instanceId === first.value.childId).elements,
    job.request.order.elements);
  assert.deepEqual(await race(directory, job, effect, { action: "view", actor: ada }),
    [first, first, { value: current }]);
  const loser = orders[1 - winner];
  const conflict = submit(ada, { ...loser.request, requestId: job.request.requestId });
  assert.deepEqual(await race(directory, loser, conflict),
    [{ error: "Stale revision" }, { error: "Request ID conflict" }]);
  assert.deepEqual(read(), committed);
});

test("T06C independent seats reuse the same request ID and revision without losing either confirmation", async t => {
  const { directory, room, ada, bea, iris, fern, read } = exercise(t);
  const jobs = [
    submit(ada, request("same", 0, split(iris, "c"))),
    submit(bea, request("same", 0, { kind: "reassign", from: fern, assignmentId: "spring" }))
  ];
  const pending = { value: { requestId: "same", revision: 1, status: "pending" } };
  assert.deepEqual(await race(directory, ...jobs), [pending, pending]);
  const tickets = room.adapter.pending();
  assert.equal(tickets.length, 2);
  const effects = tickets.map(confirm).reverse();
  const results = await race(directory, ...effects);
  assert.ok(results.every(r => r.value?.status === "confirmed"));
  const after = read();
  assert.deepEqual(after.events.map(e => e.kind).sort(), ["assignmentEffective", "order", "order"]);
  assert.equal(after.history.length, 4);
  assert.equal(room.view(ada).counters.filter(c => c.entryId === "iris").length, 2);
  const [unit] = room.view(bea).counters;
  assert.equal(unit.assignmentId, "spring");
  assert.equal(unit.originId, "grove");
  assert.deepEqual(room.adapter.pending(), []);
  assert.deepEqual(await race(directory, ...effects), results);
  assert.deepEqual(read(), after);
});

test("T06C simultaneous first deliveries collapse into one pending ticket and one terminal decision", async t => {
  const { directory, room, ada, iris, read } = exercise(t);
  const job = submit(ada, request("one", 0, split(iris, "d")));
  const [first, second] = await race(directory, job, job);
  assert.equal(first.value.status, "pending");
  assert.deepEqual(first, second);
  const [ticket] = room.adapter.pending();
  assert.equal(read().ledger.log.length, 1);
  const yes = confirm(ticket);
  const decisions = await race(directory, yes, { ...yes, status: "rejected" });
  const accepted = decisions.find(r => r.value).value;
  assert.deepEqual(decisions.find(r => r.error), { error: "Unmatched effect" });
  assert.deepEqual(await race(directory, job), [{ value: accepted }]);
  assert.equal(read().ledger.log.length, 2);
  assert.equal(read().events.length, accepted.status === "confirmed" ? 1 : 0);
});
