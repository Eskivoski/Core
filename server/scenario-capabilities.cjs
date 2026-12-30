"use strict";

const organization = require("./adapters/midway-1942/organization.cjs");
const { supportsRules } = require("./adapters/midway-1942/content.cjs");
const { isV07Definition } = require("./adapters/midway-1942/simulation.cjs");
const { floatplaneBase } = require("../engine/modules/aeronaval/flight-operations.js");
const { projectClassifications } = require("./adapters/midway-1942/counters.cjs");

const ids = entries => entries.map(entry => entry.id);

function aeronaval(context, demo, modes) {
  const { engine, scenario } = context;
  const state = engine.create({ demo });
  const bases = Object.values(state.bases);
  const flights = Object.values(state.flights);
  const type = group => engine.TYPES[group.type];
  const fighters = flights.filter(g => engine.validOrder(state, g, { kind: "patrol" }));
  const features = {
    routes: ids(flights),
    patrol: ids(fighters),
    escort: ids(fighters.filter(g => flights.some(target =>
      engine.validOrder(state, g, { kind: "escort", target: target.id })))),
    search: ids(flights.filter(g => type(g).scout)),
    navalStrike: ids(flights.filter(g => type(g).strike > 0)),
    airfieldStrike: ids(flights.filter(g => engine.validOrder(state, g,
      { kind: "attack", target: scenario.objectives.airfieldVictoryTarget }))),
    fleet: ids(bases.filter(b => !b.island && b.speed > 0)),
    decks: ids(bases.filter(b => b.kind === "carrier" && engine.carrierCapacity(b) > 0)),
    cruisers: ids(bases.filter(b => b.kind === "cruiser")),
    floatplanes: ids(flights.filter(g => bases.some(b => floatplaneBase(type(g), g.side, b)))),
    // This narrower question has a concrete answer without inventing a flight
    // position, a target contact or a future deck state.
    initialTransfer: ids(flights.filter(g => bases.some(b =>
      engine.validOrder(state, g, { kind: "transfer", target: b.id }))))
  };
  // The pilot's own eligibility check includes opening orders, strength and
  // provenance. Only a live room can offer an operation on a specific part.
  const candidates = [...organization.entries(context, demo).keys()];
  const classifications = projectClassifications(scenario, bases, flights);
  const byRole = new Map();
  const byPrimaryRole = new Map();
  function add(index, role, id) {
    if (!index.has(role)) index.set(role, []);
    index.get(role).push(id);
  }
  for (const [id, { roles, primaryRole }] of classifications) {
    add(byPrimaryRole, primaryRole, id);
    for (const role of roles) add(byRole, role, id);
  }
  return {
    kind: demo ? "demo" : "full", modes,
    features: Object.fromEntries(Object.entries(features).filter(([, units]) => units.length)),
    ...(classifications.size ? { classification: {
      byRole: Object.fromEntries(byRole), byPrimaryRole: Object.fromEntries(byPrimaryRole)
    } } : {}),
    experimental: candidates.length ? { organization: candidates } : {}
  };
}

// Accept the validated context of a catalog revision (or the equivalent
// scenario + createSimulation result). Return instance references only.
// Never use this private, two-sided inventory to authorize a player action.
function readCapabilities(context) {
  const { scenario, modes } = context;
  const { ruleset, rulesVersion } = scenario.manifest;
  const variants = [];
  if (supportsRules(scenario.manifest) || isV07Definition(scenario)) {
    const full = modes.filter(mode => mode === "ai" || mode === "pvp");
    if (full.length) variants.push(aeronaval(context, false, full));
    if (modes.includes("demo")) variants.push(aeronaval(context, true, ["demo"]));
  } else if (ruleset === "air.sector" && rulesVersion === 1 && modes.includes("local")) {
    // The adapter requires commit on every deployed type, in either supported
    // capability format. Opening actions alone would omit the second seat.
    variants.push({ kind: "local", modes: ["local"],
      features: { commit: ids(scenario.deployment.aircraft) }, experimental: {} });
  } else {
    throw new Error("Unsupported capability ruleset or mode");
  }
  return { ruleset, rulesVersion, variants };
}

module.exports = { readCapabilities };
