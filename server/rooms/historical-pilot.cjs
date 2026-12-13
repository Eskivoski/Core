"use strict";

const { definePilot } = require("./local-pilot.cjs");

module.exports = definePilot({
  name: "Historical", scenarioId: "battle-of-britain-1940", seats: ["lw", "raf"],
  playersFile: "HISTORICAL_PILOT_PLAYERS_FILE", saveDir: "historical-air",
  clientDir: "historical-air", marker: "{{HISTORICAL_BASE_PATH}}"
});
