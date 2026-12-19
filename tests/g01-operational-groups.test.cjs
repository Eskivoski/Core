"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const v8 = require("node:v8");
const { runInNewContext } = require("node:vm");
const { openRoom, attack, pair, engine } = require("./fixtures/g01/midway.cjs");
const grouping = require("../server/adapters/midway-1942/operational-groups.cjs");

const jpGroup = { side: "jp", memberIds: pair };
const usGroup = { side: "us", memberIds: ["enterprise-sbd-1", "enterprise-sbd-2"] };
const groupView = game => grouping.live(engine, Object.values(game.flights));
const split = from => ({ kind: "organization", action: "split", from, count: 2 });
const position = (game, id) => game.flights[id].elements[0].pos;

function wave(ids) {
  const game = engine.create({ human: "jp", computerSide: null });
  game.randomState = 1642;
  assert.ok(engine.start(game));
  assert.deepEqual(engine.order(game, "jp", ids, attack(ids).order), ids);
  assert.deepEqual(groupView(game), []);
  while (game.time < 7) engine.tick(game);
  return game;
}

test("G01 partitions a real wave by exact game position and projected instance IDs without changing play", () => {
  const other = ["kaga-val-1", "kaga-val-2"];
  const game = wave([...pair, ...other]);
  const members = engine.waveGroups(game, "jp", 1);
  assert.equal(members.length, 4);
  assert.notDeepEqual(position(game, pair[0]), position(game, other[0]));
  const before = v8.serialize({ ...game, rng: undefined });
  const expected = [jpGroup, { side: "jp", memberIds: other }];
  assert.deepEqual(groupView(game), expected);
  assert.deepEqual(grouping.live(engine, members.toReversed()), expected);
  assert.deepEqual(grouping.live(engine, members.slice(1)), expected.slice(1));
  assert.deepEqual(grouping.live(engine, [members[0], members[0]]), []);
  assert.deepEqual(v8.serialize({ ...game, rng: undefined }), before);

  // Two new engine waves each span both positions. At each position the
  // same-type neighbours still coincide but no longer belong together.
  for (const ids of [[pair[0], other[0]], [pair[1], other[1]]]) {
    assert.deepEqual(engine.order(game, "jp", ids, attack(ids).order), ids);
  }
  assert.deepEqual(position(game, pair[0]), position(game, pair[1]));
  assert.ok(members.every(engine.isWaveMember));
  assert.deepEqual(groupView(game), []);
});

test("G01 updates a three-member wave in place and keeps an escort outside the group", () => {
  const third = "akagi-kate-1";
  const escort = "akagi-zero-1";
  const game = wave([...pair, third, escort]);
  assert.equal(game.flights[escort].order.escortPackage, game.flights[third].package);
  assert.deepEqual(groupView(game), [{ side: "jp", memberIds: [third, ...pair] }]);
  engine.order(game, "jp", [pair[0]], attack(pair).order);
  assert.deepEqual(position(game, pair[0]), position(game, third));
  assert.deepEqual(groupView(game), [{ side: "jp", memberIds: [third, pair[1]] }]);
});

test("G01 drops detached, ambiguous and inactive members, including a retained return number", () => {
  const game = wave(pair);
  const [a, b] = pair.map(id => game.flights[id]);
  assert.deepEqual(groupView(game), [jpGroup]);
  for (const change of [
    g => { g.elements[0].pos.x += 1e-12; },
    g => { g.elements[0].pos.y = NaN; },
    g => { g.elements[0].pos = null; },
    g => { g.elements[0].group = a.id; },
    g => { g.elements[0].returning = true; },
    g => { g.elements[0].engagement = {}; },
    g => { g.state = "lost"; },
    g => { g.spent = true; },
    g => { g.count = 0; },
    g => { g.side = "us"; },
    g => {
      const element = g.elements[0];
      g.elements.push(structuredClone(element));
      element.pos.x--;
      g.elements[1].pos.x++;
      assert.deepEqual(engine.getPosition(g), engine.getPosition(a));
    }
  ]) {
    const changed = structuredClone(b);
    change(changed);
    assert.deepEqual(grouping.live(engine, [a, changed]), []);
  }
  assert.deepEqual(engine.returnWave(game, "jp", 1), pair);
  assert.equal(a.package, b.package);
  assert.equal(b.package, 1);
  assert.ok(!engine.isWaveMember(a));
  assert.deepEqual(groupView(game), []);
});

test("G01 viewport zoom and origin shifts leave the native grouping decision intact", () => {
  const source = fs.readFileSync(require.resolve("../interface/web/interface.js"), "utf8");
  const ui = runInNewContext(source + "\nEskivoskiInterface");
  const viewport = ui.createMapViewport({ width: 320, height: 240 }, engine.MAP);
  const game = wave(pair);
  const first = position(game, pair[0]);
  const neighbour = structuredClone(game.flights[pair[1]]);
  neighbour.elements[0].pos.x += 1e-8;
  const native = { ...first };
  function check() {
    const projection = viewport.projection();
    const pixel = pos => Math.round(projection.to(pos).x);
    assert.equal(pixel(first), pixel(neighbour.elements[0].pos));
    assert.deepEqual(grouping.live(engine, [game.flights[pair[0]], neighbour]), []);
    assert.deepEqual(groupView(game), [jpGroup]);
    assert.deepEqual(first, native);
    return projection;
  }
  const overview = check();
  viewport.zoomWithButton(3, viewport.reset, () => {});
  const zoomed = check();
  assert.ok(zoomed.scale > overview.scale);
  viewport.moveCamera(80, 30);
  const shifted = check();
  assert.equal(shifted.scale, zoomed.scale);
  assert.notEqual(shifted.x, zoomed.x);
  assert.notEqual(shifted.y, zoomed.y);
});

test("G01 HTTP keeps both seats private and replays separate decisions at one time after restart", async t => {
  const { server, jp, us, opening, view, act, resume, replay, advance, restart, read } = await openRoom(t);
  const outsider = await server.login("other");
  assert.deepEqual(opening.game.operationalGroups, []);
  const live = await advance(7);
  assert.ok(live.paused);
  assert.deepEqual(live.game.operationalGroups, [jpGroup]);
  assert.deepEqual((await view(us)).game.operationalGroups, []);
  assert.deepEqual(read().history.map(f => f.time), [0, 0, 1, 2, 3, 4, 5, 6, 7]);
  await replay(us, 403);
  await replay(jp, 403);
  await view(outsider, 401);
  const blocked = await act(jp, attack([pair[0]]), 422);
  assert.equal(blocked.waitingForResume, true);
  assert.deepEqual(blocked.game, live.game);
  await resume();

  // A new individual order leaves both positions, designations and homes
  // unchanged. T06H operations take extra snapshots without advancing time.
  const independent = await act(jp, attack([pair[0]]));
  assert.deepEqual(independent.game.operationalGroups, []);
  assert.deepEqual(position(independent.game, pair[0]), position(independent.game, pair[1]));
  await act(us, split("yorktown-wildcat-1"));
  const together = await act(jp, attack(pair));
  assert.deepEqual(together.game.operationalGroups, [jpGroup]);
  await act(jp, split("akagi-zero-1"));
  const wave = together.game.flights[pair[0]].package;
  const returning = await act(jp, { kind: "returnWave", wave });
  assert.deepEqual(returning.game.operationalGroups, []);
  assert.equal(returning.game.flights[pair[0]].package, wave);
  await act(us, split("yorktown-wildcat-2"));
  await restart();
  assert.deepEqual((await view()).game, returning.game);
  const end = await advance();
  assert.equal(end.game.phase, "end");
  await replay(outsider, 401);
  const result = await replay();
  assert.equal(result.historyVersion, 2);
  const samples = result.frames.filter(f => f.time === 7);
  assert.deepEqual(samples.map(f => f.operationalGroups ?? []), [[jpGroup], [], [jpGroup], []]);
  assert.ok(result.frames.every(f => !Object.hasOwn(f, "activeWaves")));
  assert.ok(result.frames.filter(f => f.time !== 7).every(f => !f.operationalGroups));
  await restart(false);
  assert.equal((await view()).game.operationalGroups, undefined);
  assert.ok((await replay()).frames.every(f => !("operationalGroups" in f) && !("activeWaves" in f)));
  await restart(true);
  assert.deepEqual(await replay(us), result);
});

test("G01 HTTP resolves simultaneous groups from both seats and only releases both on completion", async t => {
  const { jp, us, view, act, resume, advance, replay } = await openRoom(t);
  await advance(29);
  const contact = Object.values((await view(us)).game.intel.us).find(c => c.kind === "naval");
  assert.ok(contact);
  await resume();
  const order = await act(us, { kind: "order", ids: usGroup.memberIds, order: { kind: "attack", target: contact.id } });
  assert.deepEqual(order.accepted, usGroup.memberIds);
  await advance(36);
  for (const [seat, own, other] of [[jp, jpGroup, usGroup], [us, usGroup, jpGroup]]) {
    const { game } = await view(seat);
    assert.deepEqual(game.operationalGroups, [own]);
    assert.ok(own.memberIds.every(id => game.flights[id].counter.instanceId === id));
    assert.ok(other.memberIds.every(id => !JSON.stringify(game).includes(id)));
    await replay(seat, 403);
  }
  await advance();
  const frame = (await replay()).frames.find(f => f.time === 36);
  assert.deepEqual(frame.operationalGroups, [jpGroup, usGroup]);
  assert.ok(frame.operationalGroups.every(group => group.memberIds.every(id =>
    frame.flights.some(g => g.side === group.side && g.counter.instanceId === id))));
});

test("G01 requires both switches and leaves earlier samples and standard rooms ungrouped", async t => {
  const ordinary = await openRoom(t, { organized: false });
  assert.equal(ordinary.opening.saveVersion, 1);
  assert.equal((await ordinary.advance(7)).game.operationalGroups, undefined);
  ordinary.server.overrides.MIDWAY_PILOT_ORGANIZATION = "1";
  await ordinary.restart();
  assert.equal((await ordinary.view()).game.operationalGroups, undefined);
  assert.ok(ordinary.read().history.every(f => !("activeWaves" in f)));

  const room = await openRoom(t, { enabled: false });
  const off = await room.advance(7);
  assert.equal(off.saveVersion, 2);
  assert.equal(off.game.operationalGroups, undefined);
  assert.ok(room.read().history.every(f => !("activeWaves" in f)));
  await room.restart(true);
  const { operationalGroups, ...game } = (await room.view()).game;
  assert.deepEqual(operationalGroups, [jpGroup]);
  assert.deepEqual(game, off.game);
  await room.resume();
  await room.act(room.jp, split("akagi-zero-1"));
  await room.advance();
  const samples = (await room.replay()).frames.filter(f => f.time === 7);
  assert.deepEqual(samples.map(f => f.operationalGroups), [undefined, [jpGroup]]);
});

test("G01 validates saved membership against its frame before retention even with projection disabled", async t => {
  const { server, file, jp, view, advance, restart } = await openRoom(t);
  const live = await advance(7);
  await server.stop();
  const bytes = fs.readFileSync(file);
  for (const corrupt of [
    f => { f.activeWaves = {}; },
    f => { f.activeWaves.set("missing", 1); },
    f => { f.activeWaves.set(pair[0], 2); },
    f => { f.activeWaves.set(pair[0], NaN); },
    f => { f.activeWaves.set("akagi-zero-1", 1); },
    f => { f.operationalGroups = [jpGroup]; },
    (f, g) => { g.pos.x++; },
    (f, g) => { g.pos.x++; g.airborne[0].pos.x++; },
    (f, g) => { g.airborne[0].kind = "return"; },
    (f, g) => { g.airborne[0].count--; }
  ]) {
    const room = v8.deserialize(bytes);
    const frame = room.history.at(-1);
    corrupt(frame, frame.flights.find(g => g.id === pair[0]));
    room.activeAt = 0;
    const bad = v8.serialize(room);
    fs.writeFileSync(file, bad);
    await restart(false);
    assert.equal((await view(jp, 409)).error, "incompatible_room");
    await server.stop();
    assert.deepEqual(fs.readFileSync(file), bad);
  }
  fs.writeFileSync(file, bytes);
  await restart(true);
  assert.deepEqual((await view()).game, live.game);
});
