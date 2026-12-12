"use strict";

const assert = require("node:assert/strict");
const { isDeepStrictEqual } = require("node:util");
const { loadScenario } = require("../../scenario-content.cjs");
const { createRoomFormat } = require("../../room-format.cjs");
const content = require("./content.cjs");

function createSimulation(scenario) {
  const aircraft = content.validateDefinition(scenario);
  const { manifest, objectives, balance } = scenario;
  const route = [...objectives.route];
  const { rounds } = objectives;
  const { pointsPerBeacon } = balance;
  const pilots = aircraft.map(entry => entry.id);
  const turnLimit = rounds * pilots.length;
  const capabilities = {
    modules: ["map", "selection", "orders", "scoreboard", "history", "result"],
    actions: content.actions
  };

  function stateAt(turn, progress) {
    if (turn < turnLimit) {
      return { phase: "play", round: 1 + Math.floor(turn / pilots.length),
        active: pilots[turn % pilots.length], progress, result: null };
    }
    const [a, b] = pilots;
    const result = progress[a] === progress[b]
      ? { outcome: "draw", winner: null, reason: "equal-beacons" }
      : { outcome: "victory", winner: progress[a] > progress[b] ? a : b, reason: "more-beacons" };
    return { phase: "finished", round: rounds, active: null, progress, result };
  }

  function create(mode = "local") {
    assert.equal(mode, "local", "Unsupported mode");
    const progress = Object.fromEntries(pilots.map(id => [id, 0]));
    return { mode, state: stateAt(0, progress), history: [] };
  }

  // Both the projection and the command handler use these exact choices.
  function choices(game, id) {
    if (game.state.phase === "finished" || game.history.filter(event => event.actor === id).length >= rounds) return [];
    return [{ action: "advance", target: route[game.state.progress[id]] }, { action: "circle" }];
  }

  function act(game, actor, order) {
    const { state, history } = game;
    assert.equal(state.phase, "play", "Circuit finished");
    assert.equal(actor, state.active, "Out of turn");
    const accepted = choices(game, actor).find(choice => isDeepStrictEqual(choice, order));
    assert.ok(accepted, "Invalid action or target");
    const progress = { ...state.progress };
    if (accepted.action === "advance") progress[actor]++;
    history.push({ actor, order: accepted });
    game.state = stateAt(history.length, progress);
  }

  function project(game, viewer) {
    assert.ok(pilots.includes(viewer), "Unknown participant");
    const { mode, state: { phase, round, active, progress, result }, history } = game;
    return structuredClone({
      scenarioId: content.scenarioId, mode, capabilities, phase, round, rounds, active, route, pointsPerBeacon,
      aircraft: aircraft.map(entry => {
        const { id } = entry;
        const visited = progress[id];
        const actions = viewer === id ? choices(game, id).map(order => ({
          order, enabled: active === id, reason: active === id ? null : "waiting-for-turn"
        })) : [];
        return { ...entry, visited, position: route[visited - 1] ?? null, next: route[visited] ?? null,
          score: visited * pointsPerBeacon, actions };
      }),
      history, result
    });
  }

  // T03 checks the exact definition and format first. Reuse live validation
  // for every recorded action, including the last turn of a finished game.
  function restore(room, legacy) {
    assert.ok(!legacy, "The circuit requires a versioned room");
    assert.equal(room.mode, "local", "Unsupported mode");
    assert.ok(Array.isArray(room.history) && room.history.length <= turnLimit, "Invalid circuit history");
    const replay = create(room.mode);
    for (const { actor, order } of room.history) act(replay, actor, order);
    assert.deepEqual(room.history, replay.history, "Invalid circuit history");
    assert.deepEqual(room.state, replay.state, "Inconsistent circuit state");
  }

  return { engine: { create, act, project }, modes: [...manifest.modes], restore };
}

function loadCircuit(library) {
  const scenario = loadScenario(library, content.scenarioId, content);
  const { engine, restore } = createSimulation(scenario);
  return { engine, format: createRoomFormat(scenario, restore) };
}

module.exports = { createSimulation, loadCircuit };
