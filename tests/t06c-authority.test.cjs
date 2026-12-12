"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { createAuthority, openAuthority } = require("./fixtures/t06c/authority.cjs");
const { east, west, split, request, exercise, checkpoint } = require("./fixtures/t06c/exercise.cjs");

const reassign = (from, assignmentId) => ({ kind: "reassign", from, assignmentId });
const move = (from, to, ...elements) => ({ kind: "reorganize", from, to, elements });
const merge = (from, to) => ({ kind: "merge", from, to });
const postGame = directory => openAuthority(directory, east, { replayFor: ["ada", "bea"] });

test("T06C checks the room, human, seat and side before lookup, reads or replay", t => {
  const { directory, room, ada, bea, iris, read } = exercise(t);
  const other = createAuthority(directory, west)[0];
  const input = request("private", 0, split(iris, "a"));
  room.submit(ada, input);
  const before = read();
  for (const actor of [
    null, {}, other, { ...ada, roomId: west }, { ...ada, side: bea.side },
    { ...ada, playerId: "auto" }, { ...ada, playerId: "unknown" }, { ...ada, playerId: "bea" },
    { ...ada, seatId: bea.seatId }, { ...ada, seatId: other.seatId }, { ...ada, seatId: undefined }
  ]) {
    for (const attempt of [
      () => room.view(actor), () => postGame(directory).replay(actor),
      () => room.submit(actor, input), () => room.submit(actor, { ...input, revision: 1 })
    ]) assert.throws(attempt, { message: "Access denied" });
  }
  assert.throws(() => room.replay(ada), /Access denied/);
  const allowed = openAuthority(directory, east, { replayFor: ["ada"] });
  assert.throws(() => allowed.replay(bea), /Access denied/);
  assert.deepEqual(allowed.replay(ada), [{ time: 0, counters: room.view(ada).counters }]);
  assert.deepEqual(read(), before);
});

test("T06C rejects malformed, foreign, stale and presentation input without reserving a request", t => {
  const { room, ada, iris, fern, read } = exercise(t);
  const order = split(iris, "a");
  const input = request("split", 0, order);
  const before = read();
  const invalid = candidate => assert.throws(() => room.submit(ada, candidate), { message: "Invalid request" });
  for (const candidate of [
    null, {}, { ...input, requestId: "" }, { ...input, revision: "0" }, { ...input, revision: -1 },
    { ...input, revision: 0.5 }, { ...input, revision: Number.MAX_SAFE_INTEGER + 1 },
    { ...input, playerId: "ada" }, { ...input, seatId: ada.seatId }, { ...input, side: "red" },
    { ...input, childId: "chosen" }, { ...input, zoom: 2 }, { ...input, status: "confirmed" }
  ]) invalid(candidate);
  for (const command of [
    split(fern, "x"), split(iris), split(iris, "a", "a"), split(iris, "x"), reassign(iris, "grove"),
    { ...order, part: "1/2" }, ...["zoom", "group", "divert", "assignmentEffective"].map(kind => ({ ...order, kind }))
  ]) invalid({ ...input, order: command });
  assert.throws(() => room.submit(ada, { ...input, revision: 1 }), /Stale revision/);
  assert.deepEqual(read(), before);

  room.submit(ada, input);
  const { childId } = room.adapter.settle(room.adapter.pending()[0], "confirmed");
  const to = { ...iris, instanceId: childId };
  const divided = read();
  for (const fields of [
    { roomId: west }, { scenarioId: "other" }, { typeId: "glider" }, { instanceId: "missing" },
    { instanceId: "1/2" }, { instanceId: "irisd1" }, { instanceId: "fern" }, { zoom: 1 }
  ]) {
    invalid(request("move", 1, move({ ...iris, ...fields }, to, "b")));
    invalid(request("move", 1, move(iris, { ...to, ...fields }, "b")));
    invalid(request("merge", 1, merge(iris, { ...to, ...fields })));
  }
  assert.throws(() => room.submit(ada, request("move", 0, move(iris, to, "b"))), /Stale revision/);
  assert.deepEqual(read(), divided);
});

test("T06C each split, transfer, reunion and reassignment needs its own confirmed effect exactly once", t => {
  const { directory, room, ada, bea, iris, read } = exercise(t);
  const red = room.view(bea);
  const frames = [{ time: 0, counters: room.view(ada).counters }];
  const events = [];
  const completed = [];
  const parts = () => room.view(ada).counters.filter(c => c.entryId === "iris");

  function apply(order) {
    const revision = completed.length;
    const requestId = "change-" + revision;
    const input = request(requestId, revision, order);
    const before = read();
    const pending = { requestId, revision: revision + 1, status: "pending" };
    assert.deepEqual(room.submit(ada, input), pending);
    const resumed = openAuthority(directory, east);
    assert.deepEqual(resumed.view(ada), {
      revision: revision + 1, pending: requestId, counters: frames.at(-1).counters
    });
    assert.deepEqual(postGame(directory).replay(ada), frames);
    assert.deepEqual(resumed.submit(ada, { order, revision, requestId }), pending);
    assert.throws(() => resumed.submit(ada, request("blocked", revision + 1, order)), /Pending request/);
    assert.deepEqual(read().paper, before.paper);
    const [ticket] = resumed.adapter.pending();
    assert.deepEqual(ticket.request, input);
    const result = resumed.adapter.settle(ticket, "confirmed");
    const event = { kind: "order", playerId: "ada", order };
    if (order.kind === "split") {
      assert.ok(result.childId);
      event.childId = result.childId;
    }
    events.push(event);
    if (order.kind === "reassign") {
      events.push({ kind: "assignmentEffective", from: order.from, assignmentId: order.assignmentId });
    }
    const after = read();
    assert.deepEqual(after.events, events);
    assert.equal(after.history.length, events.length + 1);
    assert.deepEqual(result, { ...pending, status: "confirmed", ...(event.childId && { childId: event.childId }) });
    assert.deepEqual(room.adapter.settle(ticket, "confirmed"), result);
    assert.deepEqual(room.submit(ada, input), result);
    assert.deepEqual(read(), after);
    assert.deepEqual(room.view(bea), red);
    assert.deepEqual(postGame(directory).replay(bea), [{ time: 0, counters: red.counters }]);
    frames.push({ time: 0, counters: room.view(ada).counters });
    assert.deepEqual(postGame(directory).replay(ada), frames);
    assert.deepEqual(parts().flatMap(c => c.elements).sort(), ["a", "b", "c", "d", "e", "f"]);
    assert.ok(parts().every(c => c.originId === "orchard" && c.affiliation === "lake"));
    completed.push({ ticket, result });
    if (result.childId) return { ...iris, instanceId: result.childId };
  }

  const b = apply(split(iris, "c", "d", "e", "f"));
  const c = apply(split(b, "f"));
  apply(move(b, c, "e"));
  assert.deepEqual(parts().map(p => p.elements), [["a", "b"], ["c", "d"], ["f", "e"]]);
  assert.deepEqual(parts()[2].part, { index: 3, total: 3 });
  apply(merge(b, c));
  assert.deepEqual(parts()[1].ref, c);
  assert.deepEqual(parts()[1].part, { index: 2, total: 2 });
  assert.throws(() => room.submit(ada, request("retired", 4, split(b, "d"))), /Invalid request/);
  apply(reassign(c, "harbour"));
  assert.deepEqual(parts().map(p => p.assignmentId), ["orchard", "harbour"]);
  apply(reassign(iris, "harbour"));
  apply(merge(iris, c));
  assert.equal(parts()[0].part, undefined);
  assert.equal(parts()[0].parentId, b.instanceId);
  const d = apply(split(c, "a", "e"));
  assert.equal(new Set([iris, b, c, d].map(ref => ref.instanceId)).size, 4);
  assert.deepEqual(parts().map(p => p.assignmentId), ["harbour", "harbour"]);
  const final = read();
  for (const { ticket, result } of completed) {
    assert.deepEqual(room.submit(ada, ticket.request), result);
    assert.deepEqual(room.adapter.settle(ticket, "confirmed"), result);
  }
  assert.deepEqual(read(), final);
});

test("T06C rejection is final, consumes the reservation and cannot resolve a later identical order", t => {
  const { directory, room, ada, iris, read } = exercise(t);
  const initial = read();
  const order = reassign(iris, "harbour");
  const input = request("first", 0, order);
  room.submit(ada, input);
  const [ticket] = room.adapter.pending();
  const pending = read();
  for (const fields of [
    { token: "other" }, { roomId: west }, { playerId: "bea" }, { side: "red" },
    { request: { ...input, revision: 1 } }, { request: { ...input, requestId: "next" } },
    { request: { ...input, order: split(iris, "a") } }, { childId: "chosen" }
  ]) assert.throws(() => room.adapter.settle({ ...ticket, ...fields }, "confirmed"), /Unmatched effect/);
  assert.throws(() => room.adapter.settle(ticket, "unknown"), /Unmatched effect/);
  assert.throws(() => room.submit(ada, { ...input, revision: 1 }), /Request ID conflict/);
  assert.throws(() => room.submit(ada, { ...input, order: split(iris, "a") }), /Request ID conflict/);
  assert.deepEqual(read(), pending);

  const rejected = { requestId: "first", revision: 1, status: "rejected" };
  assert.deepEqual(room.adapter.settle(ticket, "rejected"), rejected);
  const resumed = openAuthority(directory, east);
  assert.deepEqual(resumed.submit(ada, input), rejected);
  assert.deepEqual(resumed.adapter.settle(ticket, "rejected"), rejected);
  assert.throws(() => resumed.submit(ada, { ...input, order: split(iris, "b") }), /Request ID conflict/);
  assert.throws(() => resumed.submit(ada, request("next", 0, order)), /Stale revision/);
  assert.equal(resumed.view(ada).pending, null);
  assert.deepEqual(read().paper, initial.paper);
  resumed.submit(ada, request("next", 1, order));
  const [next] = resumed.adapter.pending();
  assert.notEqual(next.token, ticket.token);
  assert.throws(() => resumed.adapter.settle(ticket, "confirmed"), /Unmatched effect/);
  assert.deepEqual(resumed.adapter.settle(ticket, "rejected"), rejected);
  assert.deepEqual(resumed.adapter.pending(), [next]);
  resumed.adapter.settle(next, "confirmed");
  assert.equal(room.view(ada).counters[0].assignmentId, "harbour");
  assert.equal(read().events.length, 2);
  assert.equal(postGame(directory).replay(ada).length, 2);
});

test("T06C rooms do not share seats, tickets, request IDs, child references or replay data", t => {
  const { directory, room, ada, bea, iris, fern, read } = exercise(t);
  const [other] = createAuthority(directory, west);
  const neighbour = openAuthority(directory, west);
  const root = neighbour.view(other).counters[0].ref;
  const red = room.view(bea);
  const input = request("same", 0, split(iris, "a"));
  const local = request("same", 0, split(root, "b"));
  room.submit(ada, input);
  const [ticket] = room.adapter.pending();
  assert.throws(() => neighbour.submit(other, input), /Invalid request/);
  neighbour.submit(other, local);
  const [otherTicket] = neighbour.adapter.pending();
  const pending = checkpoint(directory, west);
  assert.throws(() => room.adapter.settle(otherTicket, "rejected"), /Unmatched effect/);
  assert.throws(() => neighbour.adapter.settle(ticket, "confirmed"), /Unmatched effect/);
  const mixed = { ...otherTicket, token: ticket.token };
  assert.throws(() => neighbour.adapter.settle(mixed, "confirmed"), /Unmatched effect/);
  const { childId } = room.adapter.settle(ticket, "confirmed");
  const child = { ...iris, instanceId: childId };
  assert.deepEqual(room.view(bea), red);
  assert.throws(() => room.submit(bea, input), { message: "Invalid request" });
  assert.throws(() => room.submit(bea, request("same", 0, split(child, "a"))), { message: "Invalid request" });
  assert.deepEqual(checkpoint(directory, west), pending);

  const blue = room.view(ada);
  const frames = postGame(directory).replay(ada);
  room.submit(bea, request("same", 0, split(fern, "x")));
  assert.deepEqual(room.view(ada), blue);
  room.adapter.settle(room.adapter.pending()[0], "confirmed");
  assert.deepEqual(room.view(ada), blue);
  assert.deepEqual(postGame(directory).replay(ada), frames);
  const replay = postGame(directory).replay(bea);
  assert.deepEqual(replay, [{ time: 0, counters: red.counters }, { time: 0, counters: room.view(bea).counters }]);
  replay[0].counters[0].elements.pop();
  assert.deepEqual(postGame(directory).replay(bea)[0].counters, red.counters);
  const independent = read();
  const result = neighbour.adapter.settle(otherTicket, "confirmed");
  assert.notEqual(result.childId, childId);
  assert.throws(() => neighbour.submit(other, request("cross", 1, merge({ ...child, roomId: west }, root))),
    /Invalid request/);
  assert.deepEqual(read(), independent);
});

test("T06C a failed checkpoint can be retried and an inconsistent ledger fails closed", t => {
  const { directory, room, ada, iris, read } = exercise(t);
  const input = request("one", 0, split(iris, "b"));
  room.submit(ada, input);
  const [ticket] = room.adapter.pending();
  const pending = read();
  const db = new DatabaseSync(path.join(directory, east + ".sqlite"));
  try {
    db.exec("CREATE TRIGGER fail AFTER UPDATE ON checkpoint BEGIN SELECT RAISE(ABORT, 'write failed'); END");
    assert.throws(() => room.adapter.settle(ticket, "confirmed"), /write failed/);
    db.exec("DROP TRIGGER fail");
    assert.deepEqual(read(), pending);
    assert.deepEqual(room.adapter.pending(), [ticket]);
    const receipt = room.adapter.settle(ticket, "confirmed");
    const committed = read();
    assert.equal(committed.events.length, 1);
    const update = db.prepare("UPDATE checkpoint SET ledger = ?");
    for (const change of [
      ledger => ledger.version++,
      ledger => ledger.log.pop(),
      ledger => ledger.log.push(ledger.log[1]),
      ledger => ledger.log[0].ticket.request.revision++,
      ledger => ledger.log[0].ticket.request.order.elements = ["a"],
      ledger => ledger.log[1].childId = "substitute",
      ledger => ledger.log[1].token = "unknown"
    ]) {
      const damaged = structuredClone(committed.ledger);
      change(damaged);
      update.run(JSON.stringify(damaged));
      assert.throws(() => room.view(ada), { message: "Room unavailable" });
      assert.throws(() => room.submit(ada, input), { message: "Room unavailable" });
      assert.throws(() => room.adapter.settle(ticket, "confirmed"), /Invalid private ledger/);
      assert.deepEqual(read(), { ...committed, ledger: damaged });
    }
    update.run(JSON.stringify(committed.ledger));
    assert.deepEqual(room.submit(ada, input), receipt);
    assert.deepEqual(read(), committed);
  } finally {
    db.close();
  }
});
