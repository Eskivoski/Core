"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { loadScenario } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const library = path.resolve(process.env.LIBRARY_DIR || path.join(__dirname, "../../Library"));
const midway = "midway-1942";
const synthetic = "test-aeronaval";
const bases = { [midway]: "/pilot", [synthetic]: "/pilot/test" };
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

// Private, disposable content. No changes to the Library checkout. Distinct
// configuration, map preview art, counters, HP and end times exercise different
// parts of the server even though all runtime unit IDs are identical.
function variant(root, tag, version, minutes) {
  const directory = path.join(root, tag);
  fs.cpSync(path.join(library, "units"), path.join(directory, "units"), { recursive: true });
  const dir = path.join(directory, "scenarios", synthetic);
  fs.mkdirSync(path.join(dir, "deployment"), { recursive: true });
  function copy(file, edit = () => {}) {
    const source = path.join(library, "scenarios", midway, file);
    const data = JSON.parse(fs.readFileSync(source, "utf8").replaceAll(midway, synthetic));
    edit(data);
    write(path.join(dir, file), data);
  }
  copy("scenario.json", data => { data.version = version; });
  copy("objectives.json", data => { data.fullMinutes = minutes; data.demoMinutes = 1; });
  copy("map.json");
  copy("deployment/balance.json", data => { data.surface.initialHull = 70 + minutes; });
  copy("deployment/units.json", data => {
    for (const entry of data.surface) {
      if (entry.historical) entry.historical.designation = tag + "-" + entry.id;
    }
  });
  const art = path.join(directory, "units/naval/silhouettes/carrier.svg");
  fs.writeFileSync(art, '<svg><path d="M0 0 L' + minutes + ' 2 L1 3Z"/></svg>');
  return directory;
}

function legacyLibrary(t) {
  const hash = dir => definitionFor(loadScenario(dir, midway)).sha256;
  const original = "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31";
  const pilot = "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd";
  const current = hash(library);
  if (current === original || current === pilot) return library;

  if (process.env.M05_ORIGINAL_LIBRARY !== undefined) {
    const archive = path.resolve(process.env.M05_ORIGINAL_LIBRARY);
    assert.equal(hash(archive), original, "M05_ORIGINAL_LIBRARY must point to Library db385da");
    return archive;
  }

  // M04 only added the chart. Reconstruct e908087 in a disposable fixture
  // exclusively for this exact input/output pair of resolved definitions.
  assert.equal(current, "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
    "Set M05_ORIGINAL_LIBRARY to Library db385da when testing another active definition");
  const copy = temporary(t);
  for (const dir of ["units", "scenarios/" + midway]) {
    fs.cpSync(path.join(library, dir), path.join(copy, dir), { recursive: true, dereference: true });
  }
  const file = path.join(copy, "scenarios", midway, "map.json");
  const map = JSON.parse(fs.readFileSync(file));
  delete map.chart;
  write(file, map);
  assert.equal(hash(copy), pilot);
  return copy;
}

function catalog(root, current, previousLibraries = [], legacyRoot = library, midwayLibrary = library) {
  const file = path.join(root, "catalog.json");
  write(file, [{ id: midway, launchBase: "./", ...(midwayLibrary === library ? {} : { libraryDir: midwayLibrary }),
    previousLibraries: legacyRoot === library ? [] : [legacyRoot] },
    { id: synthetic, launchBase: "test/", libraryDir: current, previousLibraries }]);
  return file;
}

function temporary(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t04b-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 }));
  return root;
}

// Copy only the Midway content needed by the loader. The caller can select
// which presentation resource, if any, to install in the disposable catalog.
function copyMidwayContent(root, source = library) {
  const scenarioDirectory = "scenarios/" + midway;
  fs.cpSync(path.join(source, "units"), path.join(root, "units"), { recursive: true });
  for (const file of ["scenario.json", "map.json", "objectives.json", "deployment"]) {
    fs.cpSync(path.join(source, scenarioDirectory, file), path.join(root, scenarioDirectory, file), { recursive: true });
  }
  return root;
}

function fixture(t, { website, payments, pilot, legacy, legacyPresentation, navalCounters } = {}) {
  return localServer(t, { payments, pilot, legacy, prepare({ root }) {
    const original = variant(root, "old", 2, 2);
    const midwayLibrary = legacyPresentation || navalCounters ? copyMidwayContent(path.join(root, "presentation")) : library;
    if (navalCounters) {
      // Exercise optional map counters independently of the scenario's shipping mode.
      const relative = path.join("scenarios", midway, "map-representation.json");
      const config = JSON.parse(fs.readFileSync(path.join(library, relative), "utf8"));
      config.families.naval = [{ from: 1, through: 9, mode: "counter" }];
      write(path.join(midwayLibrary, relative), config);
    }
    const catalogFile = catalog(root, original, [], legacy ? legacyLibrary(t) : library, midwayLibrary);
    return { original, catalogFile, website };
  } });
}

// Keep the test identities, OTP stub, isolated process and restart semantics
// common to both catalogs. Prepare private files once, before the first boot.
async function localServer(t, { prepare, payments = false, pilot = false, legacy = false,
  basePath = bases[midway], serverFile = path.join(__dirname, "../server/server.cjs") }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "t04b-server-"));
  t.after(async () => {
    await stop();
    auth?.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  let child, origin, logs, auth;
  const file = path.join(root, "access.json");
  const saves = path.join(root, "saves");
  const secret = path.join(root, "auth.key");
  const config = path.join(root, "p1.json");
  const overrides = {};
  const users = Object.fromEntries(["host", "one", "two", "other"].map(name => [name + "@example.test", randomUUID()]));
  const hostId = "supabase:" + users["host@example.test"];
  const grant = { status: "approved", expiresAt: Date.now() + 3600000 };
  const host = { enabled: true, subscriptions: { [midway]: grant, [synthetic]: grant } };
  const store = { schemaVersion: 1, references: {}, accounts: { [hostId]: host } };
  const { original, catalogFile, website, settings } = prepare({ root, users, host, store });
  const saveStore = () => {
    // Concurrent session checks must see a complete store during revocation.
    write(file + ".tmp", store);
    fs.renameSync(file + ".tmp", file);
  };
  saveStore();
  fs.writeFileSync(secret, randomBytes(32).toString("hex"));
  // P1 developer path, with no merchants, plans or subscriptions to call.
  write(config, { version: 2, environment: "sandbox", merchants: {}, plans: {}, subscriptions: {},
    developers: { [hostId]: "host@example.test" } });
  auth = http.createServer(async (req, res) => {
    let source = "";
    for await (const chunk of req) source += chunk;
    const { email, token } = JSON.parse(source);
    if (!users[email] || req.headers.apikey !== "local" ||
        (req.url !== "/otp" && (req.url !== "/verify" || token !== "123456"))) {
      res.writeHead(400).end();
      return;
    }
    res.end(JSON.stringify(req.url === "/otp" ? {} : { access_token: "local", expires_in: 3600,
      user: { id: users[email], email, email_confirmed_at: new Date().toISOString() } }));
  });
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
  auth.listen(0, "127.0.0.1");
  await once(auth, "listening");
  async function start({ legacy = false, coreServer = serverFile } = {}) {
    await stop();
    // Isolate from machine deployment settings. PUBLIC_ORIGIN must be the
    // browser's actual origin, so reserve a loopback port before spawning.
    const listener = http.createServer();
    listener.listen(0, "127.0.0.1");
    await once(listener, "listening");
    const port = listener.address().port;
    await new Promise(resolve => listener.close(resolve));
    origin = "http://127.0.0.1:" + port;
    const server = legacy ? process.env.MIDWAY_LEGACY_SERVER : coreServer;
    child = spawn(process.execPath, [server], {
      env: { ...settings, HOST: "127.0.0.1", PORT: String(port), PUBLIC_ORIGIN: origin, PUBLIC_BASE_PATH: legacy ? "/old" : basePath,
        PREVIOUS_BASE_PATHS: "/old", LIBRARY_DIR: library, DATA_DIR: saves, SCENARIO_CATALOG_FILE: catalogFile,
        MIDWAY_ACCESS_FILE: file,
        ...(pilot ? { MIDWAY_PILOT_LOGIN: "1" } : {
          MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:" + auth.address().port,
          MIDWAY_SUPABASE_PUBLISHABLE_KEY: "local", MIDWAY_SESSION_SECRET_FILE: secret
        }),
        ...(payments ? { MIDWAY_PAYMENTS_FILE: config } : {}),
        ...(website ? { MIDWAY_WEBSITE_PREVIEW_DIR: website } : {}), ...overrides },
      stdio: ["ignore", "pipe", "pipe"]
    });
    logs = "";
    child.stderr.on("data", data => { logs += data; });
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Start failed " + logs)), 8000);
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timeout); reject(new Error(logs)); });
      child.stdout.on("data", data => {
        if (data.toString().includes("listening at " + origin)) { clearTimeout(timeout); resolve(); }
      });
    });
  }
  async function request(url, cookie, body, status = 200, headers = {}) {
    const res = await fetch(origin + url, {
      method: body === undefined ? "GET" : "POST", redirect: "error", signal: AbortSignal.timeout(5000),
      headers: { "Content-Type": "application/json", "X-Midway": "1", Cookie: cookie ?? "", ...headers },
      body: JSON.stringify(body)
    });
    const data = res.headers.get("content-type").includes("application/json") ? await res.json() : await res.text();
    assert.equal(res.status, status, url + " " + res.status + " " + (data?.error ?? "") + (res.status >= 500 ? logs : ""));
    return { data, cookie: res.headers.get("set-cookie"), headers: res.headers };
  }
  async function login(name, scenario = midway) {
    const result = await request(bases[scenario] + "/api/access/email/verify", null,
      { email: name + "@example.test", token: "123456" });
    assert.match(result.cookie, /Path=\/pilot;/);
    return result.cookie.split(";")[0];
  }
  await start({ legacy });
  return { root, saves, original, hostId, host, store, users, saveStore, login, request, start, stop, overrides,
    get origin() { return origin; } };
}

// Synthetic chart rooms must satisfy the same recovery checks as a real launch.
function chartFlightFields(room, flight) {
  const { rulesVersion } = room.scenario;
  if (rulesVersion < 2) return {};
  const fields = { level: 0, levelTarget: 0, levelChangeAt: null };
  if (rulesVersion >= 3 && ["wildcat", "buffalo", "zero"].includes(flight.type)) fields.ammo = 2;
  return fields;
}

module.exports = { library, legacyLibrary, midway, synthetic, bases, variant, catalog, temporary, fixture, localServer, chartFlightFields,
  copyMidwayContent };
