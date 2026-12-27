"use strict";

const assert = require("node:assert/strict");
const { loadScenarioWithAdapter } = require("../../server/scenario-content.cjs");
const { selectAdapter } = require("../../server/scenario-adapters.cjs");
const { definitionFor } = require("../../server/room-format.cjs");
const { displayCounterProfile } = require("../../server/adapters/midway-1942/counters.cjs");
const { readCapabilities } = require("../../server/scenario-capabilities.cjs");

// Midway supplies canvas path data, not a ready-to-display image. Accept only
// finite coordinates in complete line/curve segments on the aircraft canvas.
function midwayImage(shape, ink) {
  assert.ok(typeof shape === "string" && shape.length <= 65536 && /^[Mm]/.test(shape), "Invalid aircraft shape");
  assert.match(ink, /^#[0-9a-f]{6}$/i);
  const arity = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, Z: 0 };
  const path = shape.trim().replace(/\s+/g, " ");
  const segment = /([MmLlHhVvCcSsQqTtZz])([+\-.,\d eE]*)/y;
  while (segment.lastIndex < path.length) {
    const match = segment.exec(path);
    assert.ok(match, "Invalid aircraft path command");
    const count = arity[match[1].toUpperCase()];
    const args = match[2].trim();
    const values = args.split(/ *, *| +|(?<![eE])(?=[+-])/);
    assert.ok(count === 0 ? !args : values.length % count === 0 &&
      values.every(value => value && Number.isFinite(Number(value))), "Invalid aircraft path coordinates");
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-18 -18 36 36" fill="' + ink +
    '"><path fill-rule="evenodd" d="' + path + '"/></svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

function midwayLabel(unit) {
  assert.match(unit.label, /^[^\s\p{C}](?:[^\p{C}]*[^\s\p{C}])?$/u, "Invalid Midway unit label");
  return unit.label;
}

function midwayModel(scenario) {
  const { deployment, objectives, units, counters, artwork } = scenario;
  const { fullMinutes, demoMinutes, airfieldVictoryTarget } = objectives;
  assert.ok([fullMinutes, demoMinutes].every(Number.isSafeInteger), "Unsafe Midway duration");
  const assigned = new Set(deployment.groups.map(group => group.base));
  const bases = deployment.surface.filter(entry => assigned.has(entry.id)).map(({ id, typeId, side }) =>
    ({ id, side, label: midwayLabel(units[typeId]) }));
  const sides = new Map(bases.map(base => [base.id, base.side]));
  const groups = deployment.groups.map(({ id, typeId, base, count, demoCount }) => {
    assert.ok(Number.isSafeInteger(count) && (demoCount === undefined || Number.isSafeInteger(demoCount)),
      "Unsafe Midway group count for " + id);
    const counter = counters.get(id);
    assert.ok(counter && counter.typeId === typeId && counter.origin === base, "Missing Midway counter for " + id);
    const { key, designation, affiliation } = counter;
    const side = sides.get(base);
    const { face, ink } = displayCounterProfile(scenario, counter);
    assert.ok(typeof key === "string" && Object.hasOwn(artwork, key), "Missing aircraft artwork for " + id);
    return {
      id, typeId, side, base, label: midwayLabel(units[typeId]), designation, affiliation,
      face, ink, silhouette: midwayImage(artwork[key], ink), count, ...(demoCount === undefined ? {} : { demoCount })
    };
  });
  return { family: "midway", objectives: { fullMinutes, demoMinutes, airfieldVictoryTarget }, bases, groups };
}

function airModel({ deployment, map, objectives, balance, counters }, engine) {
  const room = engine.create("local");
  const views = ["raf", "lw"].map(side => engine.project(room, side));
  const projectedBases = new Map(views.flatMap(view => view.bases.map(base => [base.id, base])));
  const projectedUnits = new Map(views.flatMap(view => view.units.map(unit => [unit.id, unit])));
  // Join both private views in source order. Never serialize a room, view or catalog entry.
  const bases = map.bases.map(({ id }) => {
    const { side, label } = projectedBases.get(id);
    return { id, side, label };
  });
  const groups = deployment.aircraft.map(({ id }) => {
    const { typeId, side, base, label, designation, face, ink, silhouette } = projectedUnits.get(id);
    return { id, typeId, side, base, label, designation, affiliation: counters.get(id).affiliation,
      face, ink, silhouette };
  });
  return { family: "air", objectives: { rounds: objectives.rounds },
    balance: { pointsPerRound: balance.pointsPerRound }, bases, groups };
}

function readModel(library, scenarioId) {
  const air = scenarioId === "battle-of-britain-1940";
  if (!air && scenarioId !== "midway-1942") throw new Error("Choose midway-1942 or battle-of-britain-1940.");
  const { scenario, adapter } = loadScenarioWithAdapter(library, scenarioId,
    identity => selectAdapter(identity, { enableHistoricalPilot: air }));
  const simulation = adapter.createSimulation(scenario);
  return { scenarioId, baseDefinitionSha256: definitionFor(scenario).sha256,
    ...(air ? airModel(scenario, simulation.engine) : midwayModel(scenario)),
    capabilities: readCapabilities({ scenario, ...simulation }) };
}

module.exports = { readModel };
