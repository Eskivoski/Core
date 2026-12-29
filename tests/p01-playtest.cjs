"use strict";

const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { parseArgs } = require("node:util");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { localServer, midway } = require("./scenario-fixture.cjs");

const pilotSettings = "export const midwayPilot = true, scenarioPlay = true, publicMidwayOrigin = null;\n";
const freshBase = () => "/p01/" + randomBytes(8).toString("hex");

function inputs(args) {
  const { positionals, values } = parseArgs({ args, allowPositionals: true, options: {
    organization: { type: "boolean" }, grouping: { type: "boolean" }
  } });
  if (positionals.length !== 2 || positionals.some(arg => !arg)) {
    throw new Error("Usage: node tests/p01-playtest.cjs LIBRARY WEBSITE [--organization [--grouping]]");
  }
  if (values.grouping && !values.organization) throw new Error("--grouping requires --organization");
  const [library, website] = positionals.map(dir => fs.realpathSync(dir));
  const temp = fs.realpathSync(os.tmpdir());
  for (const dir of [library, website, fs.realpathSync(path.join(__dirname, ".."))]) {
    const relative = path.relative(dir, temp);
    assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
      "Choose a temporary directory outside Core, Library and Website");
  }
  const scenarios = path.join(library, "scenarios");
  assert.ok(fs.lstatSync(scenarios).isDirectory(), "Expected an unlinked scenarios directory");
  const entries = fs.readdirSync(scenarios, { withFileTypes: true }).filter(entry => !entry.isFile());
  assert.ok(entries.length === 1 && entries[0].isDirectory() && entries[0].name === midway,
    "Expected only scenarios/" + midway);
  return { library, website, ...values };
}

function revision(library) {
  const { scenario, format, modes } = createCatalog({ library }).main.current;
  assert.ok(modes.includes("pvp"), "Midway must support two players");
  const { fullMinutes, demoMinutes } = scenario.objectives;
  assert.ok([fullMinutes, demoMinutes].every(Number.isSafeInteger), "Invalid Midway duration");
  return { ...format.metadata, fullMinutes, demoMinutes };
}

// Keep the site disjoint from account data, reports, catalog and saves.
// Do not execute code from either input to prepare the private copy.
function copy(source, destination, entries, types) {
  for (const entry of entries) {
    fs.cpSync(path.join(source, entry), path.join(destination, entry), {
      recursive: true, force: false, errorOnExist: true,
      filter(file) {
        const info = fs.lstatSync(file);
        assert.ok(info.isDirectory() || (info.isFile() && info.nlink === 1), "Expected independent files: " + file);
        return info.isDirectory() || types.test(file);
      }
    });
  }
}

function prepare(input, expected, { root, users, host }) {
  const libraryDir = path.join(root, "library");
  const enabled = process.env.MIDWAY_V07_REFERENCE_ASSETS === "1";
  const types = enabled ? /\.(json|svg)$|[\\/]v07[\\/]assets[\\/][^\\/]+\.(jpg|wav)$/ : /\.(json|svg)$/;
  copy(input.library, libraryDir, ["units", "scenarios/" + midway], types);
  assert.deepEqual(revision(libraryDir), expected, "Library changed while copying");
  const catalogFile = path.join(root, "catalog.json");
  fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir }]), { flag: "wx" });

  const website = path.join(root, "website");
  copy(input.website, website, ["index.html", "policies.html", "site.js", "styles.css", "cookie-preferences.js",
    "scenario-routes.js", "scenarios.js", "pilot-access.js"], /\.(html|js|css)$/);
  copy(input.website, website, ["assets"], /\.(png|webp|svg|ico|woff2)$/);
  fs.writeFileSync(path.join(website, "pilot-settings.js"), pilotSettings, { flag: "wx" });

  for (const address of Object.keys(users)) {
    if (address !== "host@example.test" && address !== "one@example.test") delete users[address];
  }
  host.subscriptions = { [midway]: host.subscriptions[midway] };
  return { website, catalogFile, settings: {
    MIDWAY_V07_REFERENCE_ASSETS: enabled ? "1" : "0",
    MIDWAY_AUTH_EMAIL_DOMAIN: "example.test",
    MIDWAY_PILOT_ORGANIZATION: input.organization ? "1" : "0",
    MIDWAY_PILOT_GROUPING: input.grouping ? "1" : "0"
  } };
}

async function announce(pilot, base, expected) {
  // Check what Core actually serves, without evaluating JavaScript.
  const { data } = await pilot.request(base + "/midway-configuration.js");
  const identity = /^const MidwayIdentity = (.+);$/m.exec(data);
  assert.ok(identity, "Missing Core identity");
  const { scenario, definition } = JSON.parse(identity[1]);
  assert.deepEqual(scenario, expected.scenario, "Unexpected Midway scenario");
  assert.deepEqual(definition, expected.definition, "Unexpected Midway definition");
  assert.equal((await pilot.request(base + "/web/pilot-settings.js")).data, pilotSettings);
  assert.match((await pilot.request(base + "/web/")).data, /data-play-login/);
  console.log(midway + " v" + scenario.version + " SHA-256 " + definition.sha256 +
    " (" + expected.fullMinutes + " min full, " + expected.demoMinutes + " min demo)");
  console.log("Play: " + pilot.origin + base + "/web/");
}

async function run(args) {
  const input = inputs(args);
  const expected = revision(input.library);
  const terminal = createInterface({ input: process.stdin });
  const commands = terminal[Symbol.asyncIterator]();
  const close = () => terminal.close();
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
  terminal.on("SIGINT", close);
  const cleanups = [];
  try {
    let base = freshBase();
    const pilot = await localServer({ after: fn => cleanups.push(fn) }, {
      basePath: base, payments: true,
      prepare: context => prepare(input, expected, context)
    });
    console.log("Host profile: Play as host@example.test. Select Two players and United States.");
    console.log("Guest profile: open the invitation as one@example.test. Local code for both: 123456. No email.");
    console.log("Organization " + (input.organization ? "on" : "off") + ", grouping " + (input.grouping ? "on" : "off"));
    console.log("Pause together, then type restart to keep games. Type quit or press Ctrl+C to discard this session.");
    await announce(pilot, base, expected);
    for await (const line of commands) {
      if (line.trim() === "quit") break;
      if (line.trim() !== "restart") {
        console.log("Commands: restart, quit");
        continue;
      }
      assert.deepEqual(revision(path.join(pilot.root, "library")), expected, "Private definition changed");
      // Cookies ignore ports. A new path forces both profiles to sign in
      // again after Core loses its process-local developer verification.
      base = freshBase();
      pilot.overrides.PUBLIC_BASE_PATH = base;
      await pilot.start();
      console.log("Open the new URL. Sign in as host first, then guest. Select the same room in My Games.");
      await announce(pilot, base, expected);
    }
  } finally {
    close();
    for (const cleanup of cleanups) await cleanup();
  }
}

run(process.argv.slice(2)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
