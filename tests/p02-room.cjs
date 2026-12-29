"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { chartFlightFields, library, localServer, midway, variant, synthetic } = require("./scenario-fixture.cjs");

const seats = {
  us: { flight: "midway-avenger-1", type: "avenger", carrier: "yorktown", name: "Yorktown" },
  jp: { flight: "soryu-d4y-1", type: "d4y", carrier: "akagi", name: "Akagi" }
};

// Arrange only initial conditions in a stopped, disposable PvP save.
// The carriers separate after identification. Each side has one isolated
// return flight and one distant strike that will regain contact much later.
function arrange(room) {
  const s = room.state;
  s.randomState = 17;
  Object.assign(s.bases.akagi, { pos: { x: 121, y: 180 }, route: [{ x: 110, y: 180 }] });
  Object.assign(s.bases.yorktown, { pos: { x: 124, y: 180 }, route: [{ x: 135, y: 180 }] });
  function airborne(id, pos, fuel, target, approach) {
    const g = s.flights[id];
    const kind = target ? "attack" : "return";
    g.state = "air";
    g.armed = Boolean(target);
    g.order = { kind, target, ...(approach ? { route: [approach] } : {}) };
    g.elements = [{ id: id + "-1-0", group: id, count: g.count, status: "air", heading: 0,
      ...chartFlightFields(room, g), kind, pos, fuel, target, returning: !target,
      route: approach ? [approach] : [], searchSince: null }];
  }
  airborne(seats.us.flight, { x: 245, y: 170 }, 6);
  airborne(seats.jp.flight, { x: 18, y: 160 }, 6);
  if (room.scenario.rulesVersion === 3) {
    // At low cruise, close the starting distance and plot an approach to
    // each carrier's final position. The strikes still arrive after the radar
    // sample at minute 34 without searching around the stale surface fix.
    airborne("akagi-val-1", { x: 63, y: 180 }, 154, seats.us.carrier, { x: 134, y: 180 });
    airborne("yorktown-sbd-1", { x: 182, y: 180 }, 154, seats.jp.carrier, { x: 111, y: 180 });
  } else {
    airborne("akagi-val-1", { x: 49, y: 180 }, 154, seats.us.carrier);
    airborne("yorktown-sbd-1", { x: 196, y: 180 }, 154, seats.jp.carrier);
  }
}

async function exercise(t) {
  const catalog = createCatalog({ library });
  const { engine, format } = catalog.main.current;
  const ops = serverOperations();
  const capture = ops.capture(catalog.context);
  const server = await localServer(t, { prepare({ root }) {
    const catalogFile = path.join(root, "catalog.json");
    fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./" },
      { id: synthetic, launchBase: "test/", libraryDir: variant(root, "secondary", 2, 2) }]));
    return { catalogFile, settings: { MIDWAY_V07_REFERENCE_ASSETS: "1" } };
  } });
  const cookies = { us: await server.login("host"), jp: await server.login("one") };
  const { data: { id, scenario: { rulesVersion } } } = await server.request("/pilot/api/partidas", cookies.us,
    { scenarioId: midway, mode: "pvp", side: "us", speed: 0.5 }, 201);
  const api = "/pilot/api/partida/" + id;
  const view = async side => (await server.request(api + "/estado", cookies[side])).data;
  const command = async (side, cmd, status) => {
    const { epoch, revision } = await view(side);
    return (await server.request(api + "/orden", cookies[side], { cmd, epoch, revision, id: randomUUID() }, status)).data;
  };
  await server.request(api + "/entrar", cookies.jp, { invite: (await view("us")).invite });
  await command("us", { kind: "ready" });
  await command("jp", { kind: "ready" });
  await server.stop();

  // Use Core's recovery, simulation, sampling cadence and writer. The browser
  // always enters through the normal room URL and reads Core over HTTP.
  async function advance(minute) {
    await server.stop();
    const room = v8.deserialize(fs.readFileSync(path.join(server.saves, id + ".bin")));
    catalog.recover(room, id);
    const s = room.state;
    if (minute === 0) {
      assert.equal(s.time, 0);
      assert.equal(s.phase, "play");
      arrange(room);
      room.history.pop();
      capture(room);
      room.paused = true;
      room.pauseReason = "agreed";
    }
    while (s.time < minute && s.phase === "play") {
      engine.tick(s);
      room.version++;
      if (s.time % 1 === 0 || s.phase === "end") capture(room);
    }
    assert.equal(s.time, minute);
    ops.persist(room, server.saves, fs, v8, path);
    await server.start();
  }

  t.diagnostic("Midway rules " + rulesVersion + " · " + format.metadata.definition.sha256);
  return { server, cookies, api, view, command, advance, limit: engine.LIMIT, rulesVersion,
    url: () => server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway };
}

module.exports = { seats, exercise };
