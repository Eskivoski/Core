"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const pilot = require("../server/rooms/midway-organization.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library, temporary, midway } = require("./scenario-fixture.cjs");

const current = createCatalog({ library }).main.current;
const acceptance = current.format.metadata.scenario.rulesVersion === 4 ? test : test.skip;

function roomFor(context, mode, hostSide, organized = false) {
  const { engine, format } = context;
  const state = engine.create({ human: hostSide, computerSide: mode === "pvp" ? null : engine.other(hostSide),
    demo: mode === "demo" });
  state.randomState = 1942;
  const room = { ...format.metadata, mode, hostSide, seats: { [hostSide]: { revision: 1, recent: [] } },
    id: "1".repeat(24), activeAt: 1, state, history: [] };
  if (mode === "pvp") room.seats[engine.other(hostSide)] = { revision: 1, recent: [] };
  const capture = serverOperations().capture(() => context);
  if (organized) pilot.configure({ MIDWAY_PILOT_ORGANIZATION: "1" },
    { host: "127.0.0.1" }).initialize(context, room, capture);
  assert.ok(engine.start(state));
  capture(room);
  return room;
}

function saved(room) {
  const { rng, ...state } = room.state;
  return structuredClone({ ...room, state });
}

acceptance("both catalog directions retain standard and organized rooms across restart", t => {
  if (!process.env.MIDWAY_E01_DIR) return t.skip("Set MIDWAY_E01_DIR to Library c0cb026");
  const file = path.join(temporary(t), "catalog.json");
  function catalog(libraryDir, previous) {
    fs.writeFileSync(file, JSON.stringify([{ id: midway, launchBase: "./", libraryDir, previousLibraries: [previous] }]));
    return createCatalog({ file });
  }
  const old = path.resolve(process.env.MIDWAY_E01_DIR);
  const catalogs = [catalog(old, library), catalog(library, old)];
  assert.equal(catalogs[0].main.current.format.metadata.definition.sha256,
    "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
  for (const { main: { current: context } } of catalogs) for (const organized of [false, true]) {
    const room = roomFor(context, "ai", "us", organized);
    assert.equal(room.saveVersion, organized ? 2 : 1);
    for (let i = 0; i < 32; i++) context.engine.tick(room.state);
    const copies = catalogs.map(c => {
      const copy = saved(room);
      if (organized) pilot.recover(c.context(copy), copy, copy.id, true);
      else c.recover(copy, copy.id);
      assert.deepEqual(copy.scenario, room.scenario);
      return [copy, c.context(copy).engine];
    });
    for (const [copy, engine] of [...copies, [room, context.engine]]) {
      for (let i = 0; i < 80; i++) engine.tick(copy.state);
    }
    for (const [copy] of copies) assert.deepEqual(saved(copy).state, saved(room).state);
  }
});

function strike() {
  const room = roomFor(current, "pvp", "jp");
  const s = room.state;
  const request = { ids: ["akagi-val-1", "kaga-val-1"], target: "midway",
    point: { x: 85, y: 112 }, route: [], fallback: "proceed" };
  assert.ok(current.engine.scheduleCoordinated(s, "jp", request));
  assert.equal(current.engine.scheduleCoordinated(s, "jp", request), false);
  return room;
}

function advance(s, until) {
  while (s.time < until && s.phase === "play") current.engine.tick(s);
  assert.equal(s.time, until);
}

acceptance("a scheduled strike survives restart and resolves once with identical orders", () => {
  const room = strike();
  const plan = room.state.coordinated[0];
  advance(room.state, plan.meetAt - 1);
  const copy = saved(room);
  current.format.recover(copy, copy.id);
  for (const { state } of [copy, room]) {
    advance(state, plan.deadline + 1);
    assert.equal(state.coordinated.length, 0);
    assert.equal(state.audit.filter(a => a.kind === "coordination").length, 1);
  }
  assert.deepEqual(saved(copy).state, saved(room).state);
});

for (const choice of ["cancel", "wait", "proceed", "timeout"]) {
  acceptance("incomplete PvP strike after deck closure — " + choice, () => {
    const { state: s } = strike();
    const plan = s.coordinated[0];
    const end = plan.deadline;
    s.bases.kaga.disabledUntil = end + 20;
    advance(s, end - .25);
    assert.equal(current.engine.coordinatedMembers(s, plan).present.length, 1);
    if (choice !== "timeout") assert.ok(current.engine.resolveCoordination(s, plan, choice));
    if (choice === "wait") assert.equal(plan.deadline, end + 5);
    advance(s, plan.deadline + 1);
    assert.equal(s.coordinated.length, 0);
    assert.equal(current.engine.resolveCoordination(s, plan, "proceed"), false);
    const final = s.audit.filter(a => a.kind === "coordination" && a.decision !== "wait");
    assert.equal(final.length, 1);
    assert.equal(final[0].decision, choice === "cancel" ? "cancel" : "proceed");
    assert.equal(final[0].launched.length, choice === "cancel" ? 0 : 1);
  });
}

acceptance("two HTTP seats keep the strike private and retry the same receipt", async t => {
  if (!process.env.MIDWAY_E01_DIR) return t.skip("Supply the E01 synthetic fixture template");
  const { randomUUID } = require("node:crypto");
  const server = await require("./scenario-fixture.cjs").fixture(t);
  const jp = await server.login("host"), us = await server.login("one");
  const { data: { id } } = await server.request("/pilot/api/partidas", jp,
    { scenarioId: midway, mode: "pvp", side: "jp", speed: .5 }, 201);
  const api = "/pilot/api/partida/" + id;
  const read = async seat => (await server.request(api + "/estado", seat)).data;
  const submit = async (seat, cmd) => {
    const { epoch, revision } = await read(seat);
    const input = { id: randomUUID(), epoch, revision, cmd };
    await server.request(api + "/orden", seat, input);
    return input;
  };
  await server.request(api + "/entrar", us, { invite: (await read(jp)).invite });
  await submit(jp, { kind: "ready" });
  await submit(us, { kind: "ready" });
  const request = { kind: "coordinate", ids: ["akagi-val-1", "kaga-val-1"], target: "midway",
    point: { x: 85, y: 112 }, route: [], fallback: "proceed" };
  const estimate = current.engine.coordinatedForecast((await read(jp)).game, "jp", request);
  assert.ok(estimate.valid);
  const input = await submit(jp, { ...request, meetAt: estimate.meetAt, deadline: estimate.deadline,
    launches: estimate.rows.map(r => r.launchAt) });
  await server.request(api + "/orden", jp, input);
  async function check() {
    const owner = await read(jp), rival = await read(us);
    assert.equal(owner.game.coordinated.length, 1);
    assert.deepEqual(rival.game.coordinated, []);
    assert.ok(!JSON.stringify(rival.game).includes("akagi-val-1"));
    assert.ok(!JSON.stringify(rival.game).includes("coordOrdered"));
    return owner.game.coordinated[0];
  }
  const plan = await check();
  await server.stop();
  await server.start();
  assert.deepEqual(await check(), plan);
});

acceptance("an expired naval target cancels without launching a duplicate strike", () => {
  const { state: s } = roomFor(current, "pvp", "jp");
  const ship = s.bases.yorktown;
  s.intel.jp.yorktown = { id: ship.id, kind: "naval", live: true, seen: 0, pos: { x: 120, y: 112 },
    velocity: { x: 0, y: 0 }, label: ship.name, unitType: "carrier", source: "visual" };
  assert.ok(current.engine.scheduleCoordinated(s, "jp", { ids: ["akagi-val-1", "kaga-val-1"],
    point: { x: 85, y: 112 }, target: ship.id, route: [], fallback: "proceed" }));
  delete s.intel.jp.yorktown;
  advance(s, 1);
  assert.deepEqual(s.coordinated, []);
  assert.deepEqual(s.audit.filter(a => a.kind === "coordination").map(a => a.decision), ["cancel"]);
});

acceptance("the forecast rejects a detour without return fuel", () => {
  const { state: s } = roomFor(current, "pvp", "jp");
  const request = { ids: ["akagi-val-1", "kaga-val-1"], point: { x: 85, y: 112 },
    target: "midway", route: [{ x: 370, y: 270 }], fallback: "proceed" };
  const result = current.engine.coordinatedForecast(s, "jp", request);
  assert.ok(result.rows.every(row => row.reason === "coordFuel"));
  assert.equal(current.engine.scheduleCoordinated(s, "jp", request), false);
  assert.ok(request.ids.every(id => !s.flights[id].order));
});
