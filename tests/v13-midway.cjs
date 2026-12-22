"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const v8 = require("node:v8");
const { withoutReadTime } = require("./fixtures/midway-view.cjs");
const { roomMetadata } = require("../server/room-format.cjs");
const { open, pair, hash, standard11, standard12, wave11, wave12, g01 } = require("./v13-rooms.cjs");

const parent = "yorktown-wildcat-1";
const otherEntry = "yorktown-wildcat-2";
const organize = (action, from, fields) => ({ kind: "organization", action, from, ...fields });
const transfer = from => organize("reassign", from, { assignmentId: "hornet" });
const atSeven = s => s.time === 7;
const finished = s => s.phase === "end";
const digest = value => hash(JSON.stringify(value));

async function recall(room) {
  const wave = (await room.view("jp")).game.flights[pair[0]].package;
  assert.ok(wave);
  await room.act("jp", { kind: "returnWave", wave });
}

// Compare both complete HTTP replays, including projected counters across
// releases. Check the two optional wire fields separately against the binary.
async function replay(room, target, recorded) {
  const before = room.bytes();
  const raw = room.read();
  const result = await room.request("us", "repeticion");
  assert.equal(digest(await room.request("jp", "repeticion")), digest(result));
  assert.equal(result.frames.length, raw.history.length);
  assert.deepEqual(roomMetadata(result), room.metadata);
  assert.equal(result.roomId, room.id);
  assert.equal(result.frames.at(-1).time, 420);
  assert.equal(digest(result.audit), digest(raw.state.audit));
  assert.equal(digest(result.reports), digest(raw.state.reports));
  assert.deepEqual(raw.history.filter(f => f.time === 7).map(f => f.activeWaves instanceof Map), recorded);
  for (const [i, frame] of result.frames.entries()) {
    const evidence = raw.history[i].activeWaves;
    if (evidence) {
      assert.equal(frame.time, 7);
      assert.deepEqual([...evidence.keys()].sort(), pair);
      assert.equal(evidence.get(pair[0]), evidence.get(pair[1]));
    }
    // Wave 11 spreads the unknown Map into the JSON payload as an empty object.
    assert.deepEqual(frame.activeWaves, evidence && target.core.previous ? {} : undefined);
    assert.deepEqual(frame.operationalGroups, evidence && target.grouping ? [{ side: "jp", memberIds: pair }] : undefined);
    delete frame.activeWaves;
    delete frame.operationalGroups;
    delete raw.history[i].activeWaves;
  }
  const withoutCounters = JSON.stringify(result.frames, (key, value) => key === "counter" ? undefined : value);
  assert.equal(hash(withoutCounters), digest(raw.history));
  assert.ok(room.bytes().equals(before));
  return result;
}

for (const [label, writer, reader, enabled] of [
  ["11 to 12", standard11, standard12, g01],
  ["12 to 11", standard12, standard11, wave11]
]) {
  test("V13 " + label + " and back keeps a standard PvP room and replay at 1/1", async t => {
    const room = await open(t, writer);
    await room.advance(atSeven);
    await room.restart(reader);
    await recall(room);
    const vote = { kind: "pause", paused: true };
    await room.act("us", vote);
    assert.equal((await room.restart(writer)).jp.pauseVote, "us");
    await room.act("us", vote);
    await room.advance(finished);
    const expected = await replay(room, writer, [false]);
    assert.equal(expected.frames.length, 421);
    for (const target of [reader, enabled]) {
      await room.restart(target);
      assert.equal(digest(await replay(room, target, [false])), digest(expected));
    }
    t.diagnostic("1/1, 421 frames, both accounts, no organization or group evidence");
  });
}

// Compare deployment entry, persistent instance, strength, part, origin,
// effective base and pending destination in the live and historical rosters.
function roster(flights) {
  const sibling = flights.find(f => f.id === otherEntry);
  assert.equal(sibling.counter.entryId, otherEntry);
  assert.equal(sibling.counter.part, undefined);
  return flights.filter(f => f.counter.entryId === parent).map(f => {
    const c = f.counter;
    assert.equal(c.instanceId, f.id);
    assert.equal(c.originId, "yorktown");
    assert.equal(c.assignmentId, f.home);
    assert.equal(c.parentId, f.id === parent ? undefined : parent);
    return [f.id, f.count, f.initial, c.part, c.assignmentId, f.transferDestination ?? null];
  });
}
const live = state => roster(Object.values(state.game.flights));

async function continuity(t, writer, middle, recorded) {
  const room = await open(t, writer);
  const initial = await room.advance(atSeven);
  const sameMinute = [live(initial.us)];
  const split = await room.act("us", organize("split", parent, { count: 6 }));
  const child = Object.values(split.result.game.flights).find(f => f.counter.parentId === parent).id;
  sameMinute.push(live(split.result));
  assert.deepEqual((await room.view("jp")).game, initial.jp.game);
  const divided = await room.restart(middle);
  assert.deepEqual(live(divided.us), sameMinute[1]);
  const prior = room.bytes();
  assert.deepEqual(withoutReadTime(await room.request("us", "orden", split.order)), withoutReadTime(await room.view("us")));
  assert.ok(room.bytes().equals(prior), "Retry repeated the split on the other writer");
  const moved = await room.act("us", organize("reorganize", parent, { to: child, count: 1 }));
  sameMinute.push(live(moved.result));
  await room.restart(writer);
  const pending = await room.act("us", transfer(child));
  sameMinute.push(live(pending.result));
  const unit = (id, count, home = "yorktown", destination = null, part) =>
    [id, count, count, part ? { index: part, total: 2 } : undefined, home, destination];
  const first = unit(parent, 6, "yorktown", null, 1);
  const second = unit(child, 7, "hornet", null, 2);
  assert.deepEqual(sameMinute, [
    [unit(parent, 13)],
    [unit(parent, 7, "yorktown", null, 1), unit(child, 6, "yorktown", null, 2)],
    [first, unit(child, 7, "yorktown", null, 2)],
    [first, unit(child, 7, "yorktown", "hornet", 2)]
  ]);
  const next = writer.core.previous ? wave12 : wave11;
  const restored = await room.restart(next, [standard11, standard12]);
  assert.deepEqual(live(restored.us), sameMinute[3]);
  assert.ok(!JSON.stringify(restored.jp).includes(child));
  await recall(room);
  const landed = await room.advance(s => s.flights[child].home === "hornet");
  assert.equal(landed.us.game.flights[child].state, "service");
  assert.deepEqual(live(landed.us), [first, second]);
  const partial = await room.restart(writer);
  assert.deepEqual(live(partial.us), [first, second]);
  assert.ok(!JSON.stringify(partial.jp).includes(child));
  await room.act("us", transfer(parent));
  const ready = await room.advance(s => [parent, child].every(id =>
    s.flights[id].home === "hornet" && s.flights[id].state === "ready"));
  await room.restart(next);
  const joined = await room.act("us", organize("merge", parent, { to: child }));
  const [retired, survivor] = next.core.previous ? [parent, child] : [child, parent];
  const single = [unit(survivor, 13, "hornet")];
  assert.deepEqual(live(joined.result), single);
  assert.deepEqual(live((await room.restart(writer)).us), single);
  await room.advance(finished);

  const full = await replay(room, writer, recorded);
  const { frames, audit } = full;
  const events = audit.filter(e => e.kind === "organization");
  assert.deepEqual(events.map(e => e.action), ["split", "reorganize", "reassign", "reassign", "merge"]);
  assert.equal(events[0].childId, child);
  assert.equal(events[3].from, parent);
  assert.deepEqual([events[4].from, events[4].to], [retired, survivor]);
  const minute = frames.findIndex(f => f.time === 7);
  assert.deepEqual(events.slice(0, 3).map(e => [e.time, e.frame]), [1, 2, 3].map(n => [7, minute + n]));
  assert.deepEqual(frames.filter(f => f.time === 7).map(f => roster(f.flights)), sameMinute);
  const arrival = frames.findIndex(f => f.flights.some(g => g.id === child && g.home === "hornet"));
  const merge = events.at(-1).frame;
  assert.equal(frames[arrival].time, landed.us.game.time);
  const beforeLanding = frames[arrival - 1].flights.find(f => f.id === child);
  assert.equal(beforeLanding.counter.assignmentId, "yorktown");
  assert.deepEqual(roster(frames[arrival].flights), [first, second]);
  assert.deepEqual(roster(frames[merge - 1].flights), live(ready.us));
  assert.deepEqual(roster(frames[merge].flights), single);
  assert.deepEqual(roster(frames.at(-1).flights), single);
  for (const target of [wave11, wave12, g01]) {
    await room.restart(target, target === wave11 ? [standard11, standard12, { ...standard12, grouping: true }] : []);
    assert.equal(digest(await replay(room, target, recorded)), digest(full));
  }
  t.diagnostic("2/2, frames " + frames.length + ", minute 7 evidence " + recorded.map(Number).join("") +
    ", transfer effective " + frames[arrival].time + ", reunion " + frames[merge].time);
  return { room, frames, indices: [minute, minute + 1, minute + 2, minute + 3, arrival - 1, arrival, merge - 1, merge] };
}

test("V13 11 → 12 → 11 keeps 2/2 without G01 across effective transfer and reunion", async t => {
  await continuity(t, wave11, wave12, [false, false, false, false]);
});

test("V13 enabling then disabling G01 at minute 7 neither backfills nor erases samples", async t => {
  await continuity(t, wave12, g01, [false, false, true, false]);
});

test("V13 12 → 11 → 12 retains all decisions but leaves a gap in group evidence", async t => {
  const journey = await continuity(t, g01, wave11, [true, true, false, true]);
  await require("./v13-perspectives.cjs").inspect(journey);
});

test("V13 wave 11 accepts incomplete G01 evidence that blocks both wave 12 readers", async t => {
  const room = await open(t, g01);
  await room.advance(atSeven);
  await room.p.stop();
  const original = room.bytes();
  const bad = v8.deserialize(original);
  assert.ok(bad.history.at(-1).activeWaves.delete(pair[0]));
  const damaged = v8.serialize(bad);
  await room.boot(wave12, damaged, /Invalid Midway replay/);
  await room.boot(g01, damaged, /Invalid Midway replay/);
  await room.boot(wave11, damaged);
  await room.p.stop();
  assert.deepEqual((await room.boot(g01, original)).jp.game.operationalGroups, [{ side: "jp", memberIds: pair }]);
});

test("V13 both releases protect a standard room with an unavailable definition or history version", async t => {
  const room = await open(t, standard12);
  await room.advance(atSeven);
  await room.p.stop();
  const original = room.bytes();
  const unknown = v8.deserialize(original);
  unknown.definition.sha256 = "0".repeat(64);
  const future = v8.deserialize(original);
  future.historyVersion++;
  for (const reader of [standard11, standard12]) {
    await room.boot(reader, v8.serialize(unknown), /Incompatible definition/);
    await room.boot(reader, v8.serialize(future), /Incompatible historyVersion/);
  }
  await room.boot(standard11, original);
  await recall(room);
});
