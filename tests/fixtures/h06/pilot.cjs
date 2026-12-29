"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { library, localServer, midway } = require("../../scenario-fixture.cjs");
const { m04 } = require("../t07/pilot.cjs");
const { loadScenario } = require("../../../server/scenario-content.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");

const air = "battle-of-britain-1940";
const core = path.resolve(__dirname, "../../..");
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600, flag: "wx" });

function inputs(historical) {
  assert.ok(process.env.WEBSITE_DIR && process.env.LIBRARY_DIR, "Set WEBSITE_DIR and LIBRARY_DIR to source exports");
  const source = path.resolve(process.env.WEBSITE_DIR);
  const stage = path.join(source, "scripts", historical ? "stage-historical-pilot.cjs" : "stage-family-pilot.cjs");
  const basePath = process.env.H06_BASE_PATH ?? "/pilot";
  assert.match(basePath, /^(?:\/[a-zA-Z0-9_-]+)+$/);
  const missing = [];
  function need(task, file) {
    if (!fs.existsSync(file)) missing.push(task + " " + file);
  }
  need("Library", path.join(library, "scenarios", midway, "scenario.json"));
  need(historical ? "H05" : "T04C", stage);
  if (historical) {
    need("H01", path.join(library, "scenarios", air, "scenario.json"));
    for (const name of ["content.cjs", "simulation.cjs"]) {
      need("H02", path.join(core, "server/adapters/historical-air", name));
    }
    const server = path.join(core, "server");
    if (!fs.readdirSync(server, { recursive: true }).some(name => name.endsWith(".cjs") &&
      fs.readFileSync(path.join(server, name), "utf8").includes("HISTORICAL_PILOT_PLAYERS_FILE"))) {
      missing.push("H03 historical pilot configuration in Core");
    }
    for (const name of ["index.html", "assets.json"]) need("H04", path.join(core, "interface/historical-air", name));
  }
  if (missing.length) throw new Error("Missing pilot inputs:\n" + missing.join("\n"));
  assert.equal(definitionFor(loadScenario(library, midway)).sha256, m04, "Midway M04 changed");
  return { source, stage, basePath };
}

async function startPilot(t, historical) {
  const { source, stage, basePath } = inputs(historical);
  const p = await localServer(t, { basePath, payments: true, prepare({ root, users, host, store }) {
    const catalogFile = path.join(root, "catalog.json");
    const catalog = [{ id: midway, launchBase: "./", libraryDir: library }];
    const settings = { MIDWAY_V07_REFERENCE_ASSETS: "1" };
    host.subscriptions = { [midway]: host.subscriptions[midway] };
    if (historical) {
      const lw = "supabase:" + users["one@example.test"];
      settings.HISTORICAL_PILOT_PLAYERS_FILE = path.join(root, "players.json");
      write(settings.HISTORICAL_PILOT_PLAYERS_FILE, { raf: "supabase:" + users["host@example.test"], lw });
      host.subscriptions[air] = { ...host.subscriptions[midway] };
      store.accounts[lw] = { enabled: true, subscriptions: { [air]: { ...host.subscriptions[air] } } };
      catalog.push({ id: air, launchBase: "britain/", libraryDir: library });
    }
    write(catalogFile, catalog);
    const website = path.join(root, "website");
    execFileSync(process.execPath, [stage, website], { cwd: source, timeout: 30000,
      env: { TEMP: root, TMP: root, TMPDIR: root } });
    assert.ok(fs.existsSync(path.join(website, "index.html")));
    return { website, catalogFile, settings };
  } });
  return Object.assign(p, { basePath, home: () => p.origin + basePath + "/web/" });
}

module.exports = { air, historicalPilot: t => startPilot(t, true), midwayOnly: t => startPilot(t, false) };
