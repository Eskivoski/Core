"use strict";

const { isDeepStrictEqual: same } = require("node:util");
const content = require("./content.cjs");

function createSimulation(scenario) {
  const { bases, sectors, units } = content.validateDefinition(scenario);
  const { rounds } = scenario.objectives;
  const { pointsPerRound } = scenario.balance;
  const choices = Object.fromEntries(content.seats.map(seat => [seat,
    units.filter(unit => unit.side === seat).flatMap(unit =>
      sectors.map(sector => ({ action: "commit", unitId: unit.id, sectorId: sector.id })))
  ]));

  function create(mode = "local") {
    if (mode !== "local") throw new Error("Unsupported mode");
    return { mode, state: {
      phase: "play", round: 1, active: "lw", scores: { raf: 0, lw: 0 }, winner: null,
      pending: null, resolved: []
    }, history: [] };
  }

  function advance(state, { unitId, sectorId }) {
    const choice = { unitId, sectorId };
    if (state.active === "lw") return { ...state, active: "raf", pending: choice };

    const { round, pending: lw, scores } = state;
    const winner = lw.sectorId === sectorId ? "raf" : "lw";
    const next = {
      ...state, active: "lw", pending: null,
      scores: { ...scores, [winner]: scores[winner] + pointsPerRound },
      resolved: [...state.resolved, { round, raf: choice, lw, winner }]
    };
    if (round < rounds) return { ...next, round: round + 1 };
    const { raf, lw: lwScore } = next.scores;
    return { ...next, phase: "finished", active: null,
      winner: raf === lwScore ? "draw" : raf > lwScore ? "raf" : "lw" };
  }

  function act(room, actor, order) {
    const { state } = room;
    if (state.phase !== "play" || actor !== state.active) throw new Error("Out of turn");
    const accepted = choices[actor].find(choice => same(choice, order));
    if (!accepted) throw new Error("Invalid order");
    const next = advance(state, accepted);
    room.history.push({ actor, order: { ...accepted } });
    room.state = next;
  }

  // Resolve labels from the room's validated definition only for the public log.
  const designations = new Map(units.map(unit => [unit.id, unit.designation]));
  function publicChoice({ unitId, sectorId }) {
    return { unitId, sectorId, designation: designations.get(unitId) };
  }

  function project(room, seat) {
    if (!content.seats.includes(seat)) throw new Error("Unknown seat");
    const { phase, round, active, scores, winner, resolved } = room.state;
    return structuredClone({
      scenarioId: content.scenarioId, phase, round, rounds, active, scores, winner, sectors,
      bases: bases.filter(base => base.side === seat),
      units: units.filter(unit => unit.side === seat),
      actions: active === seat ? choices[seat] : [],
      history: resolved.map(({ round, raf, lw, winner }) => ({
        round, raf: publicChoice(raf), lw: publicChoice(lw), winner
      }))
    });
  }

  // Replay private orders through the same transition, including half rounds.
  // Never emit a diff containing a hidden choice or repair a divergent save.
  function restore(room, legacy) {
    if (legacy) throw new Error("Historical air requires a versioned room");
    if (room.mode !== "local") throw new Error("Unsupported mode");
    if (!Array.isArray(room.history) || room.history.length > rounds * 2) throw new Error("Invalid history");
    const replay = create(room.mode);
    for (const event of room.history) act(replay, event?.actor, event?.order);
    if (!same(room.history, replay.history)) throw new Error("Invalid history");
    if (!same(room.state, replay.state)) throw new Error("Inconsistent historical air state");
  }

  return { engine: { create, act, project }, modes: [...scenario.manifest.modes], restore };
}

module.exports = { createSimulation };
