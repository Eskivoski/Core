"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { library, localServer, midway } = require("../../scenario-fixture.cjs");

const circuit = "t05a-circuit";
const m04 = "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de";
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });

function inputs() {
  const core = path.resolve(process.env.T07_CORE_DIR || path.join(__dirname, "../../.."));
  const source = path.resolve(process.env.WEBSITE_DIR || path.join(__dirname, "../../../../Website"));
  const basePath = process.env.T07_BASE_PATH ?? "/pilot";
  assert.match(basePath, /^(?:\/[a-zA-Z0-9_-]+)+$/, "Expected T07_BASE_PATH like /pilot");
  const stage = path.join(source, "scripts/stage-family-pilot.cjs");
  const serverFile = path.join(core, "server/server.cjs");
  const gliders = path.join(core, "tests/fixtures/t05a");
  const missing = [];
  if (!fs.existsSync(stage)) missing.push("T04C: set WEBSITE_DIR to a Website checkout containing " + stage);
  for (const [task, file, marker] of [
    ["Core", "server/server.cjs"],
    ["T05H", "server/rooms/circuit-pilot.cjs"],
    ["T06H", "server/rooms/midway-organization.cjs"],
    ["T05I", "interface/circuit/index.html"],
    ["T05I", "interface/circuit/assets.json"],
    ["M07-27", "interface/web/v07/session.js", "createBoard"],
    ["T05A", "tests/fixtures/t05a/scenarios/t05a-circuit/scenario.json"]
  ]) {
    const full = path.join(core, file);
    if (!fs.existsSync(full) || (marker && !fs.readFileSync(full, "utf8").includes(marker))) {
      missing.push(task + ": " + file + (marker ? " with #" + marker : ""));
    }
  }
  if (!fs.existsSync(path.join(library, "scenarios", midway, "scenario.json"))) missing.push("LIBRARY_DIR: Library M04");
  if (missing.length) {
    throw new Error("T07 needs the combined pilot. Check T07_CORE_DIR (" + core + ")\n- " + missing.join("\n- "));
  }
  const { loadScenario } = require(path.join(core, "server/scenario-content.cjs"));
  const { definitionFor } = require(path.join(core, "server/room-format.cjs"));
  assert.equal(definitionFor(loadScenario(library, midway)).sha256, m04, "Set LIBRARY_DIR to Library M04 (86f72bd)");
  return { serverFile, source, stage, basePath, gliders };
}

async function pilot(t) {
  const { serverFile, source, stage, basePath, gliders } = inputs();
  let catalogFile, entries;
  const server = await localServer(t, { serverFile, basePath, payments: true,
    prepare({ root, users, host, store }) {
      // Only the host gets a P1 developer session. Sol has just the
      // circuit grant, and "one" must use a sponsored Midway invitation.
      const players = { luna: "supabase:" + users["host@example.test"], sol: "supabase:" + users["two@example.test"] };
      host.subscriptions = { [midway]: host.subscriptions[midway], [circuit]: { ...host.subscriptions[midway] } };
      store.accounts[players.sol] = { enabled: true, subscriptions: { [circuit]: { ...host.subscriptions[circuit] } } };
      const roster = path.join(root, "players.json");
      write(roster, players);
      catalogFile = path.join(root, "catalog.json");
      entries = [{ id: midway, launchBase: "./", libraryDir: library },
        { id: circuit, launchBase: "circuit/", libraryDir: gliders }];
      write(catalogFile, entries);
      const website = path.join(root, "website");
      execFileSync(process.execPath, [stage, website], { cwd: source, timeout: 30000,
        env: { TEMP: root, TMP: root, TMPDIR: root } });
      assert.ok(fs.existsSync(path.join(website, "index.html")), "T04C did not stage the Website entry point");
      return { website, catalogFile, settings: {
        MIDWAY_V07_REFERENCE_ASSETS: "1", CIRCUIT_PILOT_PLAYERS_FILE: roster, MIDWAY_PILOT_ORGANIZATION: "1"
      } };
    }
  });
  async function changeCircuit(restore) {
    await server.stop();
    if (restore) write(catalogFile, entries);
    else {
      // Change only a private copy. The prior fingerprint is now absent.
      const copy = path.join(server.root, "reversed");
      fs.cpSync(gliders, copy, { recursive: true, dereference: true });
      const file = path.join(copy, "scenarios", circuit, "objectives.json");
      const goals = JSON.parse(fs.readFileSync(file));
      goals.route.reverse();
      write(file, goals);
      write(catalogFile, [entries[0], { ...entries[1], libraryDir: copy }]);
    }
    await server.start();
  }
  return Object.assign(server, { basePath, changeCircuit, home: () => server.origin + basePath + "/web/" });
}

module.exports = { pilot, midway, circuit, m04 };
