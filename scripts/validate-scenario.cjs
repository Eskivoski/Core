"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const usage = "node scripts/validate-scenario.cjs LIBRARY_DIR SCENARIO_ID [--historical-pilot] [--json]";
const midwayRuleset = "aeronaval.midway";
const historicalRuleset = "air.sector";
const historicalId = "battle-of-britain-1940";
const referenceFields = ["deployment", "balance", "map", "objectives"];

// Match Core's diagnostics only to locate errors it has already found.
const locations = [
  [/^Unknown unit ID/, "deployment", "surface[].typeId or groups[].typeId"],
  [/^Invalid unit override|^Override for unknown scenario unit/, "deployment", "unitOverrides"],
  [/^Invalid Midway side|^Invalid surface type|^Invalid Midway .* position/, "deployment", "surface"],
  [/^Invalid aircraft (?:type or base|count)|^Invalid demo base or count/, "deployment", "groups"],
  [/^Midway .* requires (?:the fixed US island|a carrier|an aircraft group)/, "deployment", "surface and groups"],
  [/^Invalid opening patrol time/, "deployment", "openingPatrolMinutes"],
  [/^Invalid deck capacity/, "balance", "surface.carrierCapacity"],
  [/^Midway requires positive initial hull/, "balance", "surface.initialHull"],
  [/^Invalid defense|^Invalid \w+ coefficient/, "balance", "aircraft"],
  [/^Invalid scenario time limits/, "objectives", "fullMinutes and demoMinutes"],
  [/^Midway airfield victory target/, "objectives", "airfieldVictoryTarget"],
  [/^Invalid chart origin/, "map", "chart.origin"],
  [/^Invalid chart graticule/, "map", "chart.graticule"],
  [/^Invalid chart label/, "map", "chart.label"],
  [/^Invalid chart map dimensions or map anchor|^Unsupported chart extent/, "map", "width, height, anchor and chart"],
  [/^(?:Invalid|Missing|Degenerate) chart/, "map", "chart"],
  [/^Invalid map dimensions/, "map", "width and height"],
  [/^Invalid map anchor/, "map", "anchor"],
  [/^Invalid Midway deployment sides|^Invalid deployment zone/, "map", "zones"]
];

const historicalLocations = [
  [/^Expected an aircraft-only deployment|^Missing group for seat|^Unbound group reference/, "deployment", "aircraft"],
  [/^Unexpected group field/, "deployment", "aircraft[]"],
  [/^Unknown unit ID|^Expected an aircraft type|^Missing commit capability/, "deployment", "aircraft[].typeId"],
  [/^Invalid group reference/, "deployment", "aircraft[].id or aircraft[].typeId"],
  [/^Invalid group base/, "deployment", "aircraft[].base and aircraft[].side"],
  [/^Invalid counter reference/, "deployment", "aircraft[].historical"],
  [/^Unknown counter affiliation/, "deployment", "aircraft[].historical.affiliation"],
  [/^Unknown visual profile/, "deployment", "aircraft[].historical.profileId"],
  [/^Invalid historical designation/, "deployment", "aircraft[].historical.designation"],
  [/^An aircraft group takes its assignment from its base|^Invalid historical formation/,
    "deployment", "aircraft[].historical.formation"],
  [/^Invalid round count/, "objectives", "rounds"],
  [/^Invalid scoring/, "balance", "pointsPerRound"]
];

const historicalMapFields = new Map([
  ["Expected distinct bases and sectors", [""]],
  ["Duplicate location", ["[].id"]],
  ["Invalid coordinates", ["[].lat", "[].lon"]],
  ["Invalid base side", ["[].side"]]
]);

const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

function relativeTo(root, file) {
  const relative = path.relative(root, file);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/") || ".";
}

function selectPreflightAdapter(identity, enableHistoricalPilot) {
  const allowed = enableHistoricalPilot ? [midwayRuleset, historicalRuleset] : [midwayRuleset];
  if (!allowed.includes(identity.ruleset)) {
    const error = new Error("Unsupported scenario family " + JSON.stringify(identity.ruleset) +
      ". Supported: " + allowed.join(", ") + ".");
    error.code = "unsupported-family";
    throw error;
  }
  return selectAdapter(identity, { enableHistoricalPilot });
}

function invalidJsonAsset(root, manifestFile, manifest) {
  for (const field of referenceFields) {
    const reference = manifest?.[field]?.file;
    if (typeof reference !== "string") continue;
    const file = path.posix.join(path.posix.dirname(manifestFile), reference);
    try {
      const actual = fs.realpathSync(path.resolve(root, file));
      if (relativeTo(root, actual) && fs.statSync(actual).isFile()) JSON.parse(fs.readFileSync(actual, "utf8"));
    } catch (error) {
      if (error instanceof SyntaxError) return file;
    }
  }
}

function coreDiagnostic(error, root, id, manifestFile, manifest, enableHistoricalPilot, mapField) {
  // Node can append a multi-line assertion diff to Core's message.
  const message = error.message.split("\n", 1)[0];
  const assetFile = field => typeof manifest?.[field]?.file === "string"
    ? path.posix.join(path.posix.dirname(manifestFile), manifest[field].file) : manifestFile;
  const historicalAir = enableHistoricalPilot && manifest?.ruleset === historicalRuleset;
  const issue = { code: "invalid-content", message: clean(message) };
  if (error.code === "unsupported-family") return { ...issue, code: error.code, file: manifestFile, field: "ruleset" };
  if (error.path || error.syscall || error.code === "ERR_ACCESS_DENIED") {
    const file = error.path && relativeTo(root, error.path);
    return { code: error.code === "ENOENT" ? "missing-file" : "read-error", ...(file && { file }),
      message: error.code === "ENOENT" ? "Restore the missing Library file or correct its reference."
        : "Check that the Library path is readable (" + error.code + ")." };
  }
  if (error instanceof SyntaxError) {
    const file = enableHistoricalPilot && invalidJsonAsset(root, manifestFile, manifest);
    if (file) return { code: "invalid-json", file, message: "Correct the JSON syntax." };
    return { code: "invalid-json", message: "Check the JSON referenced by " + manifestFile + " and the units catalog." };
  }
  if (enableHistoricalPilot && !Array.isArray(manifest) && manifest && typeof manifest === "object") {
    if (manifest.id !== id) return { ...issue, file: manifestFile, field: "id", message: "Scenario ID does not match the requested ID." };
    if (manifest.schemaVersion !== 1) return { ...issue, file: manifestFile, field: "schemaVersion", message: "Unsupported scenario schema." };
  }
  if (enableHistoricalPilot && /^Cannot read properties of (?:undefined|null) \(reading 'id'\)/.test(message)) {
    const field = referenceFields.find(field => manifest?.[field] == null);
    if (field && manifest) return { ...issue, file: manifestFile, field, message: "Missing scenario data reference." };
  }
  if (message.startsWith("Duplicate content ID: " + id + ".instance.")) {
    const field = historicalAir ? "aircraft[].id" : "surface[].id or groups[].id";
    return { ...issue, file: assetFile("deployment"), field };
  }
  if (message.startsWith("Invalid scenario data reference:") || message.startsWith("Unsupported data schema:") ||
      message === "Data ID does not match manifest" || message.startsWith("Duplicate content ID:")) {
    const referenceId = message === "Data ID does not match manifest" ? error.expected : message.split(": ")[1];
    const fields = referenceFields.filter(field => manifest[field]?.id === referenceId);
    if (fields.length) {
      if (message === "Data ID does not match manifest" && fields.length === 1) {
        return { ...issue, file: assetFile(fields[0]), field: "id" };
      }
      if (enableHistoricalPilot && message.startsWith("Unsupported data schema:") && fields.length === 1) {
        return { ...issue, file: assetFile(fields[0]), field: "schemaVersion" };
      }
      return { ...issue, file: manifestFile, field: fields.join(" and ") };
    }
  }
  if (message.startsWith("Missing canvas-compatible SVG path: ")) {
    const file = relativeTo(root, path.resolve(root, message.slice("Missing canvas-compatible SVG path: ".length)));
    return { ...issue, ...(file && { file }) };
  }
  if (message.startsWith("Unsupported ruleset or version:")) {
    let field = "id or rulesVersion";
    if (historicalAir) field = id === historicalId ? "rulesVersion" : "id";
    else if (enableHistoricalPilot && id === historicalId) field = "ruleset";
    return { ...issue, file: manifestFile, field };
  }
  if (message === "Invalid scenario version") return { ...issue, file: manifestFile, field: "version" };
  if (message === "Invalid ruleset") return { ...issue, file: manifestFile, field: "ruleset" };
  if (message === "Invalid rules version") return { ...issue, file: manifestFile, field: "rulesVersion" };
  if (message === "Invalid scenario modes" || message === "Expected local mode only") {
    return { ...issue, file: manifestFile, field: "modes" };
  }
  const mapFields = historicalAir && mapField && historicalMapFields.get(message);
  if (mapFields) {
    const field = mapFields.map(field => mapField + field).join(" or ");
    return { ...issue, file: assetFile("map"), field };
  }
  const location = (historicalAir && historicalLocations.find(([pattern]) => pattern.test(message))) ||
    locations.find(([pattern]) => pattern.test(message));
  if (location) {
    const [, asset, field] = location;
    return { ...issue, file: assetFile(asset), field };
  }
  return issue;
}

function validate(library, id, enableHistoricalPilot) {
  const fail = error => ({ ok: false, scenarioId: id, error });
  const manifestFile = "scenarios/" + id + "/scenario.json";
  let root;
  let manifest;
  // Keep the manifest's paths for diagnostics when Core reports a content error.
  try {
    root = fs.realpathSync(library);
    const file = fs.realpathSync(path.join(root, manifestFile));
    if (!relativeTo(root, file) || !fs.statSync(file).isFile()) {
      return fail({ code: "read-error", file: manifestFile, message: "Use a regular manifest file inside Library." });
    }
    manifest = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    const file = root ? manifestFile : ".";
    if (error instanceof SyntaxError) return fail({ code: "invalid-json", file, message: "Correct the JSON syntax." });
    return fail({ code: error.code === "ENOENT" ? "missing-file" : "read-error", file,
      message: root ? "Check the scenario ID and make sure its manifest is readable."
        : "Use the root of a readable local Library checkout or copy." });
  }
  let mapField;
  try {
    const { scenario, adapter } = loadScenarioWithAdapter(root, id,
      identity => selectPreflightAdapter(identity, enableHistoricalPilot));
    if (scenario.manifest.ruleset === historicalRuleset) {
      // The adapter uses the same diagnostics for both location lists.
      const map = new Proxy(scenario.map, { get(target, field, receiver) {
        if (field === "bases" || field === "sectors") mapField = field;
        return Reflect.get(target, field, receiver);
      } });
      adapter.createSimulation({ ...scenario, map });
    } else {
      adapter.createSimulation(scenario);
    }
    const { version, ruleset, rulesVersion } = scenario.manifest;
    return { ok: true, scenarioId: id, version, ruleset, rulesVersion, definition: definitionFor(scenario) };
  } catch (error) {
    return fail(coreDiagnostic(error, root, id, manifestFile, manifest, enableHistoricalPilot, mapField));
  }
}

function print(report, json) {
  if (json) console.log(JSON.stringify(report, null, 2));
  else if (report.ok) {
    console.log(`Valid scenario ${report.scenarioId} v${report.version} (${report.ruleset} v${report.rulesVersion})`);
    console.log("Core definition SHA-256 " + report.definition.sha256);
  } else {
    const { file, field, message } = report.error;
    const location = [file, field].filter(Boolean).map(clean).join(" · ");
    console.error((location ? location + " · " : "") + message);
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  let library;
  let id;
  let json;
  let enableHistoricalPilot;
  try {
    const { positionals, values } = parseArgs({ args, allowPositionals: true,
      options: { json: { type: "boolean" }, "historical-pilot": { type: "boolean" } } });
    [library, id] = positionals;
    json = values.json;
    enableHistoricalPilot = values["historical-pilot"] === true;
    // The early manifest read needs a single path segment. Core owns the ID grammar.
    if (positionals.length !== 2 || !library.trim() || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(id)) throw new Error();
  } catch {
    print({ ok: false, error: { code: "invalid-arguments", message: usage } }, json || args.includes("--json"));
    process.exitCode = 2;
    return;
  }
  const report = validate(library, id, enableHistoricalPilot);
  print(report, json);
  process.exitCode = report.ok ? 0 : 1;
}

main(process.argv.slice(2));
