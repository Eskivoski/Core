"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { runInNewContext } = require("node:vm");
const { fixture, library, midway } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { openRoom } = require("./fixtures/g01/midway.cjs");

const handle = /^c-[a-f0-9]{32}$/;
const sides = ["us", "jp"];
const definition = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279";
const script = fs.readFileSync(require.resolve("../interface/web/game.js"), "utf8")
  .split("(function mountLegacyBoard()")[0];
const project = runInNewContext(script + "\nprojectMidwayBoard", { structuredClone });
const envelope = ({ epoch, revision }, cmd) => ({ epoch, revision, cmd, id: randomUUID() });

function freeze(object) {
  if (object && typeof object === "object" && !Object.isFrozen(object)) {
    Object.freeze(object);
    for (const value of Object.values(object)) freeze(value);
  }
  return object;
}

// A read-only consumer fixture, independent of both renderers and the preview
// library. Render a chart, roster, clock, reports and result from JSON alone.
function renderFixture(model) {
  const { side, phase, map, clock, contacts, bases, flights, events, results } = model;
  const roster = Object.values(flights);
  const positions = [...Object.values(bases), ...contacts, ...roster.flatMap(g =>
    g.elements.filter(e => e.status === "air"))];
  const chart = '<svg viewBox="0 0 ' + map.width + " " + map.height + '">' +
    positions.map(({ pos }) => '<circle cx="' + pos.x + '" cy="' + pos.y + '" r="1"/>').join("") + "</svg>";
  return [side, phase, clock.time + "/" + clock.limitMinutes, chart,
    roster.map(g => g.id + "=" + g.count).join(" "),
    events.map(e => e.time + " " + e.key).join(" "), results?.winner ?? ""].join("\n");
}

// Opt-in handoff of detached, disposable seat models to the browser comparison.
function recordFixture(model) {
  const dir = process.env.M07_BOARD_FIXTURES;
  if (dir) fs.writeFileSync(path.join(dir, [model.mode, model.side, model.phase].join("-") + ".json"),
    JSON.stringify(model), { flag: "wx" });
}

function compareSeats(pair, phase) {
  const [us, jp] = pair;
  assert.notEqual(us.epoch, jp.epoch);
  assert.equal(us.roomId, jp.roomId);
  assert.equal(us.game.time, jp.game.time);
  assert.deepEqual(us.game.results, jp.game.results);
  assert.deepEqual(us.ready, jp.ready);
  for (const [i, snapshot] of pair.entries()) {
    const { game, board } = freeze(snapshot);
    const side = sides[i], opponent = sides[1 - i];
    assert.equal(snapshot.definition.sha256, definition);
    assert.deepEqual(snapshot.scenario, { id: midway, version: 4, rulesVersion: 3, ruleset: "aeronaval.midway" });
    assert.equal(game.human, side);
    assert.equal(game.phase, phase);
    assert.deepEqual(Object.keys(game.events), [side]);
    assert.deepEqual(Object.keys(game.intel), [side]);
    assert.equal(game.results !== null, phase === "end");
    if (phase !== "end") assert.deepEqual(game.replayLosses, []);
    assert.deepEqual(board.speeds, []);
    assert.equal(board.scale, 3);
    assert.equal(board.capabilities.coordination, false);
    assert.doesNotMatch(JSON.stringify(snapshot),
      /"(randomState|rng|history|audit|reports|computerSide|engagements|seats|secret|players|coordinated|nextAI|airWaves|frames)":/);
    const ownFlights = Object.values(game.flights);
    const encoded = JSON.stringify(game);
    assert.ok(ownFlights.length && ownFlights.every(g => g.side === side));
    for (const id of Object.keys(pair[1 - i].game.flights)) {
      assert.ok(!encoded.includes('"' + id + '"'), "No opponent group ID " + id);
    }
    const carrier = game.bases[i ? "akagi" : "enterprise"];
    assert.equal(carrier.counter.profile.face, "#f2ecdc");
    assert.equal(ownFlights[0].counter.profile.face, i ? "#123d38" : "#102e48");
    for (const base of Object.values(game.bases)) {
      if (base.side === opponent) {
        assert.equal(base.id, "midway");
        assert.deepEqual(Object.keys(base).sort(), ["hp", "id", "island", "kind", "name", "pos", "route", "side"]);
        assert.deepEqual(base.route, []);
      }
    }
    for (const [id, contact] of Object.entries(game.intel[side])) {
      assert.match(id, handle);
      assert.equal(contact.id, id);
      if (contact.airGroup) assert.match(contact.airGroup, handle);
      assert.equal(contact.route, undefined);
      assert.equal(contact.order, undefined);
    }
    const model = project(snapshot);
    assert.deepEqual(model, project(snapshot));
    recordFixture(model);
    assert.deepEqual(model.events, game.events[side]);
    assert.deepEqual(model.contacts.map(c => c.id), board.visibleContacts);
    for (const field of ["invite", "playSession", "invitationQuota", "replayLosses", "game", "intel", "accepted"]) {
      assert.ok(!Object.hasOwn(model, field));
    }
    const output = runInNewContext("Math.random = undefined;\n(" + renderFixture + ")(model)",
      { model: freeze(JSON.parse(JSON.stringify(model))) });
    assert.ok(output.startsWith(side + "\n" + phase + "\n" + game.time + "/420\n<svg"));
    assert.doesNotMatch(output, /NaN|undefined/);
    assert.ok(output.includes(i ? "tone-e13a-2=" : "midway-pby-1="));
    if (phase === "end") assert.ok(output.endsWith(game.results.winner));
  }
}

async function publicPreviews(server) {
  const sources = await Promise.all(["midway-configuration", "flight-operations", "aeronaval-engine", "engine"]
    .map(name => server.request("/pilot/" + name + ".js").then(r => r.data)));
  const api = runInNewContext("Math.random = undefined;\n" + sources.join("\n") + "\nMidway");
  for (const key of ["create", "start", "order", "tick", "score", "attachRandom"]) assert.equal(api[key], undefined);
  return api.previewBoard;
}

test("Two real seats recover across epochs and render private 4/3 setup, live contacts and end without a simulation", async t => {
  const server = await fixture(t);
  const us = await server.login("host"), jp = await server.login("one");
  const { data: { id } } = await server.request("/pilot/api/partidas", us,
    { scenarioId: midway, mode: "pvp", side: "us", speed: .5 }, 201);
  const api = "/pilot/api/partida/" + id;
  const state = cookie => server.request(api + "/estado", cookie).then(r => r.data);
  const seats = () => Promise.all([state(us), state(jp)]);
  const post = (cookie, body, status = 200) => server.request(api + "/orden", cookie, body, status).then(r => r.data);
  const invite = (await state(us)).invite;
  assert.ok(invite);
  await server.request(api + "/entrar", jp, { invite });
  const preview = await publicPreviews(server);
  const setup = await seats();
  compareSeats(setup, "setup");
  assert.equal(setup[1].invite, null);
  const aim = { x: 120, y: 80 };
  const patrol = { kind: "patrolSetup", id: "midway-pby-1", field: "heading", pos: aim };
  const bearing = preview(setup[0].game, freeze(patrol));
  assert.ok(Number.isFinite(bearing.heading) && bearing.fuel > 0);
  assert.equal(preview(setup[1].game, patrol), null);
  const scout = preview(setup[1].game, { kind: "order", id: "tone-e13a-2",
    order: { kind: "search", route: [aim] } });
  assert.ok(scout.tracks.length);

  const ready = envelope(setup[0], { kind: "ready" });
  const first = await post(us, ready);
  const duplicate = await post(us, ready);
  assert.equal(first.revision, setup[0].revision + 1);
  assert.equal(duplicate.revision, first.revision);
  assert.equal(duplicate.version, first.version);
  assert.equal(duplicate.ready.us, true);
  const stale = await post(us, envelope(setup[0], ready.cmd), 409);
  assert.equal(stale.revision, first.revision);
  assert.equal(stale.ready.us, true);
  const opened = await post(jp, envelope(setup[1], ready.cmd));
  assert.equal(opened.game.phase, "play");
  assert.equal(opened.game.flights["tone-e13a-2"].firstLaunchAt, 30);
  await server.request(api + "/repeticion", us, undefined, 403);

  // Only the stopped writer's disposable binary enters the server simulation.
  // Use the real clock steps and frame sampling, including across restart.
  const catalog = createCatalog({ library });
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  const file = path.join(server.saves, id + ".bin");
  async function advance(until) {
    await server.stop();
    const room = v8.deserialize(fs.readFileSync(file));
    catalog.recover(room, id);
    const { engine } = catalog.context(room);
    if (!room.state.time) room.state.randomState = 1642;
    while (room.state.phase === "play" && room.state.time < until) {
      engine.tick(room.state);
      room.version++;
      if (room.state.time % 1 === 0 || room.state.phase === "end") capture(room);
    }
    ops.persist(room, server.saves, fs, v8, path);
    await server.start();
    const snapshots = await seats();
    for (const [i, side] of sides.entries()) {
      const { game } = snapshots[i];
      // Check the intended audience and observations against the writer,
      // independently of the shape of the two HTTP envelopes.
      assert.deepEqual(game.events[side], JSON.parse(JSON.stringify(room.state.events[side])));
      const own = units => Object.values(units).filter(u => u.side === side).map(u => u.id);
      assert.deepEqual(own(game.flights), own(room.state.flights));
      assert.deepEqual(own(game.bases), own(room.state.bases));
      const observed = engine.visibleContacts(Object.values(room.state.intel[side]), room.state.time);
      const fixes = contacts => contacts.map(({ pos, kind, seen, live }) => ({ pos, kind, seen, live }));
      assert.deepEqual(fixes(project(snapshots[i]).contacts), fixes(observed));
    }
    return snapshots;
  }

  const live = await advance(46.5);
  compareSeats(live, "play");
  const [american, japanese] = live;
  assert.equal(american.game.time, 46.5);
  assert.equal(american.waitingForResume, true);
  assert.notEqual(american.epoch, first.epoch);
  const conflict = await post(us, envelope(first, { kind: "pause", paused: true }), 409);
  assert.equal(conflict.epoch, american.epoch);
  assert.equal(conflict.pauseVote, null);
  const vote = paused => ({ kind: "pause", paused });
  await post(us, envelope(conflict, vote(true)));
  const resumed = await post(jp, envelope(japanese, vote(true)));
  assert.equal(resumed.paused, false);
  await post(jp, envelope(resumed, vote(false)));
  const stable = await post(us, envelope(await state(us), vote(false)));
  assert.equal(stable.pauseReason, "agreed");
  const track = project(stable).contacts.find(c => c.kind === "naval" && c.live);
  const other = project(japanese).contacts.find(c => c.kind === "air");
  assert.ok(track && other);
  const strike = target => ({ kind: "order", ids: ["enterprise-sbd-1", "akagi-val-1"],
    order: { kind: "attack", target } });
  for (const target of ["tone", other.id]) {
    const invalid = envelope(await state(us), strike(target));
    const rejected = await post(us, invalid, 422);
    const again = await post(us, invalid, 422);
    assert.equal(again.revision, invalid.revision + 1);
    assert.equal(rejected.revision, again.revision);
    assert.equal(again.accepted, undefined); // Rejected before reaching group selection.
  }
  const attack = envelope(await state(us), strike(track.id));
  const result = await post(us, attack);
  assert.deepEqual(result.accepted, ["enterprise-sbd-1"]);
  assert.equal(result.game.flights["enterprise-sbd-1"].order.target, track.id);
  assert.deepEqual((await post(us, attack)).accepted, result.accepted);
  assert.ok(!JSON.stringify(await state(jp)).includes(track.id));
  const course = freeze({ kind: "course", ids: ["akagi"], route: [aim] });
  assert.deepEqual(structuredClone(preview(japanese.game, course).courses[0].route), [aim]);
  assert.equal(preview(american.game, course), null);
  const flight = freeze({ kind: "order", id: "enterprise-sbd-1", order: attack.cmd.order });
  const estimate = preview(american.game, flight);
  assert.ok(estimate.eta > 0 && estimate.fuelCost > 0);
  assert.deepEqual(preview(american.game, flight), estimate);
  assert.equal(preview(american.game, { kind: "coordinate" }), null);

  const end = await advance(420);
  compareSeats(end, "end");
  const replay = cookie => server.request(api + "/repeticion", cookie).then(r => r.data);
  const [a, b] = await Promise.all([replay(us), replay(jp)]);
  assert.deepEqual(a, b);
  assert.equal(a.frames.length, 421);
  assert.equal(a.definition.sha256, definition);
  assert.equal(preview(end[1].game, course), null);
});

test("The board port retries a frozen intent, distinguishes receipts and drops late replies from a retired epoch", async t => {
  const server = await fixture(t);
  const cookie = await server.login("host");
  const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
    { scenarioId: midway, mode: "ai", side: "jp", speed: 1 }, 201);
  const api = "/pilot/api/partida/" + id;
  const { data: initial } = await server.request(api + "/estado", cookie);
  const received = [], sent = [], timers = [], closed = [];
  let respond = async (url, opts) => fetch(server.origin + url, { ...opts, headers: { ...opts.headers, cookie } });
  const create = runInNewContext(script + "\ncreateMidwayRoomTransport", {
    crypto: { randomUUID }, AbortSignal, structuredClone,
    setTimeout: fn => timers.push(fn),
    fetch(url, opts) {
      if (opts.body) sent.push(JSON.parse(opts.body));
      return respond(url, opts);
    }
  });
  const transport = create({ basePath: "/pilot", roomId: id, boundRoomId: id, identity: initial,
    preview: await publicPreviews(server) }, {
    snapshot() {}, boardSnapshot: (model, change) => received.push({ model, change }),
    commandStarted() {}, commandFinished() {}, chatReady() {}, chatMessage() {},
    closed: reason => closed.push(reason)
  });
  const { board } = transport;
  const current = () => received.at(-1).model;
  const poll = () => timers.shift()();
  await transport.enterBoard(initial);
  assert.deepEqual(Object.keys(board).sort(), ["command", "preview", "sendChat"]);
  assert.deepEqual(current().clock.speeds, [.5, 1, 2, 4]);
  for (const kind of ["coordinate", "coordDecision", "taskForce", "organization", "load", "tick"]) {
    assert.equal((await board.command(current(), { kind })).status, "unavailable");
  }
  assert.equal(sent.length, 0);
  const start = current();
  const actual = respond;
  const intent = { kind: "ready" };
  respond = async (...args) => {
    const reply = await actual(...args);
    assert.equal(reply.status, 200);
    intent.kind = "pause";
    respond = actual;
    throw new Error("Response lost after commit");
  };
  const receipt = await board.command(start, intent);
  assert.equal(receipt.status, "accepted");
  assert.equal(receipt.id, sent[0].id);
  assert.equal(sent[0].cmd.kind, "ready");
  assert.deepEqual(sent[0], sent[1]);
  assert.equal(current().revision, start.revision + 1);
  assert.equal(current().phase, "play");
  assert.equal((await board.command(start, intent)).status, "conflict");
  assert.equal(sent.length, 2);
  const partial = await board.command(current(), { kind: "flightProfile", ids: ["akagi-zero-1", "unknown"], level: 2 });
  assert.deepEqual(partial.accepted, ["akagi-zero-1"]);
  assert.equal(partial.status, "accepted");
  assert.equal((await board.command(current(), { kind: "cancel", ids: [] })).status, "rejected");
  assert.ok(!JSON.stringify(received).includes(receipt.id));
  const draft = { kind: "course", ids: ["akagi"], route: [{ x: 120, y: 120 }] };
  board.preview(draft).courses[0].route[0].x = -1;
  assert.equal(board.preview(draft).courses[0].route[0].x, 120);
  assert.deepEqual(current().bases.akagi.route, []);

  // A concurrent client advances the same seat. No automatic rebase on 409.
  await server.request(api + "/orden", cookie, envelope(current(), { kind: "speed", speed: 4 }));
  const before = sent.length;
  assert.equal((await board.command(current(), draft)).status, "conflict");
  assert.equal(sent.length, before + 1);
  assert.equal(current().clock.speed, 4);
  const late = Promise.withResolvers();
  respond = () => late.promise;
  const inFlight = board.command(current(), draft);
  assert.equal((await board.command(current(), draft)).status, "blocked");
  const later = { ...initial, version: 0, epoch: "next" };
  respond = async () => Response.json(later);
  await poll();
  assert.equal(received.at(-1).change.newEpoch, true);
  const count = received.length;
  late.resolve(Response.json({ ...initial, version: 1000 }));
  assert.equal((await inFlight).status, "conflict");
  assert.equal(current().epoch, "next");
  assert.equal(received.length, count);
  respond = async () => { throw new Error("offline"); };
  assert.equal((await board.command(current(), { kind: "ready" })).status, "unknown");
  assert.deepEqual(sent.at(-1), sent.at(-2));
  respond = async () => Response.json({ ...later, scenario: { ...later.scenario, rulesVersion: 4 } });
  await poll();
  assert.equal(closed.length, 1);
  assert.equal(board.preview(draft), null);
  assert.equal((await board.command(current(), draft)).status, "blocked");
});

test("An eligible E01 room advertises private organization and formations before its first task force", async t => {
  const room = await openRoom(t);
  const before = await room.view(room.us);
  const model = project(before);
  assert.deepEqual(model.capabilities, { organization: true, taskForce: true,
    flightProfile: true, missions: true, coordination: false });
  assert.equal(model.taskForces, undefined);
  const unit = model.organization.units.find(g => g.actions.includes("split"));
  const split = envelope(model, { kind: "organization", action: "split", from: unit.id, count: 1 });
  const send = async (body, status) => (await room.server.request(room.api + "/orden", room.us, body, status)).data;
  const after = await send(split, 200);
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual((await send(split, 200)).game.flights, after.game.flights);
  await send({ ...split, cmd: { ...split.cmd, count: 2 } }, 409);
  const route = [{ x: 152, y: 100 }];
  const formed = await send(envelope(after, { kind: "taskForce", action: "create",
    ids: ["enterprise", "hornet"], route }), 200);
  assert.equal(project(formed).taskForces.length, 1);
  const enemy = project(await room.view(room.jp));
  assert.deepEqual(enemy.taskForces, []);
  assert.ok(enemy.organization.units.every(u => enemy.flights[u.id]));
  assert.ok(!JSON.stringify(enemy).includes(unit.id));
  const priority = await room.act(room.jp, { kind: "launchPriority", id: "akagi-val-1" });
  assert.equal(priority.game.flights["akagi-val-1"].launchPriority, true);
  const ids = ["yorktown-wildcat-1", "yorktown-wildcat-2"];
  const order = await room.act(room.us, { kind: "order", ids, order: { kind: "route", route } });
  assert.deepEqual(order.accepted, ids);
  const preview = await publicPreviews(room.server);
  const estimate = preview(freeze(order.game), { kind: "order", id: ids[0] });
  assert.ok(Number.isFinite(estimate.confirmedRendezvousAt));
  assert.deepEqual(estimate, order.game.flights[ids[0]].routeEstimate);
  const opponent = project(await room.view(room.jp));
  assert.deepEqual(opponent.airWaveRoutes, []);
  assert.ok(!JSON.stringify(opponent).includes("confirmedRendezvousAt"));
});

test("Demo clock and approved colors come from the room and shared scenarios keep their wire shape", async t => {
  const server = await fixture(t);
  const cookie = await server.login("host");
  for (const [scenarioId, base] of [[midway, "/pilot"], ["test-aeronaval", "/pilot/test"]]) {
    const { data: { id } } = await server.request(base + "/api/partidas", cookie,
      { scenarioId, mode: "demo", side: "us", speed: 2 }, 201);
    const { data } = await server.request(base + "/api/partida/" + id + "/estado", cookie);
    if (scenarioId !== midway) {
      assert.equal(data.board, undefined);
      continue;
    }
    const model = project(data);
    recordFixture(model);
    assert.equal(model.clock.limitMinutes, 360);
    assert.equal(model.clock.speed, 2);
    assert.equal(model.bases.yorktown.counter.profile.ink, "#193446");
    assert.equal(model.flights["yorktown-wildcat-1"].counter.profile.ink, "#f0f5f2");
  }
});
