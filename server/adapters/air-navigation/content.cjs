"use strict";

const assert = require("node:assert/strict");

const scenarioId = "t05a-circuit";
const actions = Object.freeze(["advance", "circle"]);

// T03 reads and resolves the references. This exercise has only individual
// aircraft, no configurable type fields and no graphical resources.
function instances(deployment) {
  assert.ok(Array.isArray(deployment.aircraft), "Expected an aircraft list");
  assert.ok(Object.keys(deployment).every(key =>
    ["schemaVersion", "id", "aircraft", "unitOverrides"].includes(key)), "Unexpected deployment field");
  return deployment.aircraft;
}

function validateDefinition({ manifest, deployment, units, elements, map, objectives, balance }) {
  assert.ok(manifest.ruleset === "test.air-navigation" && manifest.rulesVersion === 1,
    "Unsupported air navigation ruleset or version");
  assert.equal(manifest.id, scenarioId, "Only the T05A exercise is supported");
  assert.deepEqual(manifest.modes, ["local"], "Expected local mode only");

  const aircraft = instances(deployment);
  assert.equal(aircraft.length, 2, "Two aircraft required");
  assert.deepEqual(aircraft.map(entry => entry.id), ["luna", "sol"], "Invalid T05A participants or turn order");
  const glider = units["test.glider"];
  assert.equal(glider?.kind, "air", "Invalid glider");
  assert.ok(Array.isArray(glider.capabilities) && glider.capabilities.length === actions.length &&
    actions.every(action => glider.capabilities.includes(action)), "Invalid flight capabilities");

  const { route, rounds } = objectives;
  assert.equal(rounds, 2, "Two rounds required");
  assert.equal(balance.pointsPerBeacon, 1, "Expected one point per beacon");
  assert.ok(Array.isArray(map.beacons) && map.beacons.length === 2 &&
    Array.isArray(route) && route.length === 2 && new Set(route).size === 2 &&
    route.every(id => typeof id === "string" && id.trim() && map.beacons.includes(id)), "Invalid beacon route");

  return aircraft.map(entry => {
    assert.deepEqual(Object.keys(entry).sort(), ["id", "typeId"], "Expected an individual glider");
    const { id, typeId } = entry;
    const traceId = manifest.id + ".instance." + id;
    assert.ok(typeId === "test.glider" && elements.get(traceId) === typeId, "Invalid glider: " + id);
    return { id, typeId, traceId };
  });
}

module.exports = {
  scenarioId, actions, instances, overrideFields: new Set(), loadArtwork: () => ({}), validateDefinition
};
