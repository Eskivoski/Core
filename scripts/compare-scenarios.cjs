"use strict";

const { parseArgs } = require("node:util");
const { compare, load } = require("./scenario-comparison.cjs");

const usage = "node scripts/compare-scenarios.cjs BEFORE_LIBRARY BEFORE_ID AFTER_LIBRARY AFTER_ID [--historical-pilot] [--json]";
const titles = {
  identical: "Identical resolved definitions.",
  "identity-only": "Only scenario namespace identifiers changed.",
  changed: "Resolved scenario differences need review."
};

function display(value) {
  if (value === undefined) return "(absent)";
  const text = JSON.stringify(value);
  return text.length > 100 ? text.slice(0, 97) + "..." : text;
}

function print(report, json) {
  if (json) return console.log(JSON.stringify(report, null, 2));
  if (!report.ok) {
    const { side, scenarioId, code, file, message } = report.error;
    return console.error([side && `${side} ${display(scenarioId)}`, code, file && display(file), message]
      .filter(Boolean).join(" · "));
  }
  for (const [side, entry] of [["Before", report.before], ["After", report.after]]) {
    console.log(`${side} ${entry.scenarioId} v${entry.version} (${entry.ruleset} v${entry.rulesVersion})`);
    console.log(`  Core SHA-256 ${entry.definition.sha256}`);
    if (entry.scoring) {
      const { rounds, pointsPerRound, maximumPoints } = entry.scoring;
      console.log(`  Rounds ${rounds} · Points per round ${pointsPerRound} · Maximum points ${maximumPoints}`);
    }
  }
  console.log(titles[report.result]);
  if (report.identityChanges.length) {
    console.log("Namespace changes:");
    for (const { path, before, after } of report.identityChanges) {
      console.log(`  ${path}: ${display(before)} -> ${display(after)}`);
    }
    const qualified = report.instances.filter(({ before, after }) =>
      before && after && before.qualifiedId !== after.qualifiedId).length;
    console.log(`  ${qualified} matched instances use a different qualified ID.`);
  }
  const groups = Map.groupBy(report.changes, change => change.category);
  for (const [category, changes] of groups) {
    console.log(`${category} (${changes.length}):`);
    const limit = category === "unclassified" ? changes.length : 5;
    for (const { path, before, after } of changes.slice(0, limit)) {
      const left = display(before);
      const right = display(after);
      // An edit near the end of a silhouette can leave both previews identical.
      const detail = report.before.ruleset === "air.sector" && left === right
        ? "Changed. Use --json for full values." : `${left} -> ${right}`;
      console.log(`  ${JSON.stringify(path)}: ${detail}`);
    }
    if (changes.length > limit) console.log(`  ${changes.length - limit} more. Use --json for all differences.`);
  }
}

function reject(error, json, code) {
  print({ schemaVersion: 1, ok: false, error }, json);
  process.exitCode = code;
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  let positionals;
  let json;
  let options;
  try {
    const parsed = parseArgs({ args, allowPositionals: true, options: {
      json: { type: "boolean" }, "historical-pilot": { type: "boolean" }
    } });
    positionals = parsed.positionals;
    json = parsed.values.json;
    options = { enableHistoricalPilot: parsed.values["historical-pilot"] };
    if (positionals.length !== 4 || positionals.some(value => !value.trim())) throw new Error();
  } catch {
    return reject({ code: "invalid-arguments", message: usage }, json || args.includes("--json"), 2);
  }

  const [beforeLibrary, beforeId, afterLibrary, afterId] = positionals;
  const before = load(beforeLibrary, beforeId, options);
  if (before.error) return reject({ side: "before", ...before.error }, json, 1);
  const after = load(afterLibrary, afterId, options);
  if (after.error) return reject({ side: "after", ...after.error }, json, 1);
  let report;
  try {
    report = compare(before, after);
  } catch {
    return reject({ code: "comparison-error", message: "Could not compare the resolved definitions." }, json, 1);
  }
  if (!report.ok) process.exitCode = 1;
  print(report, json);
}

main(process.argv.slice(2));
