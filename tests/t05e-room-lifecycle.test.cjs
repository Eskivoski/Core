"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize } = require("node:v8");
const { createRoomLifecycle } = require("../server/rooms/lifecycle.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const gliders = path.join(__dirname, "fixtures/t05a");
const home = { id: midway, launchBase: "./", libraryDir: library };
const air = { id: "t05a-circuit", launchBase: "circuit/", libraryDir: gliders };
const pvp = { mode: "pvp", hostSide: "us", players: { us: "test-alex", jp: "test-blair" } };
const local = { mode: "local", players: { luna: "test-blair", sol: "test-alex" } };
const ready = { kind: "ready" };
const first = { action: "advance", target: "nube" };
const request = ({ epoch, revision }, order) => ({ epoch, revision, order });
const denied = { message: "Room unavailable" };
const rejected = { message: "Command rejected" };
const noClock = { message: "Clock step rejected" };
const mixed = file => createCatalog({ file }, { enableTestCircuit: true });
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

function setup(t) {
  const root = temporary(t);
  const file = path.join(root, "catalog.json");
  const directory = path.join(root, "rooms");
  const bytes = id => fs.readFileSync(path.join(directory, id + ".bin"));
  write(file, [home, air]);
  const catalog = mixed(file);
  const route = catalog.resolve("/circuit/").route;
  const rooms = createRoomLifecycle(catalog, directory);
  const fleet = rooms.create(catalog.main, pvp);
  const race = rooms.create(route, local);
  const us = { accountId: pvp.players.us, seatKey: fleet.keys.us };
  const jp = { accountId: pvp.players.jp, seatKey: fleet.keys.jp };
  const luna = { accountId: local.players.luna, seatKey: race.keys.luna };
  const sol = { accountId: local.players.sol, seatKey: race.keys.sol };
  return { root, file, directory, bytes, catalog, route, rooms, naval: fleet.roomId, circuit: race.roomId,
    us, jp, luna, sol };
}

test("T05E creation requires a current route in the enabled catalog and a complete roster", t => {
  const { file, directory, catalog, route, rooms, naval, circuit, bytes } = setup(t);
  assert.throws(() => createCatalog({ file }), /Unsupported ruleset/);
  const normal = createRoomLifecycle(createCatalog({ library }), directory);
  assert.throws(() => normal.create(route, local), /Unknown catalog route/);
  const saved = bytes(circuit);
  assert.throws(() => normal.tick(circuit), denied);
  assert.deepEqual(bytes(circuit), saved);
  for (const [target, invalid] of [
    [route, { ...local, mode: "demo" }], [route, { ...local, players: pvp.players }],
    [route, { ...local, players: { luna: "same", sol: "same" } }],
    [catalog.main, { ...pvp, players: { us: "one" } }], [catalog.main, { ...pvp, hostSide: "luna" }]
  ]) assert.throws(() => rooms.create(target, invalid), /Invalid/);
  assert.deepEqual(fs.readdirSync(directory).sort(), [naval + ".bin", circuit + ".bin"].sort());
});

test("T05E denies crossed accounts, seats, rooms and actor overrides without writing or returning state", t => {
  const { rooms, naval, circuit, us, jp, luna, sol, bytes, route } = setup(t);
  const { roomId: other, keys } = rooms.create(route, local);
  const otherLuna = { ...luna, seatKey: keys.luna };
  const before = [naval, circuit, other].map(bytes);
  const start = request(rooms.open(naval, us), ready);
  const advance = request(rooms.open(circuit, luna), first);
  const outOfTurn = request(rooms.open(circuit, sol), first);
  for (const [id, principal, command] of [
    [naval, sol, start], [circuit, jp, advance], [other, luna, advance],
    [naval, { ...us, seatKey: jp.seatKey }, start], [circuit, { ...sol, seatKey: luna.seatKey }, advance],
    [circuit, { ...luna, accountId: "outsider" }, advance], [circuit, { ...sol, actor: "luna" }, advance],
    [naval, { ...us, viewer: "jp" }, start], [naval, null, start], ["../" + naval, us, start]
  ]) {
    assert.throws(() => rooms.open(id, principal), denied);
    assert.throws(() => rooms.submit(id, principal, command), denied);
  }
  for (const [id, principal, command] of [
    [naval, jp, start], [other, otherLuna, advance], [circuit, luna, outOfTurn],
    [naval, us, { ...start, order: first }], [naval, us, { ...start, order: { ...ready, side: "jp" } }],
    [naval, us, { ...start, order: { kind: "tick" } }],
    [circuit, sol, outOfTurn], [circuit, sol, { ...outOfTurn, actor: "luna" }],
    [circuit, luna, { ...advance, order: { ...first, actor: "sol" } }],
    [circuit, luna, { ...advance, roomId: other }], [circuit, luna, { ...advance, order: ready }]
  ]) assert.throws(() => rooms.submit(id, principal, command), rejected);
  for (const id of [naval, circuit]) assert.throws(() => rooms.tick(id), noClock);
  assert.deepEqual([naval, circuit, other].map(bytes), before);
});

function checkEnvelope(view, roomId, context) {
  const { game, mode, revision, epoch, ...metadata } = view;
  assert.deepEqual(metadata, { roomId, ...context.format.metadata });
  assert.match(epoch, /^[a-f0-9]{24}$/);
  assert.ok(context.modes.includes(mode));
  assert.ok(Number.isSafeInteger(revision));
  assert.doesNotMatch(JSON.stringify(game), /test-alex|test-blair|players|seats|secret|randomState/);
}

test("T05E projects only the seated player's actions or friendly units and scopes Midway commands", t => {
  const { rooms, naval, circuit, luna, sol, us, jp, catalog, route, bytes } = setup(t);
  const localRoom = deserialize(bytes(circuit));
  for (const [actor, principal] of [["luna", luna], ["sol", sol]]) {
    const view = rooms.open(circuit, principal);
    assert.deepEqual(view.game, route.current.engine.project(localRoom, actor));
    assert.deepEqual(view.game.aircraft.find(unit => unit.id !== actor).actions, []);
    checkEnvelope(view, circuit, route.current);
  }
  const start = request(rooms.open(naval, us), ready);
  const waiting = rooms.submit(naval, us, start);
  assert.equal(waiting.game.phase, "setup");
  assert.throws(() => rooms.submit(naval, us, start), rejected);
  assert.throws(() => rooms.tick(naval), noClock);
  const started = rooms.submit(naval, jp, request(rooms.open(naval, jp), ready));
  assert.equal(started.game.phase, "play");
  const course = { kind: "course", ids: ["yorktown"], route: [{ x: 100, y: 80 }] };
  const before = bytes(naval);
  assert.throws(() => rooms.submit(naval, jp, request(started, course)), rejected);
  assert.throws(() => rooms.submit(naval, us, request(waiting, { ...course, ids: ["yorktown", "akagi"] })),
    rejected);
  assert.deepEqual(bytes(naval), before);
  const accepted = rooms.submit(naval, us, request(waiting, course));
  assert.deepEqual(accepted.game.bases.find(b => b.id === "yorktown").route, course.route);
  rooms.tick(naval);
  const raw = deserialize(bytes(naval));
  for (const [side, principal] of [["us", us], ["jp", jp]]) {
    const view = rooms.open(naval, principal);
    assert.equal(view.game.human, side);
    assert.equal(view.game.time, 0.25);
    assert.deepEqual(Object.keys(view.game).sort(), ["bases", "flights", "human", "phase", "ready", "time"]);
    checkEnvelope(view, naval, catalog.main.current);
    const own = units => Object.values(units).filter(unit => unit.side === side);
    const counters = catalog.main.current.projectCounters(own(raw.state.bases), own(raw.state.flights));
    for (const field of ["bases", "flights"]) {
      assert.deepEqual(view.game[field].map(u => u.id), own(raw.state[field]).map(u => u.id));
      for (const unit of view.game[field]) assert.deepEqual(unit.counter, counters.get(unit.id));
    }
    const original = structuredClone(view);
    view.game.bases[0].pos.x = -1;
    if (counters.size) view.game.bases[0].counter.profile.face = "changed";
    assert.deepEqual(rooms.open(naval, principal), original);
  }
});

function revisions(root) {
  const short = path.join(root, "short");
  const reversed = path.join(root, "reversed");
  for (const dir of ["units", "scenarios/" + midway]) {
    fs.cpSync(path.join(library, dir), path.join(short, dir), { recursive: true, dereference: true });
  }
  fs.cpSync(gliders, reversed, { recursive: true });
  const limit = path.join(short, "scenarios", midway, "objectives.json");
  const beacons = path.join(reversed, "scenarios", air.id, "objectives.json");
  write(limit, { ...JSON.parse(fs.readFileSync(limit)), fullMinutes: 1, demoMinutes: 1 });
  write(beacons, { ...JSON.parse(fs.readFileSync(beacons)), route: ["arco", "nube"] });
  return [{ ...home, libraryDir: short }, { ...air, libraryDir: reversed }];
}

test("T05E interleaves clock and turns, preserves missing revisions and resumes both archives in a new process", t => {
  const { root, file, directory, bytes, rooms, naval, circuit, us, jp, luna, sol, catalog, route } = setup(t);
  rooms.submit(naval, us, request(rooms.open(naval, us), ready));
  rooms.submit(circuit, luna, request(rooms.open(circuit, luna), first));
  const afterTurn = bytes(circuit);
  rooms.submit(naval, jp, request(rooms.open(naval, jp), ready));
  rooms.tick(naval);
  assert.deepEqual(bytes(circuit), afterTurn);
  const afterTick = bytes(naval);
  const half = rooms.submit(circuit, sol, request(rooms.open(circuit, sol), { action: "circle" }));
  const pending = request(rooms.open(circuit, luna), { action: "advance", target: "arco" });
  assert.equal(half.game.active, "luna");
  assert.deepEqual(bytes(naval), afterTick);
  const afterRound = bytes(circuit);

  const [short, reversed] = revisions(root);
  write(file, [short, reversed]);
  const missing = createRoomLifecycle(mixed(file), directory);
  assert.throws(() => missing.open(naval, us), denied);
  assert.throws(() => missing.tick(naval), denied);
  assert.throws(() => missing.open(circuit, luna), denied);
  assert.throws(() => missing.submit(circuit, luna, pending), denied);
  assert.deepEqual(bytes(naval), afterTick);
  assert.deepEqual(bytes(circuit), afterRound);

  write(file, [{ ...short, previousLibraries: [library] }, { ...reversed, previousLibraries: [gliders] }]);
  const child = spawnSync(process.execPath, [require.resolve("./fixtures/t05e/resume.cjs"), file, directory], {
    input: JSON.stringify({ naval, circuit, us, luna, sol, pending }), timeout: 20000, encoding: "utf8"
  });
  assert.ifError(child.error);
  assert.equal(child.status, 0, child.stderr);

  const next = mixed(file);
  const reopened = createRoomLifecycle(next, directory);
  const midwayView = reopened.open(naval, jp);
  checkEnvelope(midwayView, naval, catalog.main.current);
  assert.equal(midwayView.game.time, 1);
  assert.deepEqual(deserialize(bytes(naval)).history.map(frame => frame.time), [0, 1]);
  const final = reopened.open(circuit, luna);
  checkEnvelope(final, circuit, route.current);
  assert.deepEqual(final.game.history.slice(0, 2), half.game.history);
  assert.equal(final.game.history.length, 4);
  assert.deepEqual(final.game.result, { outcome: "victory", winner: "luna", reason: "more-beacons" });
  assert.deepEqual(final.game.aircraft.map(unit => unit.score), [2, 1]);
  assert.deepEqual(reopened.open(circuit, sol).game, final.game);
  const finished = bytes(circuit);
  assert.throws(() => reopened.submit(circuit, luna, request(final, { action: "circle" })), rejected);
  assert.throws(() => reopened.tick(circuit), noClock);
  assert.deepEqual(bytes(circuit), finished);

  const newRoute = next.resolve("/circuit/").route;
  const fresh = reopened.create(newRoute, local);
  const player = { ...luna, seatKey: fresh.keys.luna };
  const current = reopened.open(fresh.roomId, player);
  checkEnvelope(current, fresh.roomId, newRoute.current);
  assert.deepEqual(current.game.route, ["arco", "nube"]);
  assert.throws(() => reopened.submit(fresh.roomId, player, request(current, first)), rejected);
  assert.throws(() => reopened.open(circuit, player), denied);
});

test("T05E Midway solo modes keep server-compatible frames, finish on the active clock and hide replay", t => {
  const root = temporary(t);
  const file = path.join(root, "catalog.json");
  write(file, revisions(root));
  const catalog = mixed(file);
  const capture = serverOperations().capture(catalog.context);
  const directory = path.join(root, "rooms");
  const rooms = createRoomLifecycle(catalog, directory);
  for (const mode of ["demo", "ai"]) {
    const { roomId, keys } = rooms.create(catalog.main, { mode, hostSide: "jp", players: { jp: "test-alex" } });
    const jp = { accountId: "test-alex", seatKey: keys.jp };
    const read = () => fs.readFileSync(path.join(directory, roomId + ".bin"));
    assert.deepEqual(Object.keys(keys), ["jp"]);
    rooms.submit(roomId, jp, request(rooms.open(roomId, jp), ready));
    for (const minute of [0, 1]) {
      if (minute) for (let i = 0; i < 4; i++) rooms.tick(roomId);
      const saved = deserialize(read());
      assert.equal(saved.state.rng, undefined);
      assert.equal(saved.state.computerSide, "us");
      assert.deepEqual(saved.history.map(frame => frame.time), minute ? [0, 1] : [0]);
      catalog.recover(saved, roomId);
      assert.equal(typeof saved.state.rng, "function");
      capture(saved);
      assert.deepEqual(saved.history.at(-2), saved.history.at(-1));
    }
    const final = rooms.open(roomId, jp);
    checkEnvelope(final, roomId, catalog.main.current);
    assert.equal(final.game.phase, "end");
    assert.equal(final.game.time, 1);
    assert.ok(!Object.hasOwn(final.game, "history"));
    const before = read();
    assert.throws(() => rooms.tick(roomId), noClock);
    assert.deepEqual(read(), before);
  }
});
