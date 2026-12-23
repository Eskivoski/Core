"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { fixture, library, midway, bases } = require("../../scenario-fixture.cjs");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");
const organization = require("../../../server/rooms/midway-organization.cjs");
const grouping = require("../../../server/adapters/midway-1942/operational-groups.cjs");
const { serverOperations } = require("../../../scripts/measure-midway-rooms.cjs");

const catalog = createCatalog({ library });
const { engine } = catalog.main.current;
const ops = serverOperations();
const capture = ops.capture(catalog.context);
const record = grouping.withGroups(capture, catalog.context);
const pair = ["akagi-val-1", "akagi-val-2"];
const attack = ids => ({ kind: "order", ids, order: { kind: "attack", target: "midway" } });

async function openRoom(t, { organized = true, enabled = true, speed = 0.5, legacyPresentation, navalCounters } = {}) {
  const server = await fixture(t, { legacyPresentation, navalCounters });
  server.overrides.MIDWAY_PILOT_ORGANIZATION = organized ? "1" : "0";
  async function restart(group = enabled) {
    enabled = group;
    server.overrides.MIDWAY_PILOT_GROUPING = group ? "1" : "0";
    await server.start();
  }
  await restart();
  const jp = await server.login("host");
  const us = await server.login("one");
  const base = bases[midway];
  const { data: { id } } = await server.request(base + "/api/partidas", jp,
    { mode: "pvp", scenarioId: midway, side: "jp", speed }, 201);
  const file = path.join(server.saves, id + ".bin");
  const read = () => v8.deserialize(fs.readFileSync(file));
  const api = base + "/api/partida/" + id;
  const get = async (endpoint, cookie, status) => (await server.request(api + endpoint, cookie, undefined, status)).data;
  const view = (cookie = jp, status) => get("/estado", cookie, status);
  const replay = (cookie = jp, status) => get("/repeticion", cookie, status);
  async function act(cookie, cmd, status) {
    const { epoch, revision } = await view(cookie);
    return (await server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() }, status)).data;
  }
  async function resume() {
    const opening = await view();
    assert.equal(opening.waitingForResume, true);
    await view(us);
    const pending = await act(jp, { kind: "pause", paused: true });
    assert.equal(pending.waitingForResume, true);
    const resumed = await act(us, { kind: "pause", paused: true });
    assert.equal(resumed.waitingForResume, false);
    assert.equal(resumed.paused, false);

    // Pause by agreement so that only advance() moves the fixture clock.
    await act(jp, { kind: "pause", paused: false });
    const paused = await act(us, { kind: "pause", paused: false });
    assert.equal(paused.pauseReason, "agreed");
    assert.equal(paused.waitingForResume, false);
    assert.equal(paused.game.time, opening.game.time);
  }
  await server.request(api + "/entrar", us, { invite: (await view()).invite });
  await act(us, { kind: "ready" });
  await act(jp, { kind: "ready" });
  const opening = await act(jp, attack(pair));
  assert.deepEqual(opening.accepted, pair);

  // Follow T06H. Only the stopped writer's real engine advances the binary.
  // Keep the server's sampling cadence, including effective home changes.
  async function advance(minute = engine.LIMIT) {
    await server.stop();
    const room = read();
    if (room.organization) organization.recover(catalog.context(room), room, id, true);
    else catalog.recover(room, id);
    const sample = enabled ? record : capture;
    while (room.state.phase === "play" && room.state.time < minute) {
      engine.tick(room.state);
      room.version++;
      if (room.state.phase === "end" || room.state.time % 1 === 0 ||
          (room.organization && organization.changedHome(room))) sample(room);
    }
    ops.persist(room, server.saves, fs, v8, path);
    await restart();
    return view();
  }
  return { server, jp, us, id, file, read, api, view, replay, act, resume, opening, advance, restart };
}

module.exports = { openRoom, attack, pair, engine };
