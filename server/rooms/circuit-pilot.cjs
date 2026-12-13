"use strict";

const { definePilot } = require("./local-pilot.cjs");
const { scenarioId } = require("../adapters/air-navigation/content.cjs");

module.exports = definePilot({
  name: "Circuit", scenarioId, seats: ["luna", "sol"],
  playersFile: "CIRCUIT_PILOT_PLAYERS_FILE", saveDir: "circuit",
  clientDir: "circuit", marker: "{{CIRCUIT_BASE_PATH}}"
});
