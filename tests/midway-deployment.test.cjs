"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize } = require("node:v8");
const { basePath, order, remote } = require("./fixtures/l04/remote.cjs");
const { library } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");

const { engine, scenario } = createCatalog({ library }).main.current;
const carrier = { us: "yorktown", jp: "akagi" };
const restore = { kind: "restoreDeployment" };
const ready = { kind: "ready" };
const editedPoint = side => engine.sectorPoint(side, .45, 80);
const deploy = side => ({ kind: "deploy", id: carrier[side], pos: editedPoint(side) });
const patrol = scenario.deployment.groups.find(group => group.openingPatrol).id;

async function open(service, host, mode, side) {
  const { data: { id } } = await service.request("/api/partidas", host,
    { mode, side, speed: .5, scenarioId: "midway-1942" }, 201);
  const call = async (endpoint, ...args) =>
    (await service.request("/api/partida/" + id + "/" + endpoint, ...args)).data;
  const view = cookie => call("estado", cookie);
  const act = async (cookie, cmd, status) => call("orden", cookie, order(await view(cookie), cmd), status);
  const save = () => deserialize(fs.readFileSync(path.join(service.server.saves, id + ".bin")));
  return { call, view, act, save };
}

function assertPrivate({ game }, side) {
  assert.equal(game.human, side);
  assert.deepEqual(game.intel, { [side]: {} });
  assert.ok(Object.values(game.bases).every(ship => ship.side === side || ship.id === "midway"));
  assert.ok(Object.values(game.flights).every(flight => flight.side === side));
}

for (const mode of ["demo", "ai"]) {
  test("Midway " + mode + " starts historically and restores only editable positions for both sides", async t => {
    const service = await remote(t, {});
    let host = await service.login("host");
    const rooms = [];
    for (const side of ["us", "jp"]) {
      const room = await open(service, host, mode, side);
      const initial = await room.view(host);
      assertPrivate(initial, side);
      await room.act(host, { ...deploy(side), pos: engine.sectorPoint(side, .45, 10) }, 422);
      await room.act(host, deploy(engine.other(side)), 422);
      await room.act(host, deploy(side));
      if (side === "us") {
        await room.act(host, { kind: "patrolSetup", id: patrol, field: "bearing", pos: { x: 10, y: 120 } });
        await room.act(host, { kind: "patrolSetup", id: patrol, field: "heading", pos: { x: 120, y: 50 } });
      }
      const edited = await room.view(host);
      assert.notDeepEqual(edited.game, initial.game);
      if (side === "us") assert.notDeepEqual(edited.game.flights[patrol].opening, initial.game.flights[patrol].opening);
      rooms.push({ room, side, initial, edited });
    }

    await service.restart();
    host = await service.login("host");
    for (const { room, side, initial, edited } of rooms) {
      assert.deepEqual((await room.view(host)).game, edited.game);
      const before = room.save();
      const restored = await room.act(host, restore);
      assert.deepEqual(restored.game, initial.game);
      const after = room.save();
      for (const field of ["bases", "flights"]) {
        for (const [id, unit] of Object.entries(before.state[field])) {
          if (unit.side !== side) assert.deepEqual(after.state[field][id], unit);
        }
      }
      const started = await room.act(host, ready);
      assert.equal(started.game.phase, "play");
      const opening = room.save().history.find(frame => frame.time === 0);
      const fleet = scenario.deployment.surface.filter(entry => mode !== "demo" || entry.demo);
      assert.equal(opening.ships.length, fleet.length);
      for (const entry of fleet) {
        const expected = entry.fixed ?? engine.sectorPoint(entry.side, entry.start.fraction,
          mode === "demo" ? entry.demo.range : entry.start.range);
        const ship = opening.ships.find(ship => ship.id === entry.id);
        assert.deepEqual(ship.pos, expected, entry.id);
        if (!entry.fixed) assert.ok(engine.inZone(entry.side, ship.pos), entry.id);
      }
      await room.act(host, restore, 422);
      await room.act(host, deploy(side), 422);
    }
  });
}

test("Midway PvP restores either seat privately while the other can edit or remain ready", async t => {
  const service = await remote(t, {});
  let us = await service.login("host");
  let jp = await service.login("one");
  const room = await open(service, us, "pvp", "us");
  await room.call("entrar", jp, { invite: (await room.view(us)).invite });
  const [initialUS, initialJP] = await Promise.all([room.view(us), room.view(jp)]);
  assertPrivate(initialUS, "us");
  assertPrivate(initialJP, "jp");
  await Promise.all([room.act(us, deploy("us")), room.act(jp, deploy("jp"))]);
  const search = { kind: "search", route: [{ x: 180, y: 120 }] };
  await room.act(jp, { kind: "order", ids: ["tone-e13a-2"], order: search });
  const editedJP = await room.view(jp);
  assert.deepEqual(editedJP.game.flights["tone-e13a-2"].order, search);

  await room.act(jp, ready);
  await room.act(jp, restore, 422);
  const restoredUS = await room.act(us, restore);
  assert.deepEqual(restoredUS.ready, { us: false, jp: true });
  assert.deepEqual(restoredUS.game, initialUS.game);
  assert.deepEqual((await room.view(jp)).game, editedJP.game);

  await service.restart();
  us = await service.login("host");
  jp = await service.login("one");
  assert.deepEqual((await room.view(jp)).ready, { us: false, jp: true });
  assert.deepEqual((await room.view(jp)).game, editedJP.game);
  assert.deepEqual((await room.view(us)).game, initialUS.game);

  await room.act(jp, ready);
  await room.act(us, deploy("us"));
  const editedUS = await room.act(us, ready);
  const restoredJP = await room.act(jp, restore);
  assert.deepEqual(restoredJP.ready, { us: true, jp: false });
  assert.deepEqual(restoredJP.game.bases, initialJP.game.bases);
  assert.deepEqual(restoredJP.game.flights, editedJP.game.flights);
  assert.deepEqual((await room.view(us)).game, editedUS.game);
  const started = await room.act(jp, ready);
  assert.equal(started.game.phase, "play");
  assert.deepEqual(started.ready, { us: true, jp: true });
  const opening = room.save().history.find(frame => frame.time === 0);
  assert.deepEqual(opening.ships.find(ship => ship.id === carrier.us).pos, editedPoint("us"));
  assert.deepEqual(opening.ships.find(ship => ship.id === carrier.jp).pos, initialJP.game.bases[carrier.jp].pos);
  for (const [cookie, side] of [[us, "us"], [jp, "jp"]]) {
    await room.act(cookie, restore, 422);
    await room.act(cookie, deploy(side), 422);
    await room.act(cookie, ready, 422);
  }
});
