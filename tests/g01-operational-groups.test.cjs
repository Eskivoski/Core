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
const position = (game, id) => game.flights[id].elements[0]?.pos;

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
  const contactAt = engine.draftFlight ? 51 : 29;
  const bothAirborneAt = contactAt + 7;
  await advance(contactAt);
  const contact = Object.values((await view(us)).game.intel.us).find(c => c.kind === "naval");
  assert.ok(contact);
  await resume();
  const order = await act(us, { kind: "order", ids: usGroup.memberIds, order: { kind: "attack", target: contact.id } });
  assert.deepEqual(order.accepted, usGroup.memberIds);
  await advance(bothAirborneAt);
  for (const [seat, own, other] of [[jp, jpGroup, usGroup], [us, usGroup, jpGroup]]) {
    const { game } = await view(seat);
    assert.deepEqual(game.operationalGroups, [own]);
    assert.ok(own.memberIds.every(id => game.flights[id].counter.instanceId === id));
    assert.ok(other.memberIds.every(id => !JSON.stringify(game).includes(id)));
    await replay(seat, 403);
  }
  await advance();
  const frame = (await replay()).frames.find(f => f.time === bothAirborneAt);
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

const zeros = ["akagi-zero-1", "kaga-zero-1", "akagi-zero-2"];
const route = (ids, points) => ({ kind: "order", ids, order: { kind: "route", route: points } });
const number = (game, id) => game.flights[id].package;
const togetherAt = (game, ids, pos) => ids.every(id => {
  const actual = position(game, id);
  return actual?.x === pos.x && actual.y === pos.y;
});

function tickUntil(game, predicate, limit = 100) {
  const deadline = game.time + limit;
  while (!predicate() && game.time < deadline && game.phase === "play") engine.tick(game);
  assert.ok(predicate(), "Expected condition before the simulation deadline");
}

test("Air wave follows independent withdrawal waypoints and disbands after a Zero detaches", () => {
  const game = wave(pair);
  const [zero, , wingman] = zeros;
  const ids = [pair[0], zero, wingman];
  const start = position(game, pair[0]);
  const points = [5, 65, 100].map(offset => ({ x: start.x + offset, y: start.y }));
  game.intel.jp.training = { kind: "naval", pos: start, seen: game.time, live: false };
  assert.deepEqual(engine.order(game, "jp", ids, route(ids, points).order), ids);
  const waveId = number(game, zero);
  assert.equal(number(game, pair[0]), waveId);
  tickUntil(game, () => position(game, zero)?.x > start.x + 10);
  assert.ok(togetherAt(game, ids, position(game, pair[0])));
  const withdrawal = [20, 45, 70].map(offset => ({ x: start.x + offset, y: start.y + 20 }));
  assert.deepEqual(engine.returnWave(game, "jp", waveId, withdrawal).toSorted(), ids.toSorted());

  assert.deepEqual(engine.order(game, "jp", [zero], { kind: "return" }), [zero]);
  assert.equal(number(game, zero), null);
  const remaining = [pair[0], wingman];
  assert.ok(remaining.every(id => number(game, id) === waveId));
  tickUntil(game, () => number(game, wingman) === null);
  assert.ok(togetherAt(game, remaining, withdrawal.at(-1)));
  assert.equal(number(game, pair[0]), null);
});

test("Air wave cruises at the new minimum speed when the slowest member leaves", () => {
  const game = wave(pair);
  const ids = [pair[0], zeros[0], zeros[2]];
  const start = position(game, pair[0]);
  const points = [5, 90].map(offset => ({ x: start.x + offset, y: start.y }));
  game.intel.jp.training = { kind: "naval", pos: start, seen: game.time, live: false };
  assert.deepEqual(engine.order(game, "jp", ids, route(ids, points).order), ids);
  tickUntil(game, () => position(game, zeros[0])?.x > start.x + 10);
  const before = position(game, zeros[0]).x;
  engine.tick(game);
  const slow = position(game, zeros[0]).x - before;
  const waveId = number(game, zeros[0]);
  engine.returnWave(game, "jp", waveId, [{ x: start.x + 75, y: start.y }]);
  assert.deepEqual(engine.order(game, "jp", [pair[0]], { kind: "return" }), [pair[0]]);
  const next = position(game, zeros[0]).x;
  engine.tick(game);
  const fast = position(game, zeros[0]).x - next;
  assert.ok(fast > slow);
  const cruiseFactor = engine.draftFlight ? .75 : 1;
  assert.ok(Math.abs(fast - engine.TYPES[game.flights[zeros[0]].type].speed * cruiseFactor / 240) < 1e-8);
  assert.ok(togetherAt(game, [zeros[0], zeros[2]], position(game, zeros[0])));
});

test("Air wave without a withdrawal route follows the scenario's rally and recovery rules", () => {
  for (const available of [true, false]) {
    const game = wave(pair);
    const ids = [zeros[0], zeros[2]];
    const home = game.bases.akagi;
    const points = [8, 24].map(offset => ({ x: home.pos.x + offset, y: home.pos.y }));
    assert.deepEqual(engine.order(game, "jp", ids, route(ids, points).order), ids);
    tickUntil(game, () => position(game, ids[0])?.x > points[0].x + 2);
    assert.ok(position(game, ids[0]).x < points.at(-1).x);
    if (available) {
      assert.ok(engine.setCourses(game, "jp", ["akagi"], [{ x: home.pos.x, y: home.pos.y + 35 }]));
    } else {
      home.deck = 0;
      assert.ok(engine.facility(game, game.bases.kaga));
      assert.ok(engine.facility(game, game.bases.enterprise));
      if (engine.draftMissions) {
        game.bases.kaga.pos = { x: points[0].x + 3, y: points[0].y };
      }
    }
    assert.deepEqual(engine.returnWave(game, "jp", number(game, ids[0])), ids);
    tickUntil(game, () => number(game, ids[0]) === null);
    if (!engine.draftMissions) {
      assert.ok(togetherAt(game, ids, available ? home.pos : points[0]));
      assert.equal(game.flights[ids[0]].order.kind, available ? "return" : "orbit");
      if (available) assert.equal(game.flights[ids[0]].elements[0].recoveryBase, home.id);
      continue;
    }

    assert.ok(togetherAt(game, ids, points[0]));
    const members = ids.map(id => game.flights[id]);
    for (const g of members) {
      assert.equal(g.package, null);
      assert.equal(g.order.kind, "return");
      assert.equal(g.elements[0].returning, true);
    }
    tickUntil(game, () => members.every(g => g.state === "service" || g.state === "ready"));
    for (const g of members) {
      assert.equal(g.base, available ? home.id : "kaga");
      assert.equal(g.home, home.id);
    }
  }
});

test("Air wave HTTP reforms with another airborne Zero and preserves withdrawal across restart", async t => {
  const { jp, us, view, act, advance, resume, restart, replay, read, file, server } = await openRoom(t);
  const [zero, replacement, wingman] = zeros;
  const ids = [zero, wingman];
  const { game: opening } = await view();
  const home = opening.bases.akagi.pos;
  const force = await act(jp, { kind: "taskForce", action: "create", ids: ["tone", "chikuma"],
    route: [{ x: 65, y: 120 }, { x: 75, y: 120 }] });
  assert.equal(force.game.taskForces.length, 1);
  const points = [8, 40, 100].map(offset => ({ x: home.x + offset, y: home.y }));
  assert.deepEqual((await act(jp, route(ids, points))).accepted, ids);
  const other = { x: home.x - 8, y: home.y + 20 };
  assert.deepEqual((await act(jp, route([replacement], [other]))).accepted, [replacement]);
  const { game: airborne } = await advance(14);
  assert.ok(ids.concat(replacement).every(id => airborne.flights[id].state === "air"));
  await resume();
  const oldWave = number(airborne, zero);
  assert.deepEqual((await act(jp, { kind: "returnWave", wave: oldWave })).accepted, ids);
  assert.deepEqual((await act(jp, { kind: "order", ids: [zero], order: { kind: "return" } })).accepted, [zero]);
  const joined = [wingman, replacement];
  const next = [23, 55, 93].map(offset => ({ x: home.x + offset, y: home.y + 12 }));
  const before = (await view()).game;
  const ordered = await act(jp, route(joined, next));
  assert.deepEqual(ordered.accepted, joined);
  const newWave = number(ordered.game, wingman);
  assert.notEqual(newWave, oldWave);
  assert.equal(number(ordered.game, replacement), newWave);
  for (const id of joined) assert.deepEqual(position(ordered.game, id), position(before, id));
  assert.notDeepEqual(position(ordered.game, wingman), position(ordered.game, replacement));
  const opponent = (await view(us)).game;
  assert.equal(opponent.flights[replacement], undefined);
  assert.deepEqual(opponent.taskForces, []);
  const { game: cruising } = await advance(35);
  const expected = { side: "jp", memberIds: joined.toSorted() };
  assert.ok(cruising.operationalGroups.some(g => g.memberIds.join() === expected.memberIds.join()));
  assert.ok(cruising.flights[wingman].elements[0].pos.x < next.at(-1).x);
  await resume();
  const withdrawal = [{ x: home.x + 71, y: home.y + 30 }, { x: home.x + 85, y: home.y + 37 }];
  await act(jp, { kind: "returnWave", wave: newWave, route: [{ x: -1, y: 0 }] }, 422);
  assert.deepEqual((await act(jp, { kind: "returnWave", wave: newWave, route: withdrawal })).accepted, joined);
  const { game: saved } = await advance(37);
  const schedule = read().state.airWaves;
  assert.ok(schedule.get("jp:" + newWave).plan);
  assert.deepEqual(saved.flights[wingman].elements[0].route, withdrawal);
  await restart();
  assert.deepEqual((await view()).game, saved);
  assert.deepEqual(read().state.airWaves, schedule);
  await server.stop();
  const valid = fs.readFileSync(file);
  for (const corrupt of [
    (s, w) => { w.ids[0] = "enterprise-sbd-1"; },
    (s, w) => { w.plan.shared.stops[0].pos.x++; },
    (s, w) => { w.startedAt = s.time + 1; },
    s => { s.airWaves = {}; },
    s => { delete s.airWaves; }
  ]) {
    const room = v8.deserialize(valid);
    corrupt(room.state, room.state.airWaves.get("jp:" + newWave));
    const bytes = v8.serialize(room);
    fs.writeFileSync(file, bytes);
    await restart();
    assert.equal((await view(jp, 409)).error, "incompatible_room");
    await server.stop();
    assert.deepEqual(fs.readFileSync(file), bytes);
  }
  fs.writeFileSync(file, valid);
  await restart();
  const { game: end } = await advance(75);
  assert.ok(joined.every(id => number(end, id) === null));
  await advance();
  const result = await replay();
  assert.ok(result.frames.some(f => f.taskForces?.length &&
    f.operationalGroups?.some(g => g.memberIds.join() === expected.memberIds.join())));
  assert.ok(result.frames.every(f => !Object.hasOwn(f, "activeAirRoutes")));
});

test("TF HTTP keeps separate seat rosters and advances the number after dissolution and recovery", async t => {
  const { jp, us, act, view, read, restart, resume, advance, replay } = await openRoom(t);
  const numberList = result => result.game.taskForces.map(force => force.number);
  const create = (ids, route = [{ x: 65, y: 120 }, { x: 75, y: 120 }]) =>
    ({ kind: "taskForce", action: "create", ids, route });
  const dissolve = (number, stop) => ({ kind: "taskForce", action: "dissolve", number, stop });
  await act(jp, create(["akagi", "enterprise"]), 422);
  await act(jp, create(["akagi", "kaga"], [{ x: -1, y: 120 }]), 422);
  assert.deepEqual(numberList(await act(jp, create(["akagi", "kaga"]))), [1]);
  assert.deepEqual(numberList(await act(jp, create(["soryu", "hiryu"]))), [1, 2]);
  assert.deepEqual(numberList(await act(jp, create(["tone", "chikuma"]))), [1, 2, 3]);
  assert.deepEqual((await view(us)).game.taskForces, []);
  await act(us, dissolve(2, true), 422);
  const oldCourse = (await view()).game.bases.soryu.route;
  const kept = await act(jp, dissolve(2));
  assert.deepEqual(numberList(kept), [1, 3]);
  assert.ok(oldCourse.length);
  assert.deepEqual(kept.game.bases.soryu.route, oldCourse);

  await advance(3);
  assert.notDeepEqual((await view()).game.bases.soryu.pos, kept.game.bases.soryu.pos);
  await restart();
  assert.deepEqual(numberList(await view()), [1, 3]);
  await act(jp, create(["soryu", "hiryu"]), 422);
  await resume();
  assert.deepEqual(numberList(await act(jp, create(["soryu", "hiryu"]))), [1, 3, 4]);
  const stopped = await act(jp, dissolve(4, true));
  assert.deepEqual(numberList(stopped), [1, 3]);
  assert.deepEqual(stopped.game.bases.soryu.route, []);
  assert.deepEqual(stopped.game.bases.hiryu.route, []);
  assert.equal(read().state.nextTaskForce.jp, 5);
  await advance();
  const { game } = await view();
  assert.deepEqual(game.bases.soryu.pos, stopped.game.bases.soryu.pos);
  const frames = (await replay()).frames;
  const frame = frames.find(sample => sample.taskForces?.some(force => force.number === 4));
  assert.ok(frame);
  assert.deepEqual(frame.ships.find(ship => ship.id === "soryu").classification, game.bases.soryu.classification);
  for (const id of ["akagi-kate-1", "akagi-katescout-1"]) {
    assert.deepEqual(frame.flights.find(flight => flight.id === id).classification, game.flights[id].classification);
  }
});

test("TF coordinates arrivals, recalculates after separation, and incorporates from current positions", () => {
  const game = engine.create({ human: "jp", computerSide: null });
  assert.ok(engine.start(game));
  const [a, b, c] = ["akagi", "kaga", "tone"].map(id => game.bases[id]);
  Object.assign(a, { speed: 60, pos: { x: 10, y: 10 } });
  Object.assign(b, { speed: 30, pos: { x: 5, y: 10 } });
  Object.assign(c, { speed: 45, pos: { x: 20, y: 12 } });
  const orders = engine.taskForces;
  const issue = cmd => orders.command(game, "jp", cmd);
  const tickTo = time => { while (game.time < time) engine.tick(game); };
  const meeting = { x: 15, y: 10 };
  const end = { x: 25, y: 10 };
  assert.ok(issue({ action: "create", ids: [a.id, b.id], route: [meeting, end] }));
  tickTo(10);
  assert.deepEqual(a.pos, { x: 10, y: 10 });
  assert.deepEqual(b.pos, { x: 10, y: 10 });
  tickTo(20);
  assert.deepEqual(a.pos, meeting);
  assert.deepEqual(b.pos, meeting);
  tickTo(22);
  assert.deepEqual(a.pos, { x: 16, y: 10 });
  assert.deepEqual(b.pos, a.pos);
  assert.ok(engine.setCourses(game, "jp", [b.id], [{ x: 16, y: 20 }]));
  assert.deepEqual(orders.view(game, "jp")[0].memberIds, [a.id]);
  assert.equal(orders.view(game, "jp")[0].cruiseSpeed, 60);
  tickTo(24);
  assert.deepEqual(a.pos, { x: 18, y: 10 });
  assert.deepEqual(b.pos, { x: 16, y: 11 });
  assert.deepEqual(a.route, [end]);
  const positions = [a, c].map(ship => ({ ...ship.pos }));
  const newMeeting = { x: 20, y: 10 };
  assert.ok(issue({ action: "join", number: 1, ids: [c.id], route: [newMeeting, end] }));
  assert.deepEqual(game.taskForces.jp[0].plan.approaches.map(track => track.origin), positions);
  assert.equal(orders.view(game, "jp")[0].number, 1);
  assert.equal(orders.view(game, "jp")[0].cruiseSpeed, 45);
  tickTo(27);
  assert.deepEqual(a.pos, c.pos);
  assert.ok(a.pos.x > newMeeting.x);
  const nextMeeting = { ...a.pos };
  assert.ok(issue({ action: "course", number: 1, route: [nextMeeting, { x: 26, y: 10 }] }));
  assert.equal(orders.view(game, "jp")[0].number, 1);
  assert.deepEqual(orders.view(game, "jp")[0].meeting, nextMeeting);
});

test("TF follows a resolved navigable approach and rejects a blocked replacement atomically", () => {
  const { createTaskForces } = require("../engine/modules/aeronaval/naval-task-forces.js");
  const inMap = ({ x, y }) => x >= 0 && x <= 100 && y >= 0 && y <= 100;
  const a = { id: "a", side: "jp", hp: 100, speed: 60, pos: { x: 2, y: 3 } };
  const b = { id: "b", side: "jp", hp: 100, speed: 60, pos: { x: 6, y: 6 } };
  const game = { phase: "play", time: 0, bases: { a, b } };
  const orders = createTaskForces({
    inMap,
    resolveLeg({ phase, memberIds, to }) {
      if (to.x > 50) return null;
      return phase === "approach" && memberIds.includes("a") ? [{ x: 2, y: 6 }] : [];
    }
  });
  assert.ok(orders.command(game, "jp", {
    action: "create", ids: ["a", "b"], route: [{ x: 7, y: 6 }, { x: 15, y: 6 }]
  }));
  game.time = 3;
  orders.advance(game);
  assert.deepEqual(a.pos, { x: 2, y: 6 });
  const snapshot = structuredClone(game);
  assert.equal(orders.command(game, "jp", {
    action: "course", number: 1, route: [{ x: 7, y: 6 }, { x: 60, y: 6 }]
  }), false);
  assert.deepEqual(game, snapshot);
  assert.ok(orders.valid(game, ["jp", "us"]));
  const recovered = v8.deserialize(v8.serialize(game));
  recovered.taskForces.jp[0].plan.approaches[0].departAt++;
  assert.equal(orders.valid(recovered, ["jp", "us"]), false);
});

test("TF withdraws together and dissolves at the explicit endpoint, return port or last meeting", () => {
  const { createTaskForces } = require("../engine/modules/aeronaval/naval-task-forces.js");
  const meeting = { x: 10, y: 10 };
  const port = { x: 20, y: 15 };
  const end = { x: 25, y: 12 };
  for (const [returnPoints, route, destination] of [
    [{ jp: port }, [{ x: 18, y: 12 }, end], end],
    [{ jp: port }, [], port],
    [{}, undefined, meeting]
  ]) {
    const orders = createTaskForces({ inMap: () => true, returnPoints });
    const ship = id => ({ id, side: "jp", hp: 100, speed: 60, pos: meeting });
    const game = { phase: "play", time: 0, bases: { a: ship("a"), b: ship("b") } };
    assert.ok(orders.command(game, "jp", {
      action: "create", ids: ["a", "b"], route: [meeting, { x: 20, y: 10 }]
    }));
    game.time = 5;
    orders.advance(game);
    assert.ok(orders.command(game, "jp", { action: "withdraw", number: 1, route }));
    const plan = game.taskForces.jp[0].plan;
    const arrival = game.time + plan.rendezvousAt + plan.shared.duration;
    game.time = arrival - 0.01;
    orders.advance(game);
    assert.equal(orders.view(game, "jp")[0].phase, "withdrawing");
    assert.deepEqual(game.bases.a.pos, game.bases.b.pos);
    assert.notDeepEqual(game.bases.a.pos, destination);
    game.time = arrival + 0.01;
    orders.advance(game);
    assert.deepEqual(orders.view(game, "jp"), []);
    assert.deepEqual(game.bases.a.pos, destination);
    assert.deepEqual(game.bases.b.pos, destination);
    assert.deepEqual(game.bases.a.route, []);
  }
});

test("TF keeps the best eligible hull across composition changes and recovery", () => {
  const { createTaskForces } = require("../engine/modules/aeronaval/naval-task-forces.js");
  const priority = { enterprise: 0, hornet: 0, yorktown: 0, akagi: 0, tone: 2, chikuma: 2 };
  const tf = createTaskForces({ inMap: () => true, navalPriority: id => priority[id] });
  const point = { x: 10, y: 10 };
  const route = [point, { x: 20, y: 10 }];
  const bases = Object.fromEntries(Object.keys(priority).map(id => [id, {
    id, side: ["enterprise", "hornet", "yorktown"].includes(id) ? "us" : "jp", hp: 100, speed: 30, pos: point
  }]));
  const game = { phase: "play", time: 0, bases };
  const create = (side, ids, flagshipId) => tf.command(game, side, { action: "create", ids, route, flagshipId });
  const view = (side, state = game) => tf.view(state, side)[0];
  const flag = (side, flagshipId) => tf.command(game, side, { action: "flagship", number: 1, flagshipId });

  assert.ok(create("us", ["yorktown", "hornet"]));
  assert.equal(view("us").representativeId, "hornet");
  assert.ok(tf.command(game, "us", { action: "join", number: 1, ids: ["enterprise"], route }));
  assert.equal(view("us").representativeId, "hornet");
  const restored = v8.deserialize(v8.serialize(game));
  assert.ok(tf.valid(restored, ["us", "jp"]));
  assert.deepEqual(view("us", restored), view("us"));
  delete restored.taskForces.us[0].representativeId;
  assert.ok(tf.valid(restored, ["us", "jp"]));
  assert.equal(view("us", restored).representativeId, "enterprise");

  const before = structuredClone(game.bases);
  const plan = game.taskForces.us[0].plan;
  assert.equal(flag("us", "akagi"), false);
  assert.ok(flag("us", "enterprise"));
  assert.equal(view("us").representativeId, "enterprise");
  assert.ok(flag("us", null));
  assert.equal(view("us").representativeId, "enterprise");
  assert.equal(view("us").flagshipId, undefined);
  assert.equal(game.taskForces.us[0].plan, plan);
  assert.deepEqual(game.bases, before);

  assert.ok(create("jp", ["tone", "akagi"], "tone"));
  assert.equal(view("jp").flagshipId, "tone");
  assert.equal(view("jp").representativeId, "akagi");
  tf.detach(game, "jp", ["akagi"]);
  assert.deepEqual(view("jp").memberIds, ["tone"]);
  assert.equal(view("jp").number, 1);
  assert.equal(view("jp").representativeId, "tone");
});
