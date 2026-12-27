"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadScenario } = require("../../../server/scenario-content.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");
const { fixture, library, midway, temporary } = require("../../scenario-fixture.cjs");
const { openExercise } = require("../t06e/midway.cjs");

const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2";

function exercise(t, id, scenario) {
  const directory = temporary(t);
  let room = openExercise(directory, id, scenario, true);
  function recover() {
    const before = room.current("ada");
    room.save();
    room = openExercise(directory, id, loadScenario(library, midway));
    assert.deepEqual(room.current("ada"), before);
  }
  const other = room.current("bea");
  const live = [];
  function capture(label, expected) {
    const units = room.current("ada");
    const family = units.filter(u => u.counter.entryId === first);
    assert.deepEqual(family.map(({ counter: c, elements }) =>
      [c.part?.index, c.part?.total, c.assignmentId, elements.length]), expected);
    assert.deepEqual(room.current("bea"), other);
    assert.deepEqual(room.replay("bea"), [{ time: 0, units: other }]);
    live.push({ label, units });
    return family;
  }

  const [{ ref: from, elements }] = capture("opening", [[undefined, undefined, "yorktown", 13]]);
  room.order("ada", { kind: "split", from, elements: elements.slice(7) });
  const split = [[1, 2, "yorktown", 7], [2, 2, "yorktown", 6]];
  const [, { ref: to }] = capture("split", split);
  room.order("ada", { kind: "reassign", from: to, assignmentId: "midway" });
  recover();
  capture("pending", split);
  assert.deepEqual(live.at(-1).units, live[1].units);
  assert.equal(room.replay("ada").length, 2);
  room.confirmAssignment(to, "midway");
  capture("confirmed", [split[0], [2, 2, "midway", 6]]);
  room.order("ada", { kind: "reassign", from, assignmentId: "midway" });
  room.confirmAssignment(from, "midway");
  capture("both", [[1, 2, "midway", 7], [2, 2, "midway", 6]]);
  room.order("ada", { kind: "reorganize", from, to, elements: [elements[0]] });
  capture("reorganized", [[1, 2, "midway", 6], [2, 2, "midway", 7]]);
  room.order("ada", { kind: "merge", from, to });
  recover();
  const [survivor] = capture("reunited", [[undefined, undefined, "midway", 13]]);
  assert.deepEqual(survivor.ref, to);
  assert.equal(survivor.parentId, first);
  assert.deepEqual(live[0].units.slice(0, 2).map(u => u.ref.instanceId), [first, second]);
  assert.notEqual(to.instanceId, first);
  for (const { units } of live) {
    assert.deepEqual(units.find(u => u.counter.entryId === second), live[0].units[1]);
    for (const unit of units.filter(u => u.counter.entryId === first)) {
      assert.deepEqual(unit.ref, unit.parentId ? to : from);
    }
  }

  // Pending requests produce no extra replay frame. Use live observations as
  // the oracle, but deliver the independently recovered history to the UI.
  const history = live.filter(step => step.label !== "pending");
  const replay = room.replay("ada");
  assert.deepEqual(replay, history.map(({ units }) => ({ time: 0, units })));
  return {
    us: { live, history, replay },
    jp: { live: [{ label: "opening", units: other }], replay: room.replay("bea") }
  };
}

// T06E carries no flight geometry. Put the three VF-3 markers near one
// another in open water and leave the independent island group on the ground.
// Coordinates, headings and counts per displayed flight are test inputs.
function flight(game, { ref, elements, counter }) {
  const original = game.flights[counter.entryId];
  const id = ref.instanceId, count = elements.length;
  const item = { ...original, id, counter, count, initial: count,
    base: counter.assignmentId, home: counter.assignmentId };
  if (counter.entryId === "midway-wildcat-1") return item;
  const pos = game.human === "jp" ? { x: 190, y: 100 } :
    id === first ? { x: 83, y: 100 } : id === second ? { x: 79, y: 96 } : { x: 87, y: 104 };
  item.state = "air";
  item.elements = [{ id: id + "-air", group: id, count, status: "air", pos, heading: .8,
    kind: "patrol", fuel: 80, route: [], returning: false, engagement: false }];
  return item;
}

function responses(seed, steps) {
  const { game, roomId, scenario, definition, saveVersion, historyVersion } = seed;
  const flights = units => units.map(unit => flight(game, unit));
  const live = steps.live.map(({ units }, version) => ({
    ...seed, version, paused: true, pauseReason: "manual",
    game: { ...game, phase: "play", flights: Object.fromEntries(flights(units).map(f => [f.id, f])) }
  }));
  const end = { ...live.at(-1), version: live.length,
    game: { ...live.at(-1).game, phase: "end", results: { winner: "draw", us: 0, jp: 0 } } };
  const frames = steps.replay.map(({ time, units }) => ({
    time, ships: Object.values(game.bases), contacts: { us: [], jp: [] }, midwayIntel: game.midwayIntel,
    flights: flights(units).map(({ elements, ...f }) => ({
      ...f, airborne: elements, pos: elements[0]?.pos ?? null, heading: elements[0]?.heading ?? 0
    }))
  }));
  const replay = { roomId, scenario, definition, saveVersion, historyVersion, frames, reports: [], audit: [] };
  for (const base of Object.values(game.bases)) {
    if (base.side !== game.human) assert.ok(base.island && !base.counter, "Only the public island may cross sides");
  }
  for (const frame of frames) assert.ok(frame.flights.every(f => f.side === game.human));
  const foreign = game.human === "jp" ? /wildcat|yorktown|VF-3|us-navy-air/i : /akagi|A6M2|jp-navy-air/i;
  assert.ok(!foreign.test(JSON.stringify({ live, end, replay })), "Unexpected opposing unit in seat data");
  return { live, end, replay };
}

async function setup(t, options) {
  const scenario = loadScenario(library, midway);
  assert.ok(scenario.map.chart, "Use Library M04");
  const server = await fixture(t, options);
  const us = await server.login("host"), jp = await server.login("one");
  const { data: { id } } = await server.request("/pilot/api/partidas", us,
    { scenarioId: midway, mode: "pvp", side: "us", speed: 1 }, 201);
  const api = "/pilot/api/partida/" + id;
  const { data: { invite } } = await server.request(api + "/estado", us);
  await server.request(api + "/entrar", jp, { invite });
  const steps = exercise(t, id, scenario);
  const seats = {};
  for (const [side, cookie] of Object.entries({ us, jp })) {
    const { data: seed } = await server.request(api + "/estado", cookie);
    assert.equal(seed.game.human, side);
    assert.equal(seed.definition.sha256, definitionFor(scenario).sha256);
    for (const unit of steps[side].live[0].units) {
      assert.deepEqual(JSON.parse(JSON.stringify(unit.counter)), seed.game.flights[unit.ref.instanceId].counter);
      assert.equal(unit.counter.part, undefined);
    }
    seats[side] = { side, cookie, ...steps[side], data: responses(seed, steps[side]) };
  }
  const read = file => fs.readFileSync(path.join(library, file), "utf8");
  const profiles = JSON.parse(read("units/visual-profiles.json"));
  const wildcat = JSON.parse(read("units/air/wildcat.json"));
  const silhouette = scenario.artwork[wildcat.key];
  assert.ok(read(wildcat.silhouette).includes('d="' + silhouette + '"'));
  const profileId = profiles.defaults["us-navy-air"];
  const { face, ink } = scenario.colors?.counterPalettes?.usAir ?? wildcat.colors ?? profiles.profiles[profileId];
  return { seats, api, origin: server.origin, url: server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway,
    profile: { id: profileId, face, ink }, silhouette, sha256: definitionFor(scenario).sha256 };
}

module.exports = { setup, first, second };
