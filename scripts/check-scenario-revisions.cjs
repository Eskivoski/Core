"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { DefaultDeserializer } = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { unversioned } = require("../server/room-format.cjs");
const { supportsLegacy } = require("../server/adapters/midway-1942/recovery.cjs");

const usage = "node scripts/check-scenario-revisions.cjs CATALOG_FILE SAVES_DIR " +
  "[--current SHA256] [--ic004 SHA256] [--require SHA256 ...]";
const fingerprint = value => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);

function options() {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    current: { type: "string", multiple: true }, ic004: { type: "string", multiple: true },
    require: { type: "string", multiple: true }
  } });
  if (positionals.length !== 2 || positionals.some(value => !value.trim()) ||
      values.current?.length > 1 || values.ic004?.length > 1 ||
      !Object.values(values).flat().every(fingerprint)) throw new Error();
  return { file: path.resolve(positionals[0]), saves: path.resolve(positionals[1]),
    library: path.resolve(process.env.LIBRARY_DIR || path.join(__dirname, "../../Library")),
    current: values.current?.[0], ic004: values.ic004?.[0], required: values.require ?? [] };
}

// Never forward exception messages. They can contain paths, JSON, or saved fields.
function issue(error) {
  if (error.code === "ENOENT") return "missing";
  if (error.syscall || error.code === "ERR_ACCESS_DENIED") return "read-error";
  return "invalid";
}

function checkCatalog({ file, library }, report) {
  let entries;
  try {
    if (!fs.statSync(file).isFile()) throw new Error();
    entries = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(entries) || !entries.length) throw new Error();
  } catch (error) {
    report.errors.push("catalog-" + issue(error));
    return;
  }

  // Core exposes lookup by fingerprint, but no archive iterator. Load each
  // slot independently to locate failures even when the full catalog rejects.
  const seen = new Set();
  for (const [entry, item] of entries.entries()) {
    if (typeof item?.id !== "string" ||
        (item.previousLibraries !== undefined && !Array.isArray(item.previousLibraries))) {
      report.errors.push("invalid-entry-" + entry);
      continue;
    }
    const { id, libraryDir = library, previousLibraries = [] } = item;
    for (const [index, root] of [libraryDir, ...previousLibraries].entries()) {
      const row = { entry, slot: index ? "previousLibraries[" + (index - 1) + "]" : "libraryDir" };
      report.roots.push(row);
      try {
        if (typeof root !== "string" || !root.trim()) throw new Error();
        const directory = path.resolve(path.dirname(file), root);
        const { metadata } = createCatalog({ library: directory, singleId: id }).main.current.format;
        row.scenario = metadata.scenario.id;
        row.sha256 = metadata.definition.sha256;
        if (seen.has(row.sha256)) row.error = "duplicate-definition";
        seen.add(row.sha256);
      } catch (error) {
        row.error = issue(error);
      }
    }
  }
  if (report.roots.some(row => row.error)) report.errors.push("invalid-roots");
  if (report.errors.length) return;

  // Only the combined catalog can establish routes, current definitions
  // and recovery. No partial catalog is ever used to validate a save.
  try {
    const catalog = createCatalog({ file, library });
    let legacy = null;
    for (const row of report.roots) {
      const context = catalog.context({ definition: { sha256: row.sha256 } });
      if (context?.route.id !== row.scenario || (context.route.current === context) !== (row.slot === "libraryDir")) {
        throw new Error();
      }
      if (!legacy && context.route === catalog.main && supportsLegacy(context.scenario)) legacy = row.sha256;
    }
    report.current = catalog.main.current.format.metadata.definition.sha256;
    report.ic004 = legacy;
    return catalog;
  } catch (error) {
    report.errors.push(error.message === "Reserved or duplicate scenario route" ?
      "reserved-or-duplicate-route" : "catalog-" + issue(error));
  }
}

function inspect(file, name, catalog, ic004) {
  if (!/^[a-f0-9]{24}\.bin$/.test(name)) return { error: "invalid-name" };
  let bytes;
  try {
    if (!fs.lstatSync(file).isFile()) return { error: "not-regular" };
    bytes = fs.readFileSync(file);
  } catch (error) {
    return { error: issue(error) };
  }

  let room;
  try {
    // Same reader as v8.deserialize, with an additional end-of-file check.
    const reader = new DefaultDeserializer(bytes);
    reader.readHeader();
    room = reader.readValue();
    if (reader.readRawBytes(0).byteOffset !== bytes.byteOffset + bytes.length ||
        !room || Object.getPrototypeOf(room) !== Object.prototype) throw new Error();
  } catch {
    return { error: "invalid-binary" };
  }

  const legacy = unversioned(room);
  const result = { format: legacy ? "unversioned" : "versioned" };
  const saved = room.definition?.sha256;
  if (!legacy && fingerprint(saved)) result.required = saved;
  if (!catalog) return { ...result, error: "catalog-unavailable" };
  try {
    catalog.recover(room, name.slice(0, -4));
    result.resolved = catalog.context(room).format.metadata.definition.sha256;
    return result;
  } catch {
    if (legacy && !ic004) return { ...result, error: "missing-ic004" };
    if (!legacy && result.required && !catalog.context(room)) return { ...result, error: "missing-definition" };
    return { ...result, error: "incompatible" };
  }
}

function check(config) {
  const report = { errors: [], roots: [], rooms: [], recovered: 0, failed: 0 };
  const catalog = checkCatalog(config, report);
  const counts = new Map();
  if (catalog) {
    for (const row of report.roots) {
      row.recovered = { versioned: 0, unversioned: 0 };
      counts.set(row.sha256, row.recovered);
    }
    if (config.current && config.current !== report.current) report.errors.push("unexpected-current");
    if (config.ic004 && config.ic004 !== report.ic004) report.errors.push("unexpected-ic004");
    for (const sha256 of config.required) {
      if (!catalog.context({ definition: { sha256 } })) report.errors.push("missing-required-" + sha256);
    }
  }

  let names;
  try {
    names = fs.readdirSync(config.saves).filter(name => /\.bin(?:\.tmp)?$/i.test(name)).sort();
    if (!names.length) report.errors.push("no-saves");
  } catch (error) {
    report.errors.push("saves-" + issue(error));
    return report;
  }
  for (const name of names) {
    const result = inspect(path.join(config.saves, name), name, catalog, report.ic004);
    report.rooms.push(result);
    if (result.error) report.failed++;
    else {
      counts.get(result.resolved)[result.format]++;
      report.recovered++;
    }
  }
  return report;
}

function main() {
  if (process.argv.length === 3 && process.argv[2] === "--help") return console.log(usage);
  let config;
  try {
    config = options();
  } catch {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  try {
    const report = check(config);
    report.ok = !report.errors.length && !report.failed;
    process.exitCode = report.ok ? 0 : 1;
    console.log(JSON.stringify(report, null, 2));
  } catch {
    process.exitCode = 1;
    console.error("Scenario revision check failed");
  }
}

main();
