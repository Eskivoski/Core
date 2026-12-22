"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const pilot = require("../server/rooms/midway-organization.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { resumeRecoveredPlay, withoutReadTime } = require("./fixtures/midway-view.cjs");
const { fixture, library, midway, synthetic, bases } = require("./scenario-fixture.cjs");

const root = process.env.M04_LIBRARY_DIR || library;
const catalog = createCatalog({ library: root });
const context = catalog.main.current;
const { engine } = context;
const ops = serverOperations();
const capture = ops.capture(catalog.context);
const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2", opponent = "akagi-zero-1";
const command = (action, from, extra) => ({ kind: "organization", action, from, ...extra });
const split = (from, count) => command("split", from, { count });
const merge = (from, to) => command("merge", from, { to });
const reassign = (from, assignmentId = "midway") => command("reassign", from, { assignmentId });
const reorganize = (from, to, count) => command("reorganize", from, { to, count });
const order = ({ epoch, revision }, cmd) => ({ epoch, revision, cmd, id: randomUUID() });
const roster = view => Object.values(view.game.flights);
const family = (view, entry = first) => roster(view).filter(g => g.counter.entryId === entry);
const choices = (view, id) => view.game.organization.units.find(u => u.id === id);
const parts = flights => flights.map(g => [g.id, g.count, g.initial, g.counter.part?.index,
  g.counter.part?.total, g.counter.originId, g.counter.assignmentId]);

async function server(t, payments = false) {
  const p = await fixture(t, { payments });
  const file = path.join(p.root, "catalog.json");
  const routes = JSON.parse(fs.readFileSync(file));
  routes[0].libraryDir = root;
  fs.writeFileSync(file, JSON.stringify(routes));
  const coreServer = path.join(p.root, "pilot.cjs");
  const main = JSON.stringify(require.resolve("../server/server.cjs"));
  fs.writeFileSync(coreServer, 'process.env.MIDWAY_PILOT_ORGANIZATION = "1";\nrequire(' + main + ');\n');
  const restart = () => p.start({ coreServer });
  await restart();
  const host = await p.login("host");
  const guest = await p.login("one");
  const outsider = await p.login("other");
  async function create(mode = "ai", scenarioId = midway) {
    const base = bases[scenarioId];
    const { data: { id } } = await p.request(base + "/api/partidas", host, { mode, scenarioId, side: "us", speed: 4 }, 201);
    const api = base + "/api/partida/" + id;
    const get = async (endpoint, cookie = host, status) => (await p.request(api + endpoint, cookie, undefined, status)).data;
    const state = (cookie, status) => get("/estado", cookie, status);
    const post = async (data, status, cookie = host) => (await p.request(api + "/orden", cookie, data, status)).data;
    const act = (view, cmd, status, cookie) => post(order(view, cmd), status, cookie);
    const file = path.join(p.saves, id + ".bin");
    const bytes = () => fs.readFileSync(file);
    const read = () => v8.deserialize(bytes());
    const join = async view => (await p.request(api + "/entrar", guest, { invite: view.invite })).data;
    return { id, api, file, state, post, act, get, join, bytes, read };
  }
  return { ...p, restart, create, host, guest, outsider };
}

// Stop the HTTP process before advancing the very same binary with the real
// engine. Reuse the server's own capture and persistence functions. No clock,
// deployment, aircraft, outcome or authorization override in the server.
async function advance(p, room, until) {
  await p.stop();
  const saved = room.read();
  pilot.recover(context, saved, room.id, true);
  let ticks = 0;
  while (!until(saved.state)) {
    assert.equal(saved.state.phase, "play");
    engine.tick(saved.state);
    saved.version++;
    if (saved.state.phase === "end" || saved.state.time % 1 === 0 || pilot.changedHome(saved)) capture(saved);
    assert.ok(++ticks <= 4 * engine.LIMIT);
  }
  ops.persist(saved, p.saves, fs, v8, path);
  await p.restart();
  return resumeRecoveredPlay(p, room.api, p.host, p.guest);
}

test("T06H scopes organization to new compatible rooms on an explicit local server", async t => {
  const local = { enabled: true, host: "127.0.0.1" };
  assert.equal(pilot.localPilot({ ...local, enabled: false }), false);
  for (const change of [{ host: "0.0.0.0" }, { publicDemo: true }, { proxyIp: "127.0.0.1" }, { environment: "production" },
    { origin: "https://example.test" }, { authUrl: "https://example.test" }]) {
    assert.throws(() => pilot.localPilot({ ...local, ...change }), /local test server/);
  }
  const p = await server(t);
  const foreign = await p.create("pvp", synthetic);
  assert.equal((await foreign.state()).game.organization, undefined);
  const room = await p.create("demo");
  const initial = await room.state();
  for (const header of ["Forwarded", "X-Forwarded-Host"]) {
    const response = await fetch(p.origin + "/pilot/api/partida/" + room.id + "/estado",
      { headers: { Cookie: p.host, [header]: "example.test" } });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: "access" });
  }
  assert.equal(initial.saveVersion, 2);
  assert.equal(initial.historyVersion, 2);
  assert.deepEqual(initial.game.organization.units.map(u => u.id), [first, second]);
  assert.match(await room.get("/midway-configuration.js"), /"saveVersion":2,"historyVersion":2/);
  const view = await room.act(initial, split(second, 4));
  assert.deepEqual(family(view, second).map(g => g.count), [8, 4]);
  const saved = room.bytes();
  await p.start();
  assert.equal((await room.state(p.host, 409)).error, "incompatible_room");
  await room.state(p.outsider, 404);
  assert.deepEqual(room.bytes(), saved);
  const old = await p.create("demo");
  const original = await old.state();
  assert.equal(original.saveVersion, 1);
  assert.equal(original.game.organization, undefined);
  await p.restart();
  const previous = await old.state();
  assert.equal(previous.game.organization, undefined);
  await old.act(previous, split(first, 1), 422);
  assert.equal(old.read().saveVersion, 1);
  assert.deepEqual((await room.state()).game, view.game);
  assert.deepEqual(room.bytes(), saved);
});

test("T06H human seats have independent command streams, counters, revisions and private views", async t => {
  const p = await server(t, true);
  const room = await p.create("pvp");
  const japanese = await room.join(await room.state());
  const initial = await room.state();
  const list = () => p.request("/pilot/api/partidas", p.guest).then(res => res.data);
  const before = await list();
  const request = order(initial, split(first, 6));
  const [a, b] = await Promise.all([room.post(request), room.post(request)]);
  assert.deepEqual(withoutReadTime(a), withoutReadTime(b));
  assert.deepEqual(family(a).map(g => g.count), [7, 6]);
  assert.equal(a.revision, initial.revision + 1);
  assert.deepEqual(withoutReadTime(await room.state(p.guest)), withoutReadTime(japanese));
  assert.deepEqual(await list(), before);
  const jp = await room.post({ ...order(japanese, split(opponent, 2)), id: request.id }, 200, p.guest);
  assert.deepEqual(family(jp, opponent).map(g => g.count), [10, 2]);
  assert.doesNotMatch(JSON.stringify(jp), /yorktown|wildcat|VF-3/);
  assert.deepEqual(withoutReadTime(await room.state()), withoutReadTime(a));
  assert.doesNotMatch(JSON.stringify(a), /akagi|A6M2|jp-navy-air/);
  assert.equal((await room.post({ ...request, cmd: split(first, 2) }, 409)).revision, a.revision);
  await room.post({ ...request, cmd: { kind: "ready" } }, 409);
  await room.act(initial, split(first, 2), 409);
  await room.post({ ...order(a, split(first, 1)), side: "jp" }, 403);
  await room.post(order(a, split(first, 2)), 401, p.outsider);
  await room.get("/repeticion", p.guest, 403);
  const waiting = await room.act(a, { kind: "ready" });
  assert.deepEqual(waiting.game.organization.units, []);
  await room.act(waiting, split(first, 2), 422);
  await p.restart();
  await room.state(p.guest, 403);
  const renewed = await p.login("host");
  assert.deepEqual((await room.state(p.guest)).game, jp.game);
  assert.deepEqual((await room.post(request, 200, renewed)).game, waiting.game);
  await room.act(jp, split(opponent, 2), 409, p.guest);
  p.store.accounts[p.hostId].enabled = false;
  p.saveStore();
  await room.post(request, 403, renewed);
  await room.state(p.guest, 403);
});

test("T06H rejects malformed, foreign, independent, retired and over-capacity selections atomically", async t => {
  const p = await server(t);
  const room = await p.create();
  let view = await room.state();
  for (const cmd of [
    ...[0, -1, 13, 14, 1.1, null, "2", Number.MAX_SAFE_INTEGER + 1].map(n => split(first, n)),
    split(opponent, 2), split("__proto__", 2), split("constructor", 2), split([first], 2),
    split("midway-pby-1", 1), split("midway-wildcat-1", 2), split("yorktown-sbd-1", 1),
    { ...split(first, 2), side: "jp" }, { ...split(first, 2), childId: randomUUID() }, reassign(first),
    command("assignmentEffective", first), merge(first, first), merge(first, second), reorganize(first, second, 1)
  ]) {
    const denied = await room.act(view, cmd, 422);
    assert.deepEqual(denied.game, view.game);
    view = denied;
  }
  const initial = view;
  const req = order(view, split(first, 6));
  view = await room.post(req);
  const child = family(view)[1].id;
  assert.equal(view.game.flights[child].counter.parentId, first);
  assert.equal(new Set([first, second, child].map(id => view.game.flights[id].name.number)).size, 3);
  const elsewhere = await p.create();
  await elsewhere.act(await elsewhere.state(), split(child, 1), 422);
  view = await room.act(view, split(child, 3));
  const grandchild = family(view)[2];
  assert.equal(grandchild.counter.parentId, child);
  assert.deepEqual(grandchild.counter.part, { index: 3, total: 3 });
  assert.equal(view.game.bases.yorktown.aboard, view.game.bases.yorktown.capacity);
  assert.deepEqual(choices(view, child).targets.merge, [first, grandchild.id]);
  assert.ok(!choices(view, child).actions.includes("split"));
  for (const cmd of [split(first, 1), reorganize(child, first, 3), merge(child, second),
    { ...merge(first, child), count: 1 }, reorganize(first, child, 0), merge(first, opponent)]) {
    const denied = await room.act(view, cmd, 422);
    assert.deepEqual(denied.game, view.game);
    view = denied;
  }
  view = await room.act(view, merge(child, grandchild.id));
  assert.deepEqual(family(view).map(g => g.counter.part), [{ index: 1, total: 2 }, { index: 2, total: 2 }]);
  view = await room.act(view, merge(first, child));
  const [survivor] = family(view);
  assert.equal(survivor.id, first);
  assert.equal(survivor.count, initial.game.flights[first].count);
  assert.equal(survivor.counter.part, undefined);
  assert.deepEqual(view.game.flights[second], initial.game.flights[second]);
  await p.restart();
  view = await room.state();
  assert.deepEqual(family(view), [survivor]);
  view = await room.act(view, split(grandchild.id, 3), 422);
  for (let i = 0; i < 33; i++) view = await room.act(view, { kind: "speed", speed: 4 });
  assert.deepEqual(withoutReadTime(await room.post(req)), withoutReadTime(view));
  assert.equal(room.read().history.length, 5);
});

test("T06H keeps part numbers across either reunion direction, pause, recovery and replay", async t => {
  const p = await server(t);
  for (const reverse of [false, true]) {
    const room = await p.create("pvp");
    const guest = await room.join(await room.state());
    let view = await room.act(await room.state(), split(first, 4));
    view = await room.act(view, split(first, 3));
    const original = family(view);
    const [, secondPart, thirdPart] = original;
    assert.deepEqual(original.map(g => g.count), [6, 4, 3]);
    await room.act(view, { kind: "ready" });
    await room.act(guest, { kind: "ready" }, 200, p.guest);
    await room.act(await room.state(), { kind: "pause", paused: false });
    await room.act(await room.state(p.guest), { kind: "pause", paused: false }, 200, p.guest);
    view = await room.state();
    assert.equal(view.pauseReason, "agreed");
    const opponentBefore = await room.state(p.guest);
    const request = order(view, reverse ? merge(secondPart.id, first) : merge(first, secondPart.id));
    const reunited = await room.post(request);
    assert.equal(reunited.game.time, view.game.time);
    assert.equal(reunited.pauseReason, "agreed");
    assert.deepEqual(family(reunited), [
      { ...original[0], count: 10, initial: 10, counter: { ...original[0].counter, part: { index: 1, total: 2, sparse: true } } },
      { ...thirdPart, counter: { ...thirdPart.counter, part: { index: 3, total: 2, sparse: true } } }
    ]);
    assert.deepEqual(withoutReadTime(await room.state(p.guest)), withoutReadTime(opponentBefore));
    await p.restart();
    assert.deepEqual((await room.post(request)).game, reunited.game);
    view = await resumeRecoveredPlay(p, room.api, p.host, p.guest);
    const divided = await room.act(view, split(first, 2));
    assert.deepEqual(family(divided).map(g => g.counter.part.index), [1, 3, 4]);
    await advance(p, room, s => s.phase === "end");
    const replay = await room.get("/repeticion");
    const [reunion, splitAgain] = replay.audit.filter(event => event.kind === "organization").slice(-2);
    assert.equal(reunion.to, first);
    assert.equal(reunion.from, secondPart.id);
    for (const [event, live] of [[reunion, reunited], [splitAgain, divided]]) {
      assert.deepEqual(parts(replay.frames[event.frame].flights.filter(g => g.counter.entryId === first)), parts(family(live)));
    }
  }
});

test("T06H recovers v2 birth numbers without changing a legacy reunion survivor", async t => {
  const p = await server(t);
  const room = await p.create("demo");
  let view = await room.act(await room.state(), split(first, 4));
  view = await room.act(view, split(first, 3));
  const [, secondPart, thirdPart] = family(view);
  await room.act(view, merge(first, secondPart.id));
  await p.stop();
  const saved = room.read();
  assert.equal(saved.saveVersion, 2);
  const event = saved.state.audit.at(-1);
  assert.equal(event.to, first);
  // Encode the historical target-survives merge in the v2 ledger.
  const [before, after] = saved.history.slice(-2);
  const child = before.flights.find(g => g.id === secondPart.id);
  const survivor = { id: child.id, name: child.name, lineage: child.lineage };
  const merged = { ...saved.state.flights[first], ...survivor };
  delete saved.state.flights[first];
  saved.state.flights = Object.fromEntries(before.flights.filter(g => g.id !== first).map(g =>
    [g.id, g.id === child.id ? merged : saved.state.flights[g.id]]));
  const finalFrame = new Map(after.flights.map(g => [g.id, g]));
  after.flights = Object.values(saved.state.flights).map(g =>
    g.id === child.id ? { ...finalFrame.get(first), ...survivor } : finalFrame.get(g.id));
  event.from = first;
  event.to = child.id;
  fs.writeFileSync(room.file, v8.serialize(saved));
  await p.restart();
  view = await room.state();
  assert.deepEqual(family(view).map(g => [g.id, g.counter.part.index, g.count]), [
    [secondPart.id, 1, 10], [thirdPart.id, 3, 3]
  ]);
  view = await room.act(view, merge(secondPart.id, thirdPart.id));
  assert.equal(family(view)[0].id, secondPart.id);
  const splitAgain = await room.act(view, split(secondPart.id, 3));
  assert.deepEqual(family(splitAgain).map(g => g.counter.part.index), [1, 4]);
  await p.restart();
  assert.deepEqual((await room.state()).game, splitAgain.game);
});

test("T06H plays both Yorktown transfers through landing, service, reunion and authorized replay", async t => {
  const p = await server(t);
  const room = await p.create("pvp");
  const guest = await room.join(await room.state());
  const opening = await room.state();
  const divided = await room.act(opening, split(first, 6));
  const child = family(divided)[1].id;
  const redistributed = await room.act(divided, reorganize(first, child, 1));
  assert.deepEqual(parts(family(redistributed)), [
    [first, 6, 6, 1, 2, "yorktown", "yorktown"], [child, 7, 7, 2, 2, "yorktown", "yorktown"]
  ]);
  await room.act(redistributed, { kind: "ready" });
  await room.act(guest, { kind: "ready" }, 200, p.guest);
  let view = await room.state();
  assert.ok(choices(view, child).assignments.includes("midway"));
  for (const id of ["akagi", "yorktown", "tone", "missing", "__proto__"]) {
    view = await room.act(view, reassign(child, id), 422);
  }
  view = await room.act(view, reassign(child));
  assert.equal(view.game.flights[child].counter.assignmentId, "yorktown");
  assert.equal(view.game.flights[child].order.target, "midway");
  assert.equal(choices(view, child), undefined);
  view = await room.act(view, merge(first, child), 422);
  view = await room.act(view, { kind: "cancel", ids: [child] });
  assert.equal(view.game.flights[child].transferDestination, null);
  const request = order(view, reassign(child));
  view = await room.post(request);
  await p.restart();
  view = await room.post(request);
  assert.equal(view.game.flights[child].home, "yorktown");
  assert.equal(view.game.flights[child].transferDestination, "midway");
  await room.get("/repeticion", p.guest, 403);
  const arrived = await advance(p, room, s => s.flights[child].home === "midway");
  assert.equal(arrived.game.flights[child].state, "service");
  assert.equal(choices(arrived, child), undefined);
  assert.equal(arrived.game.flights[child].counter.assignmentId, "midway");
  assert.equal(arrived.game.flights[first].counter.assignmentId, "yorktown");
  assert.equal(arrived.game.flights[child].counter.affiliation, "us-navy-air");
  view = await advance(p, room, s => s.flights[child].state === "ready");
  assert.deepEqual(choices(view, child).targets.merge, []);
  view = await room.act(view, merge(first, child), 422);
  view = await room.act(view, reorganize(first, child, 1), 422);
  view = await room.act(view, reassign(first));
  const both = await advance(p, room, s => s.flights[first].home === "midway" && s.flights[first].state === "ready");
  const join = order(both, merge(first, child));
  const reunited = await room.post(join);
  assert.deepEqual(parts(family(reunited)), [[first, 13, 13, undefined, undefined, "yorktown", "midway"]]);
  assert.equal(reunited.game.flights[child], undefined);
  assert.deepEqual(reunited.game.flights[second], opening.game.flights[second]);
  await p.restart();
  assert.deepEqual((await room.post(join)).game, reunited.game);
  const end = await advance(p, room, s => s.phase === "end");
  assert.deepEqual(end.game.organization.units, []);
  await room.act(end, split(first, 1), 422);
  await room.get("/repeticion", p.outsider, 401);
  const replay = await room.get("/repeticion");
  assert.equal(replay.historyVersion, 2);
  const lineage = frame => frame.flights.filter(g => g.counter.entryId === first);
  const events = replay.audit.filter(event => event.kind === "organization");
  assert.deepEqual(events.map(event => event.action), ["split", "reorganize", "reassign", "reassign", "reassign", "merge"]);
  assert.equal(events[0].childId, child);
  for (const [frame, live] of [[0, opening], [events[0].frame, divided], [events[1].frame, redistributed],
    [events[3].frame, redistributed], [events.at(-1).frame, reunited]]) {
    assert.deepEqual(parts(lineage(replay.frames[frame])), parts(family(live)));
  }
  const landing = replay.frames.find(frame => lineage(frame).some(g => g.counter.assignmentId === "midway"));
  assert.equal(landing.time, arrived.game.time);
  assert.deepEqual(parts(lineage(landing)), parts(family(arrived)));
  assert.equal(replay.frames.at(-1).time, engine.LIMIT);
  assert.ok(replay.frames.every(frame => lineage(frame).reduce((sum, g) => sum + g.initial, 0) === 13));
  assert.ok(!JSON.stringify(replay).includes(request.id));
  await p.restart();
  assert.deepEqual(await room.get("/repeticion", p.guest), replay);
  p.store.accounts[p.hostId].subscriptions[midway].status = "revoked";
  p.saveStore();
  await room.get("/repeticion", p.host, 403);
  await room.get("/repeticion", p.guest, 403);
});

test("T06H preserves unsupported or inconsistent saves byte for byte, including expired ones", async t => {
  const p = await server(t);
  const room = await p.create();
  const view = await room.act(await room.state(), split(first, 6));
  const child = family(view)[1].id;
  await p.stop();
  const original = room.bytes();
  for (const mutate of [
    r => { r.organization = false; }, r => { r.saveVersion = 1; }, r => { r.historyVersion++; },
    r => { r.definition.sha256 = "0".repeat(64); }, r => { r.state.flights[child].count++; },
    r => { r.state.flights[child].lineage.entryId = second; }, r => { r.state.flights[child].origin = "hornet"; },
    r => { r.state.flights[child].side = "jp"; }, r => { r.history[1].flights.find(g => g.id === child).initial++; },
    r => { r.state.audit[0].count++; }, r => { r.seats.us.organization.clear(); }
  ]) {
    const bad = v8.deserialize(original);
    mutate(bad);
    bad.activeAt = bad.lastOrganizationAt = 0;
    const bytes = v8.serialize(bad);
    fs.writeFileSync(room.file, bytes);
    await p.restart();
    assert.equal((await room.state(p.host, 409)).error, "incompatible_room");
    await room.state(p.outsider, 404);
    await p.stop();
    assert.deepEqual(room.bytes(), bytes);
  }
  fs.writeFileSync(room.file, original);
  await p.restart();
  assert.deepEqual((await room.state()).game, view.game);
});

test("T06H never publishes a failed write and retries the same request only once", async t => {
  const p = await server(t);
  const room = await p.create();
  const view = await room.state();
  const request = order(view, split(first, 2));
  const before = room.bytes();
  const obstruction = room.file + ".tmp";
  fs.mkdirSync(obstruction);
  await room.post(request, 500);
  assert.deepEqual(room.bytes(), before);
  assert.deepEqual(withoutReadTime(await room.state()), withoutReadTime(view));
  fs.rmdirSync(obstruction);
  const accepted = await room.post(request);
  assert.deepEqual(family(accepted).map(g => g.count), [11, 2]);
  const reordered = { count: 2, from: first, action: "split", kind: "organization" };
  assert.deepEqual(withoutReadTime(await room.post({ ...request, cmd: reordered })), withoutReadTime(accepted));
  assert.equal(room.read().history.length, 2);
});

test("T06H keeps native recovery groups outside player numbering and preserves losses", async t => {
  const p = await server(t);
  const room = await p.create("pvp");
  const guest = await room.join(await room.state());
  const divided = await room.act(await room.state(), split(first, 6));
  const child = family(divided)[1].id;
  await room.act(divided, { kind: "ready" });
  await room.act(guest, { kind: "ready" }, 200, p.guest);
  await p.stop();
  const saved = room.read();
  pilot.recover(context, saved, room.id, true);
  const { state } = saved;
  // As in the native diversion test, inject two landed elements to exercise
  // a case single-element fighter missions do not normally produce.
  const source = state.flights[child];
  source.state = "air";
  source.elements = ["yorktown", "enterprise"].map((landing, index) => ({
    landing, count: index ? 2 : 4, status: "landed", serviceRemaining: 25, landedAt: state.time,
    ...(engine.draftMissions ? { ammo: engine.fighterAmmo } : {})
  }));
  engine.tick(state);
  capture(saved);
  const detached = Object.values(state.flights).find(g => g.name.diverted);
  assert.ok(detached);
  assert.equal(detached.initial, 2);
  while (source.state !== "ready") engine.tick(state);
  state.flights[first].count -= 2;
  capture(saved);
  ops.persist(saved, p.saves, fs, v8, path);
  await p.restart();
  let view = await resumeRecoveredPlay(p, room.api, p.host, p.guest);
  assert.equal(view.game.flights[detached.id].counter.entryId, first);
  assert.equal(view.game.flights[detached.id].base, "enterprise");
  assert.equal(view.game.flights[detached.id].counter.assignmentId, engine.draftMissions ? "yorktown" : "enterprise");
  assert.equal(view.game.flights[detached.id].counter.part, undefined);
  assert.equal(view.game.flights[child].counter.part.total, 2);
  assert.equal(choices(view, detached.id), undefined);
  assert.deepEqual(choices(view, first).targets.merge, [child]);
  view = await room.act(view, split(detached.id, 1), 422);
  view = await room.act(view, merge(first, detached.id), 422);
  view = await room.act(view, reorganize(first, child, 5), 422);
  view = await room.act(view, reorganize(first, child, 2));
  assert.equal(view.game.flights[first].initial, 5);
  assert.equal(view.game.flights[first].count, 3);
  view = await room.act(view, merge(first, child));
  assert.equal(view.game.flights[first].counter.part, undefined);
  assert.equal(view.game.flights[first].count, 9);
  assert.equal(view.game.flights[first].initial, 11);
  assert.equal(family(view).reduce((sum, g) => sum + g.initial, 0), 13);
  assert.equal(family(view).reduce((sum, g) => sum + g.count, 0), 11);
  await p.restart();
  assert.deepEqual((await room.state()).game, view.game);
});
