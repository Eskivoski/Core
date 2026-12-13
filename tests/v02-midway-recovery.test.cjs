"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const catalog = createCatalog({ library });
const { engine, format } = catalog.main.current;
const capture = serverOperations().capture(catalog.context);

function sample() {
  const state = engine.create({ human: "us", computerSide: "jp", demo: true });
  const room = { ...format.metadata, mode: "demo", hostSide: "us", seats: { us: {} },
    id: "1".repeat(24), activeAt: 1, state, history: [] };
  assert.ok(engine.start(state));
  capture(room);
  for (let i = 0; i < 4; i++) engine.tick(state);
  capture(room);
  delete state.rng;
  catalog.recover(structuredClone(room), room.id);
  return room;
}

test("V02 Midway rejects a private flight assigned to the wrong side or base", () => {
  for (const change of [{ side: "us" }, { home: "yorktown" }, { base: "yorktown" }]) {
    const room = sample();
    Object.assign(room.state.flights["akagi-zero-1"], change);
    // Matching the same wrong side in every frame must not override deployment.
    for (const frame of room.history) Object.assign(frame.flights.find(g => g.id === "akagi-zero-1"), change);
    assert.throws(() => catalog.recover(room, room.id), /Invalid Midway/);
  }
});

test("V02 Midway checks replay identities even when array lengths and the definition match", () => {
  for (const change of [
    frame => { frame.ships[0] = frame.ships[1]; },
    frame => { frame.ships[0].side = engine.other(frame.ships[0].side); },
    frame => { frame.flights[0] = frame.flights[1]; },
    frame => { frame.flights.pop(); },
    frame => { frame.flights[0].lineage = { entryId: "akagi-zero-1" }; },
    frame => { frame.flights.find(g => g.side === "us").base = "akagi"; }
  ]) {
    const room = sample();
    change(room.history[0]);
    assert.throws(() => catalog.recover(room, room.id), /Invalid Midway replay/);
  }
});

test("V02 changing phase alone cannot expose an unfinished replay", () => {
  const active = sample();
  active.state.results = { winner: "draw", us: 0, jp: 0 };
  assert.throws(() => catalog.recover(active, active.id), /Invalid Midway/);
  for (const results of [null, { winner: "us" }, { winner: "other", us: 0, jp: 0 }]) {
    const room = sample();
    Object.assign(room.state, { phase: "end", results });
    assert.throws(() => catalog.recover(room, room.id), /Invalid Midway/);
  }
});

test("V02 standard replay keeps old base-only frames and requires a final sample for a result", () => {
  const room = sample();
  for (const flight of room.history[0].flights) {
    delete flight.home;
    delete flight.origin;
  }
  engine.attachRandom(room.state);
  for (let n = 0; room.state.phase === "play"; n++) {
    assert.ok(n < engine.DEMO_LIMIT * 4);
    engine.tick(room.state);
    if (room.state.time % 1 === 0 || room.state.phase === "end") capture(room);
  }
  assert.equal(room.state.phase, "end");
  delete room.state.rng;
  catalog.recover(structuredClone(room), room.id);
  room.history.pop();
  assert.throws(() => catalog.recover(room, room.id), /Invalid Midway replay/);
});
