"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const usage = "node scripts/validate-scenario.cjs LIBRARY_DIR SCENARIO_ID [--json]";
const supportedFamily = "aeronaval.midway";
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

const clean = value => String(value).replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

function relativeTo(root, file) {
  const relative = path.relative(root, file);
  if (relative === ".." || relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) return null;
  return relative.split(path.sep).join("/") || ".";
}

function selectPreflightAdapter(identity) {
  if (identity.ruleset !== supportedFamily) {
    const error = new Error("Unsupported scenario family " + JSON.stringify(identity.ruleset) +
      ". Supported: " + supportedFamily + ".");
    error.code = "unsupported-family";
    throw error;
  }
  return selectAdapter(identity);
}

function coreDiagnostic(error, root, id, manifestFile, manifest) {
  // Node can append a multi-line assertion diff to Core's message.
  const message = error.message.split("\n", 1)[0];
  const assetFile = field => typeof manifest?.[field]?.file === "string"
    ? path.posix.join(path.posix.dirname(manifestFile), manifest[field].file) : manifestFile;
  const issue = { code: "invalid-content", message: clean(message) };
  if (error.code === "unsupported-family") return { ...issue, code: error.code, file: manifestFile, field: "ruleset" };
  if (error.path || error.syscall || error.code === "ERR_ACCESS_DENIED") {
    const file = error.path && relativeTo(root, error.path);
    return { code: error.code === "ENOENT" ? "missing-file" : "read-error", ...(file && { file }),
      message: error.code === "ENOENT" ? "Restore the missing Library file or correct its reference."
        : "Check that the Library path is readable (" + error.code + ")." };
  }
  if (error instanceof SyntaxError) {
    return { code: "invalid-json", message: "Check the JSON referenced by " + manifestFile + " and the units catalog." };
  }
  if (message.startsWith("Duplicate content ID: " + id + ".instance.")) {
    return { ...issue, file: assetFile("deployment"), field: "surface[].id or groups[].id" };
  }
  if (message.startsWith("Invalid scenario data reference:") || message.startsWith("Unsupported data schema:") ||
      message === "Data ID does not match manifest" || message.startsWith("Duplicate content ID:")) {
    const referenceId = message === "Data ID does not match manifest" ? error.expected : message.split(": ")[1];
    const fields = referenceFields.filter(field => manifest[field]?.id === referenceId);
    if (fields.length) {
      if (message === "Data ID does not match manifest" && fields.length === 1) {
        return { ...issue, file: assetFile(fields[0]), field: "id" };
      }
      return { ...issue, file: manifestFile, field: fields.join(" and ") };
    }
  }
  if (message.startsWith("Missing canvas-compatible SVG path: ")) {
    const file = relativeTo(root, path.resolve(root, message.slice("Missing canvas-compatible SVG path: ".length)));
    return { ...issue, ...(file && { file }) };
  }
  if (message.startsWith("Unsupported ruleset or version:")) {
    return { ...issue, file: manifestFile, field: "id or rulesVersion" };
  }
  if (message === "Invalid scenario version") return { ...issue, file: manifestFile, field: "version" };
  if (message === "Invalid ruleset") return { ...issue, file: manifestFile, field: "ruleset" };
  if (message === "Invalid rules version") return { ...issue, file: manifestFile, field: "rulesVersion" };
  if (message === "Invalid scenario modes") return { ...issue, file: manifestFile, field: "modes" };
  const location = locations.find(([pattern]) => pattern.test(message));
  if (location) {
    const [, asset, field] = location;
    return { ...issue, file: assetFile(asset), field };
  }
  return issue;
}

function validate(library, id) {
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
  try {
    const { scenario, adapter } = loadScenarioWithAdapter(root, id, selectPreflightAdapter);
    adapter.createSimulation(scenario);
    const { version, ruleset, rulesVersion } = scenario.manifest;
    return { ok: true, scenarioId: id, version, ruleset, rulesVersion, definition: definitionFor(scenario) };
  } catch (error) {
    return fail(coreDiagnostic(error, root, id, manifestFile, manifest));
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
  try {
    const { positionals, values } = parseArgs({ args, allowPositionals: true, options: { json: { type: "boolean" } } });
    [library, id] = positionals;
    json = values.json;
    // The early manifest read needs a single path segment. Core owns the ID grammar.
    if (positionals.length !== 2 || !library.trim() || !/^[a-zA-Z0-9][a-zA-Z0-9.-]*$/.test(id)) throw new Error();
  } catch {
    print({ ok: false, error: { code: "invalid-arguments", message: usage } }, json || args.includes("--json"));
    process.exitCode = 2;
    return;
  }
  const report = validate(library, id);
  print(report, json);
  process.exitCode = report.ok ? 0 : 1;
}

main(process.argv.slice(2));
