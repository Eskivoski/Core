"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadScenario } = require("../server/scenario-content.cjs");

const scenarioId = "midway-1942";
const profilePath = "scenarios/" + scenarioId + "/deployment/balance-v07-profiles.json";
const roles = new Set(["fighter", "dive-bomber", "torpedo-bomber", "reconnaissance",
  "reconnaissance-seaplane", "level-bomber"]);
const measures = ["cruiseKnots", "maxKnots", "fuelNm", "serviceMinutes", "seaDetectionNm", "airDetectionNm"];
const profileFields = ["alias", ...measures, "role", "scout", "defense", "damage"];
const damageFields = new Set(["fighter", "strike", "land"]);
const record = value => value && Object.getPrototypeOf(value) === Object.prototype;

function exactFields(value, fields) {
  return record(value) && Object.keys(value).length === fields.length &&
    fields.every(field => Object.hasOwn(value, field));
}

function validateProfiles(data, { deployment, units }) {
  assert.ok(exactFields(data, ["schemaVersion", "id", "flightProfiles", "deckCapacity"]),
    "Invalid v.07 profile bundle fields");
  assert.equal(data.schemaVersion, 1, "Unsupported v.07 profile bundle schema");
  assert.equal(data.id, scenarioId + ".balance-v07-profiles", "Invalid v.07 profile bundle ID");

  const { flightProfiles, deckCapacity } = data;
  assert.ok(record(flightProfiles), "Invalid v.07 flight profiles");
  const aircraftIds = new Set(deployment.groups.map(group => group.typeId));
  assert.equal(aircraftIds.size, 16, "Expected 16 Midway aircraft IDs");
  const aliases = new Set();
  for (const [id, profile] of Object.entries(flightProfiles)) {
    assert.ok(aircraftIds.has(id) && units[id].kind === "aircraft", "Unexpected aircraft profile: " + id);
    assert.ok(exactFields(profile, profileFields), "Invalid aircraft profile fields: " + id);
    assert.ok(typeof profile.alias === "string" && /^[a-z][a-zA-Z0-9]*$/.test(profile.alias),
      "Invalid aircraft alias: " + id);
    assert.ok(!aliases.has(profile.alias), "Duplicate aircraft alias: " + profile.alias);
    aliases.add(profile.alias);
    for (const measure of measures) {
      assert.ok(Number.isFinite(profile[measure]) && profile[measure] > 0, "Invalid " + measure + ": " + id);
    }
    assert.ok(profile.cruiseKnots <= profile.maxKnots, "Cruise exceeds maximum speed: " + id);
    assert.ok(roles.has(profile.role) && typeof profile.scout === "boolean", "Invalid aircraft role or scout flag: " + id);
    assert.ok(Number.isFinite(profile.defense) && profile.defense >= 0 && profile.defense <= 1,
      "Invalid aircraft defense: " + id);
    assert.ok(record(profile.damage) && Object.entries(profile.damage).every(([key, value]) =>
      damageFields.has(key) && Number.isFinite(value) && value >= 0), "Invalid aircraft damage: " + id);
  }
  for (const id of aircraftIds) {
    assert.ok(Object.hasOwn(flightProfiles, id), "Missing aircraft profile: " + id);
    assert.equal(flightProfiles[id].alias, units[id].key, "Aircraft alias differs from the Library key: " + id);
  }

  assert.ok(exactFields(deckCapacity, ["unit", "byCarrierId"]) && deckCapacity.unit === "aircraft" &&
    record(deckCapacity.byCarrierId), "Deck capacities require a single aircraft unit and a carrier ID map");
  const carrierIds = new Set(deployment.surface.filter(entry => units[entry.typeId].kind === "carrier")
    .map(entry => entry.id));
  assert.equal(carrierIds.size, 7, "Expected seven Midway carrier IDs");
  for (const [id, count] of Object.entries(deckCapacity.byCarrierId)) {
    assert.ok(carrierIds.has(id), "Unexpected carrier capacity: " + id);
    assert.ok(Number.isSafeInteger(count) && count > 0, "Expected a positive aircraft count for " + id);
  }
  for (const id of carrierIds) {
    assert.ok(Object.hasOwn(deckCapacity.byCarrierId, id), "Missing carrier capacity: " + id);
  }
}

function loadCandidateProfiles(library, scenario = loadScenario(library, scenarioId)) {
  const data = JSON.parse(fs.readFileSync(path.join(library, profilePath), "utf8"));
  validateProfiles(data, scenario);
  return data;
}

if (require.main === module) {
  if (process.argv.length !== 3) {
    console.error("Usage: node scripts/validate-midway-v07-profiles.cjs LIBRARY_DIR");
    process.exitCode = 2;
  } else {
    try {
      const { flightProfiles, deckCapacity } = loadCandidateProfiles(process.argv[2]);
      console.log("Validated " + Object.keys(flightProfiles).length + " aircraft profiles and " +
        Object.keys(deckCapacity.byCarrierId).length + " aircraft deck limits");
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}

module.exports = { loadCandidateProfiles, profilePath };
