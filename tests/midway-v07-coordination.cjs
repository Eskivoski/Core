"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { library, localServer, midway } = require("./scenario-fixture.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { engine: M } = createMapPreview(library);

const leader = "akagi-val-1", missing = "kaga-val-1";
function draft(s) {
  const { x, y } = s.bases.akagi.pos;
  return { kind: "coordinate", ids: [leader, missing], target: "midway",
    point: { x: x + 12, y }, route: [], fallback: "proceed" };
}

test("the pinned v.07 solo example uses the first common minute and repeated five-minute decisions", t => {
  for (const engine of [reference, M]) {
    const s = engine.create({ human: "jp", computerSide: "us" });
    s.randomState = 1642;
    engine.start(s);
    const request = draft(s);
    const forecast = engine.coordinatedForecast(s, "jp", request);
    assert.ok(forecast.valid);
    assert.deepEqual([forecast.first, forecast.meetAt, forecast.deadline], [22, 22, 27]);
    t.diagnostic(JSON.stringify({ engine: engine === M ? "6/5" : "HTML", forecast }));
    assert.ok(engine.scheduleCoordinated(s, "jp", request));
    engine.cancelOrder(s.flights[missing]);
    const plan = s.coordinated[0];
    for (const deadline of [27, 32, 37]) {
      for (let i = 0; i < 160 && s.time < deadline; i++) engine.tick(s);
      assert.equal(s.time, deadline);
      assert.equal(plan.awaiting, true);
      assert.equal(engine.coordinatedMembers(s, plan).present[0].id, leader);
      assert.ok(engine.resolveCoordination(s, plan, deadline === 37 ? "proceed" : "wait"));
    }
    assert.equal(s.coordinated.length, 0);
    assert.equal(s.flights[leader].order.coordinatedWave, "jp-1");
    assert.equal(s.flights[missing].order, null);
  }
});

async function room(t, mode) {
  let step;
  const server = await localServer(t, {
    serverFile: require.resolve("./fixtures/m07-12-room.cjs"),
    prepare({ root }) {
      step = path.join(root, "ticks");
      const coordination = process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination");
      return { settings: { M07_STEP: step,
        M07_TEST_CLOCK: path.resolve(coordination, "Scenarios/Midway-v07-baseline/server-clock.cjs") } };
    }
  });
  const jp = await server.login("host");
  const { data: { id } } = await server.request("/pilot/api/partidas", jp,
    { scenarioId: midway, mode, side: "jp", speed: 4 }, 201);
  const api = "/pilot/api/partida/" + id;
  const read = (cookie = jp) => server.request(api + "/estado", cookie).then(r => r.data);
  const us = mode === "pvp" && await server.login("one");
  if (us) await server.request(api + "/entrar", us, { invite: (await read()).invite });
  const post = (cookie, body, status = 200) =>
    server.request(api + "/orden", cookie, body, status).then(r => r.data);
  async function send(cookie, cmd, status) {
    const { epoch, revision } = await read(cookie);
    const input = { id: randomUUID(), epoch, revision, cmd };
    const result = await post(cookie, input, status);
    return { input, result };
  }
  await send(jp, { kind: "ready" });
  if (us) await send(us, { kind: "ready" });
  const sources = await Promise.all(["midway-configuration", "flight-operations", "aeronaval-engine", "engine"]
    .map(name => server.request("/pilot/" + name + ".js").then(r => r.data)));
  const client = runInNewContext("Math.random = undefined;\n" + sources.join("\n") + "\nMidway");
  for (const key of ["create", "order", "tick", "scheduleCoordinated", "resolveCoordination", "coordinationStatus"]) {
    assert.equal(client[key], undefined);
  }
  const file = path.join(server.saves, id + ".bin");
  const saved = () => v8.deserialize(fs.readFileSync(file));
  function confirm(game, request) {
    const before = structuredClone(game);
    const forecast = client.previewBoard(game, request);
    assert.ok(forecast?.valid, JSON.stringify(forecast));
    assert.deepEqual(game, before);
    return { ...request, meetAt: forecast.meetAt, deadline: forecast.deadline,
      launches: forecast.rows.map(row => row.launchAt) };
  }
  async function advance(minutes) {
    // At 4x a simulated minute takes fifty 100 ms server intervals.
    fs.writeFileSync(step + ".tmp", String(Math.ceil(minutes * 50) + 1));
    fs.renameSync(step + ".tmp", step);
    for (let attempt = 0; fs.existsSync(step) && attempt < 400; attempt++) await delay(10);
    assert.ok(!fs.existsSync(step), "Server clock did not consume the request");
    return read();
  }
  return { jp, us, post, send, read, saved, confirm, advance, server, api };
}

test("two authenticated seats use private handles, different policies and the same wave number without a pause", async t => {
  const { jp, us, post, send, read, confirm, advance, saved, server, api } = await room(t, "pvp");
  const start = await advance(.25);
  assert.equal(start.scenario.version, 6);
  assert.equal(start.scenario.rulesVersion, 5);
  assert.equal(start.board.capabilities.coordination, true);
  const cmd = confirm(start.game, draft(start.game));
  const [a, b] = cmd.launches;
  for (const edit of [
    { ids: [leader, leader] }, { ids: [leader, "hornet-sbd-1"] }, { launches: [a] },
    { launches: [a, b + .01] }, { launches: [a, cmd.meetAt] }, { launches: [0, b] },
    { launches: [null, b] }, { deadline: 420 }, { meetAt: 2 }, { fallback: "pause" },
    { route: [{ x: 360, y: 210 }], valid: true, margin: 9999 }, { target: "enterprise" }
  ]) {
    const { result } = await send(jp, { ...cmd, ...edit }, 422);
    assert.deepEqual(result.game.coordinated, []);
    assert.equal(result.game.flights[leader].order, null);
  }
  const ordered = await send(jp, cmd);
  const duplicate = await post(jp, ordered.input);
  assert.equal(duplicate.revision, ordered.result.revision);
  assert.deepEqual(duplicate.accepted, cmd.ids);
  const [plan] = duplicate.game.coordinated;
  assert.equal(plan.id, "jp-1");
  assert.equal(plan.fallback, "proceed");
  assert.equal(duplicate.game.flights[leader].order.launchAt, a);
  const rival = await read(us);
  assert.deepEqual(rival.game.coordinated, []);
  assert.doesNotMatch(JSON.stringify(rival), /jp-1|akagi-val|evCoord|launchAt|fallback|deadline|audit/);
  const contact = Object.values(rival.game.intel.us).find(c => c.live && c.kind === "naval");
  assert.match(contact.id, /^c-[0-9a-f]{32}$/);
  const other = confirm(rival.game, { kind: "coordinate", ids: ["enterprise-sbd-1", "hornet-sbd-1"],
    target: contact.id, point: { x: 285, y: 140 }, route: [], fallback: "cancel",
    meetAt: cmd.meetAt + 35, deadline: cmd.deadline + 35 });
  await send(us, { ...other, target: "hiryu" }, 422);
  const { result: opposite } = await send(us, other);
  const [american] = opposite.game.coordinated;
  assert.equal(american.id, "us-1");
  assert.equal(american.target, contact.id);
  assert.equal(opposite.game.flights[other.ids[0]].order.target, contact.id);
  assert.doesNotMatch(JSON.stringify(opposite.game), /hiryu|jp-1|akagi-val/);
  assert.doesNotMatch(JSON.stringify((await read()).game), /us-1|enterprise-sbd/);
  await send(us, { kind: "coordDecision", plan: plan.id, deadline: plan.deadline, decision: "cancel" }, 422);
  await send(jp, { kind: "flightProfile", ids: cmd.ids, maxSpeed: true }, 422);
  await send(jp, { kind: "returnWave", wave: plan.wave }, 422);
  await send(jp, { kind: "order", ids: cmd.ids, order: { kind: "attack", target: "midway" } }, 422);
  await send(jp, { kind: "cancel", ids: [missing] });
  await send(us, { kind: "cancel", ids: [other.ids[1]] });
  const due = await advance(cmd.meetAt - start.game.time);
  assert.ok(due.game.coordinated[0].canWait && due.game.coordinated[0].canProceed);
  const wait = { kind: "coordDecision", plan: plan.id, deadline: plan.deadline, decision: "wait" };
  const once = await send(jp, wait);
  assert.equal((await post(jp, once.input)).revision, once.result.revision);
  await send(jp, wait, 422);
  const timed = await advance(10);
  assert.equal(timed.game.time, plan.deadline + 5);
  assert.equal(timed.paused, false);
  assert.equal(timed.pauseVote, null);
  assert.equal(timed.game.flights[leader].order.coordinatedWave, plan.id);
  assert.deepEqual(timed.game.coordinated, []);
  const opponent = await read(us);
  assert.equal(opponent.game.time, timed.game.time);
  assert.equal(opponent.paused, false);
  assert.equal(opponent.game.coordinated.length, 1);
  assert.doesNotMatch(JSON.stringify(opponent.game), /jp-1|evCoord|akagi-val/);
  await advance(30);
  const end = await read(us);
  assert.equal(end.paused, false);
  assert.deepEqual(end.game.coordinated, []);
  assert.deepEqual(saved().state.audit.filter(a => a.kind === "coordination").map(a => a.decision),
    ["wait", "proceed", "cancel"]);
  await server.request(api + "/repeticion", us, undefined, 403);
});

test("solo deadline and command receipts survive process restarts without repeating a wait or release", async t => {
  const { jp, send, post, read, confirm, advance, saved, server } = await room(t, "ai");
  const { game } = await read();
  const cmd = confirm(game, draft(game));
  await send(jp, cmd);
  await send(jp, { kind: "cancel", ids: [missing] });
  const first = await advance(cmd.deadline + 1);
  assert.equal(first.game.time, cmd.deadline);
  assert.ok(first.paused && first.game.coordinated[0].awaiting);
  assert.equal(first.game.coordinated[0].fallback, undefined);
  assert.equal(saved().clock, 0);
  await server.start();
  assert.deepEqual((await read()).game.coordinated, first.game.coordinated);
  await send(jp, { kind: "pause", paused: true }, 422);
  const wait = { kind: "coordDecision", plan: "jp-1", deadline: cmd.deadline, decision: "wait" };
  const once = await send(jp, wait);
  assert.equal(once.result.paused, false);
  assert.equal(once.result.game.coordinated[0].deadline, cmd.deadline + 5);
  assert.equal((await post(jp, once.input)).revision, once.result.revision);
  const next = await advance(6);
  assert.equal(next.game.time, cmd.deadline + 5);
  assert.equal(next.paused, true);
  await server.start();
  assert.equal((await post(jp, once.input)).revision, next.revision);
  await send(jp, wait, 422);
  const release = { ...wait, deadline: next.game.time, decision: "proceed" };
  const done = await send(jp, release);
  assert.equal(done.result.paused, false);
  assert.deepEqual(done.result.game.coordinated, []);
  await server.start();
  const replay = await post(jp, done.input);
  assert.equal(replay.revision, done.result.revision);
  assert.equal(replay.game.flights[leader].order.coordinatedWave, "jp-1");
  await send(jp, release, 422);
  assert.deepEqual(saved().state.audit.filter(a => a.kind === "coordination").map(a => a.decision), ["wait", "proceed"]);
  assert.equal(saved().state.flights[leader].sorties, 1);
});

// The archived pair is a read-only control. No draft reader enters Core.
if (process.env.M07_ARCHIVES) test("the archived 5/4 buffer and extension differ from the v.07 solo clock", () => {
  const root = process.env.M07_ARCHIVES;
  const old = require(path.resolve(root, "Core5/server/scenario-catalog.cjs"))
    .createCatalog({ library: path.resolve(root, "D5") }).main.current;
  assert.equal(old.format.metadata.definition.sha256,
    "98c732dff8bd0e52d60d2fd17f8c5725afe617f21f6925be8dceeb52e78d6db5");
  for (const engine of [old.engine, reference, M]) {
    const buffered = engine === old.engine;
    const s = engine.create({ human: "jp", computerSide: "us" });
    s.randomState = 1642;
    engine.start(s);
    const request = draft(s);
    const forecast = engine.coordinatedForecast(s, "jp", request);
    assert.deepEqual([forecast.first, forecast.meetAt, forecast.deadline], buffered ? [22, 25, 30] : [22, 22, 27]);
    assert.ok(engine.scheduleCoordinated(s, "jp", request));
    engine.cancelOrder(s.flights[missing]);
    for (let i = 0; i < forecast.deadline * 4; i++) engine.tick(s);
    const [plan] = s.coordinated;
    assert.ok(plan.awaiting);
    // Simulate an overdue decision independently of the paused service clock.
    s.time += .25;
    assert.ok(engine.resolveCoordination(s, plan, "wait"));
    assert.equal(plan.deadline, buffered ? 35 : 32.25);
  }
});

test("simultaneous solo decisions keep the clock stopped until both have been resolved", async t => {
  const { jp, send, read, confirm, advance, server } = await room(t, "ai");
  const { game } = await read();
  const first = confirm(game, draft(game));
  const other = confirm(game, { ...draft(game), ids: ["akagi-val-2", "kaga-val-2"] });
  await send(jp, first);
  await send(jp, other);
  await send(jp, { kind: "cancel", ids: [missing, other.ids[1]] });
  const held = await advance(first.deadline + 1);
  assert.equal(held.game.coordinated.length, 2);
  assert.ok(held.game.coordinated.every(p => p.awaiting));
  const decision = { kind: "coordDecision", plan: "jp-2", deadline: first.deadline, decision: "cancel" };
  const cancel = await send(jp, decision);
  assert.ok(cancel.result.paused);
  assert.deepEqual(cancel.result.game.coordinated.map(p => p.id), ["jp-1"]);
  await server.start();
  const still = await advance(1);
  assert.equal(still.game.time, first.deadline);
  const last = await send(jp, { ...decision, plan: "jp-1", decision: "wait" });
  assert.equal(last.result.paused, false);
  assert.equal((await advance(1)).game.time, first.deadline + 1);
});

test("the capability-gated board transport retries one lost decision response with the same command", async t => {
  const { server, jp, read, saved } = await room(t, "pvp");
  const source = fs.readFileSync(require.resolve("../interface/web/room-transport.js"), "utf8");
  const initial = await read();
  let model;
  const attempts = [];
  const create = runInNewContext(source + "\ncreateMidwayRoomTransport", {
    crypto: { randomUUID }, AbortSignal, structuredClone, setTimeout() {},
    async fetch(url, opts) {
      const response = await fetch(server.origin + url, { ...opts, headers: { ...opts.headers, Cookie: jp } });
      const input = JSON.parse(opts.body);
      if (input.cmd.kind === "coordDecision") {
        attempts.push(input);
        if (attempts.length === 1) {
          await response.json();
          throw new Error("Response lost after commit");
        }
      }
      return response;
    }
  });
  const transport = create({ basePath: "/pilot", roomId: initial.roomId, identity: initial, preview: M.previewBoard }, {
    snapshot() {}, boardSnapshot(value) { model = value; }, commandStarted() {}, commandFinished() {}, chatReady() {}
  });
  await transport.enterBoard(initial);
  const request = draft(initial.game);
  const { board } = transport;
  const { rows, meetAt, deadline } = board.preview(request);
  const scheduled = await board.command(model, { ...request, meetAt, deadline, launches: rows.map(r => r.launchAt) });
  assert.equal(scheduled.status, "accepted");
  assert.deepEqual(model.coordinated.map(p => p.id), ["jp-1"]);
  assert.equal(model.coordinated[0].fallback, "proceed");
  const receipt = await board.command(model, { kind: "coordDecision", plan: "jp-1", deadline, decision: "cancel" });
  assert.equal(receipt.status, "accepted");
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.deepEqual(model.coordinated, []);
  assert.equal(saved().state.audit.filter(a => a.kind === "coordination").length, 1);
  transport.stop();
});

test("the complete wave releases on physical assembly, including deliberately early launch edits", () => {
  for (const early of [false, true]) {
    const times = [];
    for (const engine of [reference, M]) {
      const s = engine.create({ human: "jp", computerSide: "us" });
      s.randomState = 1642;
      engine.start(s);
      const request = draft(s);
      request.ids.push("akagi-zero-1");
      if (early) Object.assign(request, { meetAt: 29, launches: Object.fromEntries(request.ids.map(id => [id, 7])) });
      assert.ok(engine.scheduleCoordinated(s, "jp", request));
      const [plan] = s.coordinated;
      while (s.coordinated.length && s.time < plan.meetAt) engine.tick(s);
      assert.ok(s.time < plan.meetAt);
      assert.ok(request.ids.every(id => s.flights[id].order.coordinatedWave === plan.id));
      times.push(s.time);
    }
    assert.deepEqual(times, early ? [21.25, 21.25] : [21, 21]);
  }
});
