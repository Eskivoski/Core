"use strict";

const midway = require("./adapters/midway-1942/simulation.cjs");
const { projectCounters } = require("./adapters/midway-1942/counters.cjs");

const midwayAdapter = {
  content: require("./adapters/midway-1942/content.cjs"),
  supportsLegacy: require("./adapters/midway-1942/recovery.cjs").supportsLegacy,
  createSimulation(scenario) {
    return {
      ...midway.createSimulation(scenario),
      art: "const MidwayUnitArt = " + JSON.stringify(scenario.artwork) + ";\n",
      projectCounters: (bases, flights) => projectCounters(scenario, bases, flights)
    };
  }
};

// Both local pilots have fixed scenario IDs. Midway variants share the
// production rules and still go through the full Midway composition checks.
function selectAdapter({ id, ruleset, rulesVersion }, pilots = {}) {
  if (id === "t05a-circuit") {
    // Preserve the original boolean opt-in for direct circuit callers.
    const enabled = pilots === true || pilots.enableTestCircuit === true;
    if (enabled && ruleset === "test.air-navigation" && rulesVersion === 1) {
      return {
        content: require("./adapters/air-navigation/content.cjs"),
        createSimulation: require("./adapters/air-navigation/simulation.cjs").createSimulation
      };
    }
  } else if (id === "battle-of-britain-1940") {
    if (pilots.enableHistoricalPilot === true && ruleset === "air.sector" && rulesVersion === 1) {
      return {
        content: require("./adapters/historical-air/content.cjs"),
        createSimulation: require("./adapters/historical-air/simulation.cjs").createSimulation
      };
    }
  } else if (ruleset === "aeronaval.midway" && [1, 2, 3, 4].includes(rulesVersion)) {
    return midwayAdapter;
  }
  throw new Error("Unsupported ruleset or version: " + ruleset + " v" + rulesVersion + " for " + id);
}

module.exports = { selectAdapter };
