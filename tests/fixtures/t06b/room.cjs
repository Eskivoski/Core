"use strict";

// Paper Sky only. No catalog entry, live server or Midway recovery path.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const v8 = require("node:v8");
const { createRoomFormat } = require("../../../server/room-format.cjs");
const { openRoom } = require("../t06a/lineage.cjs");
const paperSky = require("../t06a/scenario.json");

function openPaperRoom(directory, id, { create = false, scenario = paperSky } = {}) {
  assert.match(id, /^[a-f0-9]{24}$/);
  const file = path.join(directory, id + ".bin");
  const { scenarioId, typeIds, allowReassignment, ...deployment } = scenario;
  const content = {
    manifest: { id: scenarioId, version: 1, ruleset: "test.lineage", rulesVersion: 1 },
    deployment, units: typeIds, balance: { allowReassignment }
  };

  // The journal is authoritative. Each private capture points to the exact
  // prefix to replay, including requests that have no visible effect yet.
  let model;
  const format = createRoomFormat(content, (room, legacy) => {
    assert.ok(!legacy, "No unversioned Paper Sky saves");
    const { state, history } = room;
    assert.equal(typeof state?.lineage, "string", "Missing lineage journal");
    model = openRoom(id, scenario, state.lineage);
    const { events } = JSON.parse(state.lineage);
    assert.ok(Array.isArray(history) && history.length === events.length + 1, "Incomplete history");
    for (const [at, frame] of history.entries()) {
      assert.equal(frame.at, at, "Invalid capture order");
      assert.ok(Number.isFinite(frame.time) &&
        (at === 0 ? frame.time === 0 : frame.time >= history[at - 1].time), "Invalid capture time");
    }
    assert.equal(state.time, history.at(-1).time, "Invalid room time");
  });

  let history;
  if (create) {
    assert.ok(!fs.existsSync(file), "Room already exists");
    model = openRoom(id, scenario);
    history = [{ time: 0, at: 0 }];
  } else {
    history = format.recover(v8.deserialize(fs.readFileSync(file)), id).history;
  }

  function capture(time, apply) {
    assert.ok(Number.isFinite(time) && time >= history.at(-1).time, "Invalid capture time");
    apply();
    history.push({ time, at: history.length });
  }

  function save() {
    const state = { time: history.at(-1).time, lineage: model.serialize() };
    const saved = { id, ...format.metadata, activeAt: Date.now(), state, history };
    fs.writeFileSync(file + ".tmp", v8.serialize(saved), { mode: 0o600 });
    fs.renameSync(file + ".tmp", file);
  }

  // Only expose changes in this participant's counters. Even the number of
  // other-side events (or the private cursor at a shared time) stays private.
  function replay(playerId) {
    const frames = [];
    for (const { time, at } of history) {
      const counters = model.view(playerId, at);
      if (!isDeepStrictEqual(counters, frames.at(-1)?.counters)) frames.push({ time, counters });
    }
    return frames;
  }

  return {
    order: (time, playerId, command) => capture(time, () => model.order(playerId, command)),
    confirmAssignment: (time, from, assignmentId) => capture(time, () => model.confirmAssignment(from, assignmentId)),
    current: playerId => model.view(playerId),
    replay, save
  };
}

module.exports = { openPaperRoom };
