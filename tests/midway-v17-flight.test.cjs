
"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { formationPositions } = require("../engine/modules/aeronaval/formation-route.js");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");
const { copyMidwayContent, fixture, library, midway, temporary } = require("./scenario-fixture.cjs");
const { resumeRecoveredPlay } = require("./fixtures/midway-view.cjs");

const active = createCatalog({ library });
const { engine, format } = active.main.current;
const rules = format.metadata.scenario.rulesVersion;
assert.ok(rules === 2 || rules === 3, "Use the flight or mission definition for this suite");

const near = (actual, expected, tolerance = 1e-8) =>
  assert.ok(Math.abs(actual - expected) < tolerance, actual + " differs from " + expected);
const tickTo = (game, time, model = engine) => {
  while (game.time < time && game.phase === "play") model.tick(game);
  assert.equal(game.time, time);
};
const offset = (pos, x, y = 0) => ({ x: pos.x + x, y: pos.y + y });
const savedState = ({ rng, ...state }) => state;
const airborne = g => g.elements.find(e => e.status === "air");
const idsBySide = { us: ["yorktown-wildcat-1", "enterprise-sbdscout-1"], jp: ["akagi-zero-1", "akagi-katescout-1"] };

function start(model = engine, side = "us") {
  const state = model.create({ human: side });
  state.randomState = 253;
  const before = structuredClone(state.bases);
  assert.equal(model.start(state), true);
  assert.deepEqual(state.bases, before, "PvP must preserve both human deployments");
  return state;
}

test("Flight rules change the opening patrol while the catalog recovers scenario 2 on rules 1", t => {
  const root = temporary(t);
  const old = copyMidwayContent(path.join(root, "roster"));
  const file = path.join(old, "scenarios", midway, "scenario.json");
  const definition = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...definition, version: 2, rulesVersion: 1 }));
  if (rules === 3) {
    // Restore the pre-mission balance in the disposable v2 fixture only.
    const balanceFile = path.join(old, "scenarios", midway, "deployment", "balance.json");
    const balance = JSON.parse(fs.readFileSync(balanceFile, "utf8"));
    delete balance.airCombat.fighterAmmoMinutes;
    delete balance.airCombat.scoutLossCaps;
    balance.airCombat.scoutMatchups.zero.pby = 0.5;
    fs.writeFileSync(balanceFile, JSON.stringify(balance));
  }
  const catalogFile = path.join(root, "catalog.json");
  fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: library, previousLibraries: [old] }]));
  const catalog = createCatalog({ file: catalogFile });
  const historical = createCatalog({ library: old }).main.current;
  assert.equal(historical.format.metadata.definition.sha256,
    "13909c0bf6d6b26e688433ea44961ec25c23dcba9a245483f29fda9ee4f03d2e");
  for (const side of ["us", "jp"]) {
    const current = start(engine, side);
    const previous = start(historical.engine, side);
    for (const id of ["midway-pby-1", "midway-pby-2"]) {
      const patrol = current.flights[id];
      const { pos: center, heading } = engine.patrolStart(patrol);
      const oldCenter = historical.engine.patrolStart(previous.flights[id]).pos;
      near(engine.distance(current.bases.midway.pos, center), 19.6875);
      near(historical.engine.distance(previous.bases.midway.pos, oldCenter), 26.25);
      assert.equal(patrol.elements.length, 3);
      for (const [index, e] of patrol.elements.entries()) {
        const track = patrol.searchPattern.tracks[index];
        const expected = index === 1 ? center : track[0];
        near(engine.distance(e.pos, expected), 0);
        near(engine.distance(center, e.pos), index === 1 ? 0 : 10);
        assert.deepEqual(e.route, [track.at(-1)]);
        near(e.heading, heading);
        near(e.fuel, engine.TYPES.pby.fuel - 16.5);
      }
    }
    const room = { id: "flight-v1-" + side, hostSide: side, mode: "pvp", seats: { [side]: {} },
      activeAt: Date.now(), ...historical.format.metadata, state: previous, history: [] };
    serverOperations().capture(catalog.context)(room);
    const bytes = v8.serialize({ ...room, state: savedState(room.state) });
    assert.throws(() => active.recover(v8.deserialize(bytes), room.id), /Incompatible definition/);
    const recovered = v8.deserialize(bytes);
    catalog.recover(recovered, room.id);
    const model = catalog.context(recovered).engine;
    assert.equal(model.draftFlight, false);
    tickTo(previous, 12, historical.engine);
    tickTo(recovered.state, 12, model);
    assert.deepEqual(savedState(recovered.state), savedState(previous));
  }
});

test("Opening Catalina pairs use the selected bearings and start climbing at time zero", () => {
  const game = engine.create({ human: "us", computerSide: null });
  const base = game.bases.midway.pos;
  const patrols = [game.flights["midway-pby-1"], game.flights["midway-pby-2"]];
  for (const [index, patrol] of patrols.entries()) {
    const sign = index === 0 ? 1 : -1;
    assert.ok(engine.setOpeningPatrol(game, patrol, "bearing", offset(base, 0, sign * 20)));
    const { pos } = engine.patrolStart(patrol);
    near(pos.x, base.x);
    near(pos.y, base.y + sign * 19.6875);
    assert.ok(engine.setOpeningPatrol(game, patrol, "heading", offset(pos, sign * 20)));
    assert.deepEqual(engine.setFlightProfile(game, "us", [patrol.id], { level: index + 1 }), [patrol.id]);
  }
  assert.ok(engine.start(game));
  for (const [index, patrol] of patrols.entries()) {
    const sign = index === 0 ? 1 : -1;
    const { pos } = engine.patrolStart(patrol);
    for (const [pair, e] of patrol.elements.entries()) {
      near(e.pos.x, pos.x);
      near(e.pos.y, pos.y + sign * (pair - 1) * 10);
      near(e.route[0].y, e.pos.y);
      assert.ok((e.route[0].x - e.pos.x) * sign > 0);
      assert.equal(e.level, 0);
      assert.equal(e.levelTarget, index + 1);
      assert.equal(e.levelChangeAt, 3);
      near(e.fuel, engine.TYPES.pby.fuel - 16.5);
    }
  }
  tickTo(game, 3);
  assert.ok(patrols.every(patrol => patrol.elements.every(e => e.level === 1)));
  assert.ok(patrols[0].elements.every(e => e.levelChangeAt === null));
  assert.ok(patrols[1].elements.every(e => e.levelChangeAt === 6));
  tickTo(game, 6);
  assert.ok(patrols[1].elements.every(e => e.level === 2 && e.levelChangeAt === null));
});

for (const side of ["us", "jp"]) {
  test(side + " advances mixed-speed waves, preserves reserve warnings and uses actual scout level", () => {
    const game = start(engine, side);
    const [fighter, scout] = idsBySide[side].map(id => game.flights[id]);
    const other = side === "us" ? "jp" : "us";
    const ids = [fighter.id, scout.id];
    assert.deepEqual(engine.setFlightProfile(game, other, ids, { maxSpeed: true }), []);
    assert.deepEqual(engine.setFlightProfile(game, side, ids, { level: 3 }), []);
    assert.deepEqual(engine.setFlightProfile(game, side, [scout.id], { maxSpeed: true }), [scout.id]);
    const from = game.bases[fighter.base].pos;
    const sign = side === "us" ? -1 : 1;
    const meeting = offset(from, sign * 10);
    const destination = offset(meeting, sign * 35);
    assert.deepEqual(engine.order(game, side, ids, { kind: "route", route: [meeting, destination] }), ids);
    tickTo(game, 6.25);
    const waveNumber = fighter.package;
    const key = side + ":" + waveNumber;
    let wave = game.airWaves.get(key);
    const scoutSpeed = engine.TYPES[scout.type].speed;
    const fighterSpeed = .75 * engine.TYPES[fighter.type].speed;
    assert.deepEqual(wave.plan.approaches.map(({ speed }) => speed), [fighterSpeed, scoutSpeed]);
    assert.equal(wave.plan.cruiseSpeed, Math.min(fighterSpeed, scoutSpeed));
    const time = Math.ceil((wave.startedAt + wave.plan.rendezvousAt) * 4) / 4 + .25;
    tickTo(game, time);
    near(engine.distance(airborne(fighter).pos, airborne(scout).pos), 0);
    const leg = engine.flightEstimate(game, scout, scout.order);
    near(leg.rendezvousEta, 0);
    near(leg.eta, engine.distance(airborne(scout).pos, destination) * 60 / wave.plan.cruiseSpeed);
    const fuel = airborne(scout).fuel;
    const before = { ...airborne(scout).pos };
    engine.setFlightProfile(game, side, [scout.id], { level: 2 });
    assert.equal(engine.navalDetectionRadius(scout, airborne(scout)), engine.TYPES[scout.type].sea);
    engine.tick(game);
    wave = game.airWaves.get(key);
    assert.equal(wave.plan.cruiseSpeed, Math.min(fighterSpeed, .9 * scoutSpeed));
    near(engine.distance(before, airborne(scout).pos), wave.plan.cruiseSpeed / 240);
    near(fuel - airborne(scout).fuel, .25 * 1.65);
    const room = { id: "mixed-" + side, hostSide: side, mode: "pvp", seats: { [side]: {} }, activeAt: Date.now(),
      ...format.metadata, state: game, history: [] };
    serverOperations().capture(active.context)(room);
    const restored = v8.deserialize(v8.serialize({ ...room, state: savedState(game) }));
    active.recover(restored, room.id);
    tickTo(game, time + 3);
    tickTo(restored.state, time + 3);
    assert.deepEqual(savedState(restored.state), savedState(game));
    assert.equal(airborne(scout).level, 1);
    assert.equal(engine.navalDetectionRadius(scout, airborne(scout)), engine.TYPES[scout.type].sea + 2);
    tickTo(game, time + 6);
    assert.equal(airborne(scout).level, 2);
    const withdrawal = [offset(airborne(fighter).pos, 0, 3), offset(airborne(fighter).pos, 0, 7)];
    assert.deepEqual(engine.returnWave(game, side, waveNumber, withdrawal).toSorted(), ids.toSorted());
    while (scout.package != null && game.time < time + 12) engine.tick(game);
    assert.ok(ids.every(id => game.flights[id].package === null));
    near(engine.distance(airborne(scout).pos, withdrawal.at(-1)), 0);
    const separated = game.time;
    engine.setFlightProfile(game, side, [scout.id], { level: 0 });
    tickTo(game, separated + 1);
    assert.equal(airborne(scout).level, 1);
    tickTo(game, separated + 2);
    assert.equal(airborne(scout).level, 0);

    const warning = start(engine, side);
    const group = warning.flights[fighter.id];
    const far = sign > 0 ? { x: 274, y: 199 } : { x: 1, y: 1 };
    const again = offset(warning.bases[group.base].pos, 0, 1);
    const order = { kind: "route", route: [far, again, far] };
    const estimate = engine.flightEstimate(warning, group, order);
    assert.ok(estimate.returnMargin < 0);
    assert.deepEqual(engine.order(warning, side, [group.id], order), [group.id]);
    assert.ok(warning.events[side].some(event => event.key === "evReturnFuelWarning"));
    assert.ok(!warning.events[other].some(event => event.key === "evReturnFuelWarning"));
    tickTo(warning, 6.25);
    assert.equal(group.state, "air");
  });
}

test("Height extends naval contact without crossing the search corridor limit", () => {
  const game = start();
  const g = Object.values(game.flights).find(group => group.opening);
  g.searchPattern = { center: [{ x: 100, y: 80 }, { x: 180, y: 80 }], radius: 10, halfWidth: 18 };
  const e = { kind: "search", pos: { x: 140, y: 91 }, level: 0 };
  const contact = { live: true, pos: { x: 152, y: 91 } };
  assert.equal(engine.scoutSeesContact(g, e, contact), false);
  assert.equal(engine.scoutSeesContact(g, { ...e, level: 2 }, contact), true);
  assert.equal(engine.scoutSeesContact(g, { ...e, level: 2 }, { live: true, pos: { x: 140, y: 101 } }), false);
});

test("Flight rendezvous samples the timed task-force approach and fuel budget", () => {
  const game = start();
  const carrier = game.bases.enterprise, wing = game.bases.hornet;
  carrier.pos = { x: 170, y: 75 };
  wing.pos = { x: 175, y: 75 };
  const meeting = { x: 169, y: 75 };
  const route = [meeting, { x: 160, y: 75 }];
  assert.ok(engine.taskForces.command(game, "us", { action: "create", ids: [carrier.id, wing.id], route }));
  const g = game.flights["enterprise-sbdscout-1"];
  const e = { pos: { x: 180, y: 75 }, level: 0 };
  const plan = game.taskForces.us[0].plan;
  const leg = engine.flightRendezvous(game, g, e, carrier);
  const predicted = formationPositions(plan, leg.eta).find(part => part.id === carrier.id).pos;
  near(engine.distance(predicted, leg.target), 0, 1e-5);
  near(engine.distance(e.pos, predicted), engine.flightPerformance(g).speed * leg.eta / 60, 1e-5);
  near(leg.fuelCost, 1.1 * leg.eta);
});

test("An agreed PvP pause and restart preserve a partial climb and deterministic continuation", async t => {
  const server = await fixture(t);
  const host = await server.login("host");
  const guest = await server.login("one");
  const { data: { id } } = await server.request("/pilot/api/partidas", host, { mode: "pvp", side: "us", speed: 1 }, 201);
  const api = "/pilot/api/partida/" + id;
  const view = async cookie => (await server.request(api + "/estado", cookie)).data;
  const act = async (cookie, cmd) => {
    const { epoch, revision } = await view(cookie);
    return (await server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() })).data;
  };
  await server.request(api + "/entrar", guest, { invite: (await view(host)).invite });
  await act(host, { kind: "ready" });
  await act(guest, { kind: "ready" });
  await act(host, { kind: "pause", paused: false });
  await act(guest, { kind: "pause", paused: false });
  assert.equal((await view(host)).pauseReason, "agreed");
  await server.stop();

  const file = path.join(server.saves, id + ".bin");
  const room = v8.deserialize(fs.readFileSync(file));
  active.recover(room, id);
  const { state } = room;
  const group = Object.values(state.flights).find(g => g.opening);
  const capture = serverOperations().capture(active.context);
  // WEB17 will bind the profile commands to HTTP. Stage the engine state
  // through its public command and preserve it with the real room writer.
  engine.setFlightProfile(state, "us", [group.id], { level: 2 });
  engine.setFlightProfile(state, "us", [group.id], { maxSpeed: true });
  tickTo(state, state.time + 1);
  capture(room);
  const level = airborne(group).level;
  const changeAt = airborne(group).levelChangeAt;
  const fuel = airborne(group).fuel;
  assert.equal(level, 0);
  assert.equal(changeAt, state.time + 2);
  assert.equal(room.history.at(-1).flights.find(g => g.id === group.id).airborne[0].levelChangeAt, changeAt);
  serverOperations().persist(room, server.saves, fs, v8, path);
  await server.start();
  const paused = await view(host);
  assert.equal(paused.game.time, state.time);
  assert.equal((await view(guest)).game.flights[group.id], undefined);
  const resumed = await resumeRecoveredPlay(server, api, host, guest);
  assert.equal(resumed.game.time, state.time);
  await server.stop();
  const restored = v8.deserialize(fs.readFileSync(file));
  active.recover(restored, id);
  assert.equal(airborne(restored.state.flights[group.id]).fuel, fuel);
  assert.equal(airborne(restored.state.flights[group.id]).levelChangeAt, changeAt);
  tickTo(state, changeAt + 3);
  tickTo(restored.state, changeAt + 3);
  assert.equal(airborne(restored.state.flights[group.id]).level, 2);
  assert.deepEqual(savedState(restored.state), savedState(state));
  capture(room);
  capture(restored);
  const originalReplay = replayPayload(serverOperations(), active, room);
  const recoveredReplay = replayPayload(serverOperations(), active, restored);
  assert.deepEqual(recoveredReplay.frames, originalReplay.frames);
});
