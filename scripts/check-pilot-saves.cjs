"use strict";

const { execFileSync } = require("node:child_process");
const { createHash, createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { isDeepStrictEqual: same, parseArgs } = require("node:util");
const { DefaultDeserializer } = require("node:v8");

const usage = "node scripts/check-pilot-saves.cjs --target EXPORT --sha256 MANIFEST_SHA256 " +
  "--snapshot STOPPED_COPY --inventory-sha256 INVENTORY_SHA256 --catalog FILE " +
  "--circuit on|off --historical on|off --organization on|off";
const switches = ["circuit", "historical", "organization"];
const midway = "midway-1942";
const circuit = "t05a-circuit";
const historical = "battle-of-britain-1940";
const locations = new Map([["saves", midway], ["saves/circuit", circuit], ["saves/historical-air", historical]]);
const database = "saves/profiles-and-invitations.sqlite";
const required = ["access.json", "auth.key", "p1.json", "circuit.json", "air.json", database];
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const fingerprint = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const record = value => value != null && Object.getPrototypeOf(value) === Object.prototype;
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));

// Reviewed server + engine trees. The offline checks depend on routing,
// retention and seat bindings outside the V05 manifest's scenario metadata.
const reviewedRuntimes = new Map([
  ["1ee8eb52d8101b25876d9e91f1abf37154a0f73744ca78c0bae0d0fe42ef274d", 6],
  ["1e1ae0f85f17cb9040b8e5a61e94038b4a55c968bc8cc066eed99d43c9f58c74", 7],
  ["bb44f2008062e86ea60a1dd7fe0099f60f8396943f90c8b3b3cb7bf114d0a40c", 8]
]);

function options() {
  const keys = ["target", "sha256", "snapshot", "inventory-sha256", "catalog", ...switches];
  const { values } = parseArgs({ options: Object.fromEntries(keys.map(key =>
    [key, { type: "string", multiple: true }])) });
  for (const key of keys) {
    if (values[key]?.length !== 1 || !values[key][0].trim()) throw new Error();
    values[key] = values[key][0];
  }
  for (const key of switches) {
    if (!["on", "off"].includes(values[key])) throw new Error();
    values[key] = values[key] === "on";
  }
  for (const key of ["target", "catalog", "snapshot"]) values[key] = path.resolve(values[key]);
  if (!fingerprint(values.sha256) || !fingerprint(values["inventory-sha256"])) throw new Error();
  return values;
}

// Reader errors can include the entire saved state, private paths or accounts.
class Blocked extends Error {}
function check(condition, reason) {
  if (!condition) throw new Blocked(reason);
}
function reason(error, fallback) {
  return error instanceof Blocked ? error.message : fallback;
}

function digest(files) {
  return hash(Object.keys(files).sort().map(key => key + "\0" + files[key] + "\n").join(""));
}

function verify({ target, sha256 }) {
  // Run the checker's verifier before importing anything from the export.
  const result = execFileSync(process.execPath, ["--permission", "--allow-fs-read=*",
    path.join(__dirname, "pilot-release.cjs"), "verify", "--dir", target, "--sha256", sha256],
    { env: {}, stdio: "pipe", windowsHide: true, timeout: 30000 });
  check(JSON.parse(result).manifestSha256 === sha256, "unverified-target");
  const { files, scenarios } = read(path.join(target, "manifest.json"));
  const runtime = Object.fromEntries(Object.entries(files).filter(([key]) => /^Core\/(engine|server)\//.test(key)));
  const wave = reviewedRuntimes.get(digest(runtime));
  check(wave && (wave >= 7) === Object.hasOwn(scenarios, historical), "unreviewed-reader");
  return { wave, scenarios };
}

function regular(file) {
  const stat = fs.lstatSync(file);
  check(stat.isFile() && stat.nlink === 1, "unsafe-file");
  return fs.readFileSync(file);
}

// V06 hashes include the private files and relative paths, including rooms
// missing from My Games. Reject unexpected entries even in empty directories.
function inventory(root) {
  const files = Object.create(null);
  const rooms = [];
  const directories = [];
  const names = new Set();
  function visit(dir) {
    const folder = path.join(root, dir);
    check(fs.lstatSync(folder).isDirectory(), "unsafe-directory");
    directories.push(dir);
    for (const name of fs.readdirSync(folder).sort()) {
      const key = dir ? dir + "/" + name : name;
      if (locations.has(key)) {
        visit(key);
        continue;
      }
      if (!required.includes(key)) {
        check(locations.has(dir) && /^[a-f0-9]{24}\.bin$/.test(name), "unexpected-entry");
        check(!names.has(name), "duplicate-room");
        names.add(name);
        rooms.push({ file: key, id: name.slice(0, -4), family: locations.get(dir) });
      }
      files[key] = hash(regular(path.join(folder, name)));
    }
  }
  visit("");
  check(required.every(key => Object.hasOwn(files, key)), "missing-private-data");
  check(rooms.length, "no-saves");
  return { rooms, directories, files, digest: digest(files) };
}

function checkDatabase(file) {
  // Refuse WAL mode before opening SQLite, even read-only connections may
  // otherwise need sidecars. Do not call the service's initializing opener.
  const data = regular(file);
  check(data[18] === 1 && data[19] === 1, "invalid-invitation-store");
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    db.exec("PRAGMA trusted_schema = OFF; PRAGMA temp_store = MEMORY");
    check(db.prepare("PRAGMA integrity_check").get()?.integrity_check === "ok" &&
      !db.prepare("PRAGMA foreign_key_check").get(), "invalid-invitation-store");
    db.prepare("SELECT account, created_at FROM player_profiles LIMIT 0").get();
    const claims = db.prepare("SELECT room, host, guest, scenario, accepted_at FROM sponsored_invitations").all();
    return new Map(claims.map(claim => [claim.room, claim]));
  } finally {
    db.close();
  }
}

function privateData(config, load) {
  const at = name => path.join(config.snapshot, name);
  const secret = fs.readFileSync(at("auth.key"), "utf8").trim();
  check(fingerprint(secret), "invalid-key");
  const access = at("access.json");
  const { accounts, references } = read(access);
  check(record(accounts) && record(references), "invalid-access-store");
  const policy = load("authorization/policy.cjs").createPolicy(access, id => id);
  const payments = at("p1.json");
  const { developers, merchants, plans, subscriptions } = read(payments);
  check([developers, merchants, plans, subscriptions].every(record), "invalid-sandbox");
  load("authorization/paypal.cjs").createPayments(payments, null, { developerOnly: true });
  const claims = checkDatabase(at(database));
  const env = {
    PUBLIC_ORIGIN: "http://127.0.0.1:8080", MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1",
    SCENARIO_CATALOG_FILE: config.catalog, CIRCUIT_PILOT_PLAYERS_FILE: at("circuit.json"),
    HISTORICAL_PILOT_PLAYERS_FILE: at("air.json")
  };
  // V06 preserves both rosters even for a restricted return. Validating
  // the preserved roster cannot add a route to wave 6.
  const air = config.historical ? load("rooms/historical-pilot.cjs") : require("../server/rooms/historical-pilot.cjs");
  const rosters = {
    [circuit]: load("rooms/circuit-pilot.cjs").pilotPlayers(env),
    [historical]: air.pilotPlayers(env)
  };
  return { rosters, secret: Buffer.from(secret, "hex"), policy, accounts, developers, claims };
}

function catalogs(config, release, load) {
  const file = config.catalog;
  const entries = JSON.parse(regular(file));
  const enabled = [midway];
  if (config.circuit) enabled.push(circuit);
  if (config.historical) enabled.push(historical);
  check(enabled.every(id => release.scenarios[id]), "unsupported-family");
  check(Array.isArray(entries) && same(entries.map(entry => entry.id).sort(), enabled.sort()), "catalog-switch-mismatch");
  const flags = { enableTestCircuit: config.circuit, enableHistoricalPilot: config.historical };
  const options = { file, library: path.join(config.target, "Library") };
  const catalog = load("scenario-catalog.cjs").createCatalog(options, flags);
  for (const id of enabled) {
    const { route } = catalog.resolve(catalog.bases[id] + "/");
    check(same(route.current.format.metadata, release.scenarios[id]), "unexpected-current-definition");
  }
  // Old Midway readers accept some malformed replay frames. Also apply
  // the checker's V02 recovery to an independent deserialization.
  const audit = require("../server/scenario-catalog.cjs").createCatalog(options, flags);
  return { catalog, audit };
}

function decode(bytes) {
  const reader = new DefaultDeserializer(bytes);
  reader.readHeader();
  const room = reader.readValue();
  check(reader.readRawBytes(0).byteOffset === bytes.byteOffset + bytes.length && record(room), "invalid-binary");
  return room;
}

const revision = value => Number.isSafeInteger(value) && value >= 0;
const token = value => typeof value === "string" && /^[a-f0-9]{48}$/.test(value);
const account = value => typeof value === "string" && /^supabase:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);

function checkMidway(room, context, { accounts, developers, claims }) {
  const { hostSide, players, seats, ready, mode } = room;
  const sides = Object.keys(seats);
  const other = context.engine.other(hostSide);
  const host = players?.[hostSide];
  check(record(players) && record(seats) && same(sides.sort(), Object.keys(players).sort()) &&
    new Set(Object.values(players)).size === sides.length && sides.every(side =>
      ["us", "jp"].includes(side) && account(players[side]) && fingerprint(seats[side].hash) &&
      revision(seats[side].revision) && Array.isArray(seats[side].recent) &&
      (room.organization || !Object.hasOwn(seats[side], "organization"))) &&
    new Set(sides.map(side => seats[side].hash)).size === sides.length &&
    (mode === "pvp" || sides.length === 1), "invalid-seats");
  check(token(room.secret) && revision(room.version) && typeof room.paused === "boolean" &&
    room.state.computerSide === (mode === "pvp" ? null : other) &&
    (room.organization || !Object.hasOwn(room, "lastOrganizationAt")) &&
    [.5, 1, 2, 4].includes(room.speed) && ["us", "jp"].every(side => typeof ready?.[side] === "boolean") &&
    (mode === "pvp" && sides.length === 1 ? token(room.invitation) : room.invitation === null), "invalid-midway-data");
  const claim = claims.get(room.id);
  check(room.guestSponsored === true ? claim?.host === host && claim.guest === players[other] &&
    claim.scenario === midway && Number.isFinite(claim.accepted_at) : !claim, "invitation-mismatch");
  check(sides.every(side => !Object.hasOwn(accounts, players[side]) || accounts[players[side]].enabled === true) &&
    (mode === "demo" || Object.hasOwn(developers, host)) &&
    (room.guestSponsored !== false || sides.every(side => Object.hasOwn(developers, players[side]))), "access-unavailable");
  check(Date.now() - Math.max(room.activeAt, room.lastOrganizationAt ?? 0) <= 7 * 24 * 3600000, "retention-expired");
}

// The lifecycle constructor calls mkdirSync, even for an existing directory.
// Use the actual target restore (including private replay) and projectors.
// Mirror the reviewed lifecycle revision and local pilot binding checks here.
function checkTurns(room, context, { rosters, secret, policy }) {
  const family = context.route.id;
  const roster = rosters[family];
  const actors = Object.keys(roster);
  check(same(room.players, roster) && record(room.seats) && Object.keys(room.seats).length === actors.length &&
    room.version === room.history.length, "invalid-seats");
  const key = createHmac("sha256", secret).update(family + "/seats/v1").digest();
  for (const actor of actors) {
    const seat = room.seats[actor];
    const id = roster[actor];
    const binding = createHmac("sha256", key).update(room.id + ":" + actor + ":" + id).digest("hex").slice(0, 48);
    check(seat?.hash === hash(binding), "invalid-seat-binding");
    check(same(seat.recent, []) && seat.revision === room.history.filter(turn => turn.actor === actor).length,
      "invalid-seat-revision");
    check(policy.options(id, family, ["local"]).modes.includes("local"), "access-unavailable");
    context.engine.project(room, actor);
  }
}

function inspect(entry, index, config, release, readers, data) {
  const { family, id } = entry;
  const row = { family, index };
  let fallback = "invalid-binary";
  try {
    const bytes = regular(path.join(config.snapshot, entry.file));
    const room = decode(bytes);
    check(room.id === id, "id-mismatch");
    check(room.scenario?.id === family, "wrong-location-or-scenario");
    check(fingerprint(room.definition?.sha256), "missing-or-invalid-definition");
    const organized = room.organization === true;
    const version = organized ? 2 : 1;
    check((organized ? family === midway : !Object.hasOwn(room, "organization")) &&
      room.saveVersion === version && room.historyVersion === version, "unsupported-format");
    row.format = version + "/" + version;
    check(release.scenarios[family], "unsupported-family");
    check(Object.hasOwn(readers.catalog.bases, family), "family-disabled");
    check(!organized || config.organization, "organization-disabled");
    const context = readers.catalog.context(room);
    check(context?.route.id === family, "missing-definition");
    row.definition = context === context.route.current ? "current" : "archive";
    fallback = "recovery-rejected";
    if (organized) readers.organization.recover(context, room, id, config.organization);
    else readers.catalog.recover(room, id);
    if (family === midway) {
      const copy = decode(bytes);
      if (organized) require("../server/rooms/midway-organization.cjs").recover(readers.audit.context(copy), copy, id, true);
      else readers.audit.recover(copy, id);
      checkMidway(room, context, data);
    } else {
      checkTurns(room, context, data);
    }
  } catch (error) {
    row.error = reason(error, fallback);
  }
  return row;
}

function run(config) {
  const report = { ok: false, errors: [], rooms: [], unchanged: false };
  let before, release, fallback = "unverified-target";
  try {
    release = verify(config);
    report.readerWave = release.wave;
    fallback = "inventory-unreadable";
    before = inventory(config.snapshot);
    check(before.digest === config["inventory-sha256"], "inventory-mismatch");
    const load = name => require(path.join(config.target, "Core/server", name));
    fallback = "invalid-catalog";
    const readers = catalogs(config, release, load);
    readers.organization = load("rooms/midway-organization.cjs");
    fallback = "invalid-private-data";
    const data = privateData(config, load);
    for (const family of locations.values()) {
      const entries = before.rooms.filter(room => room.family === family);
      for (const [index, entry] of entries.entries()) {
        report.rooms.push(inspect(entry, index, config, release, readers, data));
      }
    }
  } catch (error) {
    report.errors.push(reason(error, fallback));
  }
  if (before) {
    try { report.unchanged = same(inventory(config.snapshot), before); } catch {}
    if (!report.unchanged) report.errors.push("inventory-changed");
  }
  if (release) {
    try { verify(config); } catch { report.errors.push("target-changed"); }
  }
  report.failed = report.rooms.filter(row => row.error).length;
  report.recovered = report.rooms.length - report.failed;
  report.ok = !report.errors.length && report.unchanged && report.recovered > 0 && !report.failed;
  return report;
}

function main() {
  let config;
  try {
    config = options();
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const report = run(config);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}

main();
