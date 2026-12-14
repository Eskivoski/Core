"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { render } = require("./duration-editor/page.cjs");

const usage = "node scripts/scenario-duration-editor.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html";

function readSource(library, id) {
  const historical = id === "battle-of-britain-1940";
  if (!historical && id !== "midway-1942") {
    throw new Error("Choose midway-1942 or battle-of-britain-1940.");
  }
  const { scenario, adapter } = loadScenarioWithAdapter(library, id,
    identity => selectAdapter(identity, { enableHistoricalPilot: historical }));
  adapter.createSimulation(scenario);
  const { fullMinutes, demoMinutes, rounds } = scenario.objectives;
  if (!historical && ![fullMinutes, demoMinutes].every(Number.isSafeInteger)) {
    throw new Error("Source minutes must be safe integers.");
  }
  // Only fixed IDs, validated numbers and a Core digest cross into the page.
  return {
    id, sha256: definitionFor(scenario).sha256,
    ...(historical ? { rounds, pointsPerRound: scenario.balance.pointsPerRound } : { fullMinutes, demoMinutes })
  };
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function outputPath(library, target) {
  const name = path.basename(target);
  if (!target.toLowerCase().endsWith(".html") || path.extname(name).toLowerCase() !== ".html" ||
      (process.platform === "win32" && /[<>:"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\./i.test(name))) {
    throw new Error("Specify a new .html file.");
  }
  const requested = path.resolve(target);
  const source = fs.realpathSync.native(library);
  const output = path.join(fs.realpathSync.native(path.dirname(requested)), name);
  if (inside(path.resolve(library), requested) || inside(source, requested) || inside(source, output)) {
    throw new Error("Choose a destination outside Library.");
  }
  return output;
}

function writeNew(file, content) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, content, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    fs.unlinkSync(file);
    throw error;
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  if (args.length !== 3 || args.some(arg => !arg.trim() || arg.startsWith("--"))) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const [library, id, destination] = args;
  try {
    const source = readSource(library, id);
    const output = outputPath(library, destination);
    writeNew(output, render(source));
    console.log("Created private duration editor for " + id + " · SHA-256 " + source.sha256);
  } catch (error) {
    const message = error.code === "EEXIST" ? "Destination already exists. Choose a new file." : error.message;
    console.error(message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
