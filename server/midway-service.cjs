"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const env = process.env;
const loopback = "127.0.0.1";

function check(valid, name) {
  if (!valid) throw new Error("Invalid Midway service setting: " + name);
}

function checkRoutes() {
  const origin = URL.parse(env.PUBLIC_ORIGIN);
  check(origin?.protocol === "https:" && origin.origin === env.PUBLIC_ORIGIN && origin.port !== "0", "PUBLIC_ORIGIN");
  check(env.PUBLIC_BASE_PATH === "/play/midway", "PUBLIC_BASE_PATH");
  check(env.TRUSTED_PROXY_IP === loopback, "TRUSTED_PROXY_IP");
  check((env.HOST ?? loopback) === loopback, "HOST");
  check(/^\d{1,5}$/.test(env.PORT) && Number(env.PORT) <= 65535, "PORT");

  const endpoint = env.MIDWAY_SUPABASE_AUTH_URL;
  const auth = URL.parse(endpoint);
  check(auth && (auth.protocol === "https:" || (auth.protocol === "http:" && auth.hostname === loopback)) &&
    auth.port !== "0" && !/[?#\\\s]/.test(endpoint) && (endpoint === auth.origin || endpoint === auth.href) &&
    !auth.username && !auth.password,
    "MIDWAY_SUPABASE_AUTH_URL");
  check(/^[!-~]+$/.test(env.MIDWAY_SUPABASE_PUBLISHABLE_KEY ?? ""), "MIDWAY_SUPABASE_PUBLISHABLE_KEY");

  check(!env.SCENARIO_ID || env.SCENARIO_ID === "midway-1942", "SCENARIO_ID");
  for (const name of ["SCENARIO_CATALOG_FILE", "PREVIOUS_BASE_PATHS", "MIDWAY_WEBSITE_PREVIEW_DIR",
    "CIRCUIT_PILOT_PLAYERS_FILE", "HISTORICAL_PILOT_PLAYERS_FILE"]) check(!env[name], name);
  for (const name of ["MIDWAY_PILOT_LOGIN", "MIDWAY_PILOT_ORGANIZATION", "MIDWAY_PILOT_GROUPING",
    "MIDWAY_PUBLIC_DEMO_ONLY"]) check(!env[name] || env[name] === "0", name);

  const paired = fs.lstatSync(path.join(root, "E01"), { throwIfNoEntry: false }) ||
    fs.lstatSync(path.join(root, "E02"), { throwIfNoEntry: false });
  const edition = env.MIDWAY_NEW_EDITION ?? "E01";
  check(edition === "E01" || (paired && edition === "E02"), "MIDWAY_NEW_EDITION");
  if (paired) {
    const manifest = readConfig(path.join(root, "manifest.json"), "manifest");
    check(manifest.format === "eskivoski.midway.paired.v1", "manifest");
    for (const name of ["E01", "E02"]) {
      check(fs.lstatSync(path.join(root, name)).isDirectory() &&
        fs.lstatSync(path.join(root, name, "Library")).isDirectory(), name);
    }
    // Internal fixed roots only. Never accept a catalog path from the environment.
    module.exports.pairedEdition = edition;
  }
  const library = path.join(root, paired ? edition : "", "Library");
  check(!env.LIBRARY_DIR || (path.isAbsolute(env.LIBRARY_DIR) && !path.relative(library, env.LIBRARY_DIR)), "LIBRARY_DIR");
  check(fs.lstatSync(library).isDirectory(), "Library");
  env.LIBRARY_DIR = library;
}

function contains(parent, child) {
  const relative = path.relative(parent, child);
  return !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep);
}

// Check each existing component, including dangling links and junctions.
// The save directory and SQLite file may not exist on a fresh installation.
function external(name, value, kind) {
  check(typeof value === "string" && path.isAbsolute(value), name);
  const target = path.resolve(value);
  check(!contains(root, target) && !contains(target, root), name);
  const base = path.parse(target).root;
  check(!value.split(/[\\/]/).includes(".."), name);
  if (kind !== "directory") check(!/[\\/]$/.test(value) && path.basename(value) !== ".", name);
  if (process.platform === "win32") {
    check(/^[a-z]:[\\/]/i.test(value) && !/:|[. ](?:[\\/]|$)/.test(value.slice(2)), name);
  }
  let current = base;
  for (const part of target.slice(base.length).split(path.sep)) {
    current = path.join(current, part);
    const stat = fs.lstatSync(current, { throwIfNoEntry: false });
    if (!stat) {
      check(kind !== "input", name);
      current = path.dirname(current);
      fs.accessSync(current, fs.constants.W_OK);
      break;
    }
    if (current !== target || kind === "directory") check(stat.isDirectory(), name);
    else check(stat.isFile() && stat.nlink === 1, name);
    if (current === target) {
      fs.accessSync(current, fs.constants.R_OK | (kind === "input" ? 0 : fs.constants.W_OK));
    }
  }
  check(!path.relative(current, fs.realpathSync.native(current)), name);
  return target;
}

function readConfig(file, name) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    // JSON parser diagnostics can include private configuration bytes.
    throw new Error("Invalid Midway service setting: " + name);
  }
}

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function checkStorage() {
  const data = external("DATA_DIR", env.DATA_DIR, "directory");
  if (fs.existsSync(data)) {
    for (const file of fs.readdirSync(data)) {
      if (/^[a-f0-9]{24}\.bin(?:\.tmp)?$/i.test(file)) {
        const stat = fs.lstatSync(path.join(data, file));
        check(stat.isFile() && stat.nlink === 1, "DATA_DIR");
      }
    }
  }
  const input = name => external(name, env[name], "input");
  const access = input("MIDWAY_ACCESS_FILE");
  const payments = input("MIDWAY_PAYMENTS_FILE");
  const inputs = [access, payments, input("MIDWAY_SESSION_SECRET_FILE")];
  const store = readConfig(access, "MIDWAY_ACCESS_FILE");
  check(record(store?.accounts) && Object.values(store.accounts).every(record) &&
    record(store.references) && !Object.keys(store.references).length,
    "MIDWAY_ACCESS_FILE");
  const config = readConfig(payments, "MIDWAY_PAYMENTS_FILE");
  for (const field of ["merchants", "plans", "subscriptions", "developers"]) {
    check(record(config?.[field]), "MIDWAY_PAYMENTS_FILE");
  }
  for (const merchant of Object.values(config.merchants)) {
    inputs.push(external("credentialsFile", merchant?.credentialsFile, "input"));
  }

  const name = "MIDWAY_INVITATIONS_DB";
  const db = external(name, env[name] ?? path.join(data, "profiles-and-invitations.sqlite"), "output");
  if (fs.existsSync(db) && fs.statSync(db).size) {
    const fd = fs.openSync(db, "r");
    try {
      const header = Buffer.alloc(16);
      fs.readSync(fd, header);
      check(header.toString() === "SQLite format 3\0", name);
    } finally {
      fs.closeSync(fd);
    }
  }
  const parent = path.dirname(db);
  if (fs.existsSync(parent)) fs.accessSync(parent, fs.constants.W_OK);
  else check(contains(parent, data), name);
  const outputs = [db, ...["-journal", "-wal", "-shm"].map(suffix => external(name, db + suffix, "output"))];
  for (const file of outputs) {
    check(!contains(file, data) && !inputs.some(input => !path.relative(input, file)), name);
  }
  for (const file of [...inputs, ...outputs]) {
    check(!/^[a-f0-9]{24}\.bin(?:\.tmp)?$/i.test(path.relative(data, file)), "DATA_DIR");
  }
}

checkRoutes();
checkStorage();
// The existing loaders validate the scenario, secret, P1, policy and quota
// before server.cjs creates the data directory or opens SQLite.
require("./server.cjs");
