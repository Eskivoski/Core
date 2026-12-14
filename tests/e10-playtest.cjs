"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { localServer, midway } = require("./scenario-fixture.cjs");
const { air } = require("./fixtures/h06/pilot.cjs");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { flag: "wx", mode: 0o600 });

function revisions(library) {
  return [midway, air].map(id => {
    try {
      const { scenario, adapter } = loadScenarioWithAdapter(library, id, identity =>
        selectAdapter(identity, { enableHistoricalPilot: id === air }));
      adapter.createSimulation(scenario);
      const { fullMinutes, demoMinutes, rounds } = scenario.objectives;
      if (id === midway) {
        assert.ok([fullMinutes, demoMinutes].every(Number.isSafeInteger), "Expected safe integer minutes");
      }
      const duration = id === air ? rounds + " rounds" : fullMinutes + " min full, " + demoMinutes + " min demo";
      return { id, version: scenario.manifest.version, sha256: definitionFor(scenario).sha256, duration };
    } catch (error) {
      throw new Error(id + " validation failed: " + error.message);
    }
  });
}

// Keep a single revision for the lifetime of the saves, including restarts.
function snapshot(draft, library) {
  for (const name of ["units", "scenarios/" + midway, "scenarios/" + air]) {
    fs.cpSync(path.join(draft, name), path.join(library, name), {
      recursive: true,
      filter(file) {
        const info = fs.lstatSync(file);
        assert.ok(info.isFile() || info.isDirectory(), "Expected plain draft files and directories");
        return info.isDirectory() || /\.(json|svg)$/.test(file);
      }
    });
  }
}

async function run(args) {
  if (args.length !== 2 || args.some(arg => !arg || arg.startsWith("--"))) {
    throw new Error("Usage: node tests/e10-playtest.cjs DRAFT_LIBRARY WEBSITE_DIR");
  }
  const [draft, source] = args.map(dir => fs.realpathSync(dir));
  const basePath = process.env.E10_BASE_PATH ?? "/design/pilot";
  assert.match(basePath, /^(?:\/[a-zA-Z0-9_-]+)+$/, "Expected a path such as /design/pilot");
  const temp = fs.realpathSync(os.tmpdir());
  for (const dir of [draft, source]) {
    const relative = path.relative(dir, temp);
    assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
      "Use a temporary directory outside the draft and Website");
  }
  const expected = revisions(draft);
  const stage = path.join(source, "scripts/stage-historical-pilot.cjs");
  assert.ok(fs.statSync(stage).isFile(), "Missing historical Website staging script");
  const cleanups = [];
  const input = createInterface({ input: process.stdin });
  const lines = input[Symbol.asyncIterator]();
  const close = () => input.close();
  process.on("SIGTERM", close);
  process.on("SIGINT", close);
  input.on("SIGINT", close);
  try {
    // H06's historicalPilot and T07's Midway checks deliberately require M04.
    // Use their underlying fixture with explicit draft roots for both routes.
    const p = await localServer({ after: fn => cleanups.push(fn) }, {
      basePath, payments: true,
      prepare({ root, users, host, store }) {
        const libraryDir = path.join(root, "library");
        snapshot(draft, libraryDir);
        assert.deepEqual(revisions(libraryDir), expected, "Draft changed during preparation");
        const catalogFile = path.join(root, "catalog.json");
        write(catalogFile, [{ id: midway, launchBase: "./", libraryDir }, { id: air, launchBase: "britain/", libraryDir }]);
        const players = path.join(root, "players.json");
        const lw = "supabase:" + users["one@example.test"];
        write(players, { raf: "supabase:" + users["host@example.test"], lw });
        const grant = host.subscriptions[midway];
        host.subscriptions = { [midway]: grant, [air]: { ...grant } };
        store.accounts[lw] = { enabled: true, subscriptions: { [air]: { ...grant } } };
        const website = path.join(root, "website");
        execFileSync(process.execPath, [stage, website], { cwd: source, timeout: 30000,
          env: { TEMP: root, TMP: root, TMPDIR: root } });
        assert.ok(fs.statSync(path.join(website, "index.html")).isFile());
        return { website, catalogFile, settings: { HISTORICAL_PILOT_PLAYERS_FILE: players } };
      }
    });

    function show() {
      for (const { id, version, sha256, duration } of expected) {
        console.log(id + " v" + version + " SHA-256 " + sha256 + " (" + duration + ")");
      }
      console.log("Play: " + p.origin + basePath + "/web/");
    }
    console.log("Use two private profiles and OTP 123456. Host / RAF: host@example.test. Guest / LW: one@example.test.");
    console.log("Use the host invitation for Midway. For Battle of Britain, join from My Games.");
    console.log("Type restart to keep this revision and saves on a new port. Type quit or press Ctrl+C to discard them.");
    show();
    for await (const line of lines) {
      if (line.trim() === "quit") break;
      if (line.trim() === "restart") {
        assert.deepEqual(revisions(path.join(p.root, "library")), expected, "Private revision changed");
        await p.start();
        console.log("Sign in again in a fresh host profile. Reopen rooms from My Games.");
        show();
      }
    }
  } finally {
    input.close();
    for (const cleanup of cleanups) await cleanup();
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
