"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { pilotPlayers } = require("../server/rooms/historical-pilot.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { temporary, midway, library } = require("./scenario-fixture.cjs");

const id = "battle-of-britain-1940";
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

test("H03 requires a local catalog, mock authentication and exactly two different historical accounts", t => {
  const root = temporary(t);
  const roster = path.join(root, "roster.json");
  const players = { raf: "supabase:" + randomUUID(), lw: "supabase:" + randomUUID() };
  const env = {
    HISTORICAL_PILOT_PLAYERS_FILE: roster, SCENARIO_CATALOG_FILE: path.join(root, "catalog.json"),
    PUBLIC_ORIGIN: "http://127.0.0.1:8080", MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:8081"
  };
  write(roster, players);
  assert.equal(pilotPlayers({ CIRCUIT_PILOT_PLAYERS_FILE: roster }), null);
  assert.deepEqual(pilotPlayers(env), players);
  for (const change of [
    { NODE_ENV: "production" }, { HOST: "0.0.0.0" }, { TRUSTED_PROXY_IP: "127.0.0.1" },
    { MIDWAY_PILOT_LOGIN: "1" }, { MIDWAY_PUBLIC_DEMO_ONLY: "1" }, { PORT: "8081" },
    { PUBLIC_ORIGIN: "https://example.test" }, { MIDWAY_SUPABASE_AUTH_URL: "https://example.test" },
    { SCENARIO_CATALOG_FILE: "" }, { MIDWAY_SUPABASE_AUTH_URL: "" }
  ]) assert.throws(() => pilotPlayers({ ...env, ...change }), /Historical pilot/);
  for (const invalid of [null, {}, { raf: players.raf }, { ...players, lw: players.raf },
    { ...players, lw: "supabase:one" }, { ...players, lw: randomUUID() }, { ...players, sol: players.lw }]) {
    write(roster, invalid);
    assert.throws(() => pilotPlayers(env), /distinct test accounts/);
  }
});

test("H03 rejects untrusted opt-ins, scenario aliases and unknown rules before loading the adapter", t => {
  const root = temporary(t);
  const file = path.join(root, "catalog.json");
  const dir = path.join(root, "scenarios", id);
  const identity = { id, ruleset: "air.sector", rulesVersion: 1 };
  const enabled = { enableHistoricalPilot: true };
  const unsupported = /Unsupported ruleset or version/;
  fs.mkdirSync(dir, { recursive: true });
  write(path.join(dir, "scenario.json"), { schemaVersion: 1, version: 1, ...identity, ...enabled });
  write(file, [{ id: midway, launchBase: "./", libraryDir: library },
    { id, launchBase: "britain/", libraryDir: root, ...enabled }]);
  assert.throws(() => createCatalog({ file, ...enabled }), unsupported);
  assert.throws(() => createCatalog({ library: root, singleId: id }), unsupported);
  for (const options of [{ enableTestCircuit: true }, { enableHistoricalPilot: "true" }]) {
    assert.throws(() => createCatalog({ file }, options), unsupported);
  }
  for (const change of [{ id: midway }, { id: "another" }, { ruleset: "aeronaval.midway" },
    { ruleset: "test.air-navigation" }, { rulesVersion: 2 }]) {
    assert.throws(() => selectAdapter({ ...identity, ...change }, enabled), unsupported);
  }
  const circuit = { id: "t05a-circuit", ruleset: "test.air-navigation", rulesVersion: 1 };
  assert.throws(() => selectAdapter(circuit, enabled), unsupported);
  assert.equal(selectAdapter(circuit, true).content.scenarioId, circuit.id);
  assert.throws(() => selectAdapter(identity, true), unsupported);
});
