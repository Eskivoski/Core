"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const v8 = require("node:v8");
const { test } = require("node:test");
const { openRoom, engine } = require("./fixtures/g01/midway.cjs");

const accept = { skip: !engine.draftMissions };
const groups = {
  jp: ["akagi-zero-1", "akagi-val-1"],
  us: ["yorktown-wildcat-1", "yorktown-sbd-1"]
};
const element = (game, id) => game.flights[id].elements[0];
const waveFor = (game, side, id) => game.airWaves.get(side + ":" + game.flights[id].package);
const forecast = (game, id) => engine.flightEstimate(game, game.flights[id], game.flights[id].order);

function contact(game, side) {
  const enemy = side === "jp" ? "yorktown" : "akagi";
  game.intel[side][enemy] = { id: enemy, kind: "naval", unitType: "carrier", seen: game.time, live: false,
    pos: { ...game.bases[enemy].pos }, velocity: { x: 0, y: 0 } };
}

function points(game, id) {
  const { x, y } = game.bases[game.flights[id].base].pos;
  const direction = x < engine.MAP.width / 2 ? 1 : -1;
  return [6, 18].map(miles => ({ x: x + miles * direction, y }));
}

function rearm(game, id, minutes) {
  const g = game.flights[id];
  assert.equal(g.state, "ready");
  Object.assign(g, { state: "service", serviceRemaining: minutes, until: game.time + minutes });
}

function tickTo(game, time) {
  while (game.time < time && game.phase === "play") engine.tick(game);
  assert.ok(game.time >= time);
}

const justAfter = time => Math.ceil(time * 4) / 4 + .25;

for (const side of ["jp", "us"]) {
  for (const mode of ["pvp", "ai", "demo"]) {
    test(side + " " + mode + " holds for a required attacker and lets a free route depart with fighters", accept, () => {
      for (const requiresStrike of [false, true]) {
        const game = engine.create({ human: side, demo: mode === "demo",
          computerSide: mode === "pvp" ? null : side === "jp" ? "us" : "jp", rng: () => .47 });
        assert.ok(engine.start(game));
        contact(game, side);
        const ids = groups[side];
        const [fighter, attacker] = ids;
        const route = points(game, fighter);
        const order = { kind: "route", route, ...(requiresStrike ? { requiresStrike: true } : {}) };
        assert.deepEqual(engine.order(game, side, ids, order), ids);
        const wave = waveFor(game, side, fighter);
        const { at } = wave.appointment;
        assert.equal(at, forecast(game, fighter).confirmedRendezvousAt);
        rearm(game, attacker, 12);
        assert.ok(forecast(game, fighter).rendezvousEta > at + 10);
        tickTo(game, justAfter(at));
        assert.equal(wave.appointment.at, at);
        assert.equal(game.flights[attacker].state, "service");
        const airborne = element(game, fighter);
        assert.ok(airborne);
        if (requiresStrike) {
          assert.deepEqual(airborne.pos, route[0]);
          assert.equal(wave.appointment.cruiseIds, undefined);
        } else {
          assert.ok(engine.distance(airborne.pos, route[0]) > 0);
          assert.deepEqual(wave.appointment.cruiseIds, [fighter]);
        }
        const fuel = airborne.fuel;
        tickTo(game, 40);
        assert.ok(airborne.fuel < fuel);
        if (requiresStrike) {
          assert.deepEqual(wave.appointment.cruiseIds, ids);
          assert.deepEqual(element(game, attacker).pos, airborne.pos);
        } else {
          const late = game.flights[attacker];
          assert.ok(late.sorties > 0);
          assert.ok(late.order?.kind === "return" || ["service", "ready"].includes(late.state));
          assert.equal(late.package, null);
        }
        assert.deepEqual(airborne.pos, route[1]);
        assert.equal(airborne.kind, "route");
        assert.equal(airborne.target, null);
      }
    });
  }
}

test("A deck closure leaves the timely approach and a capable strike wave's navigation unchanged", accept, () => {
  const ids = ["akagi-val-1", "kaga-val-1"];
  const route = [{ x: 66, y: 84 }, { x: 79, y: 77 }];
  const games = [0, 40].map(delay => {
    const game = engine.create({ human: "jp", computerSide: null, rng: () => .47 });
    assert.ok(engine.start(game));
    contact(game, "jp");
    assert.deepEqual(engine.order(game, "jp", ids, { kind: "route", route, requiresStrike: true }), ids);
    game.bases.kaga.disabledUntil = delay;
    return game;
  });
  const waves = games.map(g => waveFor(g, "jp", ids[0]));
  assert.equal(waves[0].appointment.at, waves[1].appointment.at);
  for (const time of [7, 16, 21, 22, 30, 40]) {
    games.forEach(game => tickTo(game, time));
    const [normal, late] = games.map(game => element(game, ids[0]));
    assert.ok(engine.distance(normal.pos, late.pos) < 1e-8);
    assert.equal(normal.fuel, late.fuel);
    if (time < 21) assert.ok(forecast(games[1], ids[0]).rendezvousEta > forecast(games[0], ids[0]).rendezvousEta);
  }
  assert.deepEqual(waves[1].appointment.cruiseIds, [ids[0]]);
  const paths = engine.airWaveRoutes(games[1], "jp");
  assert.deepEqual(paths.find(path => path.memberIds.includes(ids[1])).route, route.slice(0, 1));
  tickTo(games[1], 70);
  assert.equal(games[1].flights[ids[1]].package, null);
  assert.deepEqual(element(games[1], ids[0]).pos, route[1]);
});

test("Escort waiting spends fuel, returns with reserve and can be superseded by a revised order", accept, () => {
  for (const revise of [false, true]) {
    const game = engine.create({ human: "jp", computerSide: null, rng: () => .47 });
    assert.ok(engine.start(game));
    contact(game, "jp");
    const ids = groups.jp;
    const [fighter, attacker] = ids;
    const route = points(game, fighter);
    assert.deepEqual(engine.order(game, "jp", [fighter], { kind: "route", route, requiresStrike: true }), []);
    assert.deepEqual(engine.order(game, "jp", ids, { kind: "route", route, requiresStrike: true }), ids);
    const original = waveFor(game, "jp", fighter);
    rearm(game, attacker, 150);
    tickTo(game, justAfter(original.appointment.at));
    const e = element(game, fighter);
    const old = original.appointment.at;
    assert.deepEqual(e.pos, route[0]);
    if (revise) {
      assert.deepEqual(engine.order(game, "jp", ids, { kind: "route", route }), ids);
      const revised = waveFor(game, "jp", fighter);
      assert.ok(revised.appointment.at > old);
      assert.equal(original.appointment.at, old);
      assert.equal(revised.appointment.requiresStrike, false);
      assert.deepEqual(e.pos, route[0]);
      assert.equal(forecast(game, fighter).confirmedRendezvousAt, revised.appointment.at);
      continue;
    }
    e.fuel = 16;
    const start = game.time;
    while (game.flights[fighter].order?.kind === "route" && game.time < start + 20) engine.tick(game);
    assert.ok(game.time > start + .25, "The escort can wait with its available reserve");
    assert.equal(game.flights[fighter].order.kind, "return");
    assert.equal(game.flights[fighter].package, null);
    assert.ok(e.fuel > 0);
    assert.equal(original.appointment.at, old);
    assert.equal(original.appointment.cruiseIds, undefined);
    tickTo(game, game.time + 25);
    assert.ok(["service", "ready"].includes(game.flights[fighter].state));
  }
});

test("PvP keeps the confirmed route private through agreed pause, restart and replay", accept, async t => {
  const room = await openRoom(t);
  const [escort, attacker] = ["akagi-zero-1", "kaga-val-1"];
  const ids = [escort, attacker];
  await room.server.stop();
  const withContact = room.read();
  contact(withContact.state, "jp");
  fs.writeFileSync(room.file, v8.serialize(withContact));
  await room.restart();
  await room.resume();
  const order = { kind: "route", route: points(withContact.state, escort), requiresStrike: true };
  await room.act(room.jp, { kind: "order", ids, order: { ...order, requiresStrike: "yes" } }, 422);
  const issued = await room.act(room.jp, { kind: "order", ids, order });
  assert.deepEqual(issued.accepted, ids);
  const at = issued.game.flights[escort].routeEstimate.confirmedRendezvousAt;
  assert.ok(at > issued.game.time);
  assert.equal(issued.game.flights[escort].order.requiresStrike, true);
  const opponent = (await room.view(room.us)).game;
  assert.equal(opponent.flights[escort], undefined);
  assert.deepEqual(opponent.airWaveRoutes, []);

  await room.server.stop();
  const damaged = room.read();
  damaged.state.bases.kaga.disabledUntil = 36;
  fs.writeFileSync(room.file, v8.serialize(damaged));
  await room.restart();
  const { game: holding } = await room.advance(Math.ceil(at) + 1);
  assert.deepEqual(element(holding, escort).pos, order.route[0]);
  assert.equal(holding.flights[escort].routeEstimate.confirmedRendezvousAt, at);
  assert.ok(holding.flights[escort].routeEstimate.rendezvousEta > 0);
  const durable = room.read().state.airWaves;
  await room.restart();
  assert.deepEqual(room.read().state.airWaves, durable);
  await room.resume();
  assert.equal((await room.view()).game.time, holding.time);
  assert.equal((await room.view()).game.flights[escort].routeEstimate.confirmedRendezvousAt, at);

  const { game: underway } = await room.advance(70);
  assert.deepEqual(element(underway, escort).pos, order.route[1]);
  assert.deepEqual(element(underway, attacker).pos, order.route[1]);
  await room.advance();
  const { frames } = await room.replay();
  const positionAt = minute => frames.find(({ time }) => time === minute)
    ?.flights.find(({ id }) => id === escort)?.airborne[0]?.pos;
  assert.deepEqual(positionAt(holding.time), order.route[0]);
  assert.deepEqual(positionAt(underway.time), order.route[1]);
  assert.deepEqual((await room.replay()).frames, frames);
});
