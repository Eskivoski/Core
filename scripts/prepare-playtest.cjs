"use strict";

const { spawn, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { locations } = require("./design-copy-files.cjs");

const commandLine = "node scripts/prepare-playtest.cjs SOURCE_LIBRARY PROPOSAL.json NEW_FOLDER";
const usage = commandLine + " [--play WEBSITE_DIR]\n       " + commandLine + " --single-scenario SCENARIO_ID";
const midway = "midway-1942";
const air = "battle-of-britain-1940";
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
const airOption = id => id === air ? ["--historical-pilot"] : [];
const clean = value => String(value).split(/\r?\n/, 1)[0].replace(/[\x00-\x1f\x7f-\x9f]/g, " ");

function command(script, args) {
  const result = spawnSync(process.execPath, [path.join(__dirname, script), ...args], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, windowsHide: true
  });
  if (result.error) throw new Error(script + ": " + result.error.message);
  if (result.status === 0) return result.stdout;
  let detail = result.stderr.trim();
  if (!detail) {
    try { detail = JSON.parse(result.stdout)?.error?.message; } catch {}
  }
  throw new Error(script + ": " + (detail || "Stopped (" + (result.signal ?? result.status) + ")"));
}

function metadata({ scenarioId, version, ruleset, rulesVersion, definition }) {
  return { scenarioId, version, ruleset, rulesVersion, definition };
}

function validate(library, id) {
  const result = JSON.parse(command("validate-scenario.cjs", [library, id, ...airOption(id), "--json"]));
  if (!result.ok || result.scenarioId !== id || result.definition?.schemaVersion !== 1 ||
      typeof result.definition.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(result.definition.sha256)) {
    throw new Error("Invalid validation report for " + id);
  }
  return metadata(result);
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function playSource(requested, library, file, destination) {
  const website = fs.realpathSync.native(requested);
  for (const root of [library, destination]) {
    if (inside(root, website) || inside(website, root)) {
      throw new Error("Use separate Website, Library and output directories");
    }
  }
  if (inside(website, file)) throw new Error("Keep the proposal outside Website");
  if (!fs.statSync(path.join(website, "scripts/stage-historical-pilot.cjs"), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Missing historical Website staging script");
  }
  const temp = fs.realpathSync.native(os.tmpdir());
  if ([library, destination, website].some(root => inside(root, temp))) {
    throw new Error("Use a temporary directory outside Library, Website and the output folder");
  }
  return website;
}

function prepare(library, file, destination, singleId) {
  const proposal = fs.readFileSync(file);
  const draft = path.join(destination, "Library");
  const preview = path.join(destination, "preview.html");

  // Claim the outer directory first. The writer validates the proposal
  // against the requested scope and creates the Library itself.
  fs.mkdirSync(destination, { mode: 0o700 });
  try {
    const scope = singleId ? ["--single-scenario", singleId] : [];
    command("create-design-copy.cjs", [library, file, draft, ...scope]);
    if (!proposal.equals(fs.readFileSync(file))) throw new Error("Proposal changed during preparation");
    const { schemaVersion, scenarioId, baseDefinitionSha256 } = JSON.parse(proposal.toString("utf8"));
    if (![midway, air].includes(scenarioId) || (singleId && scenarioId !== singleId)) {
      throw new Error("Unexpected proposal scenario");
    }

    const before = validate(library, scenarioId);
    const after = validate(draft, scenarioId);
    if (before.definition.sha256 !== baseDefinitionSha256 ||
        before.definition.sha256 === after.definition.sha256 ||
        !isDeepStrictEqual({ ...before, definition: after.definition }, after)) {
      throw new Error("The source or revised scenario does not match the proposal");
    }
    let sibling;
    if (!singleId) {
      const siblingId = scenarioId === midway ? air : midway;
      sibling = validate(draft, siblingId);
      if (!isDeepStrictEqual(validate(library, siblingId), sibling)) {
        throw new Error("The sibling scenario changed during preparation");
      }
    }

    const comparison = command("compare-scenarios.cjs", [library, scenarioId, draft, scenarioId,
      ...airOption(scenarioId), "--json"]);
    const report = JSON.parse(comparison);
    if (!report.ok || report.schemaVersion !== 1 || report.result !== "changed" ||
        !Array.isArray(report.identityChanges) || report.identityChanges.length ||
        !isDeepStrictEqual(metadata(report.before), before) || !isDeepStrictEqual(metadata(report.after), after)) {
      throw new Error("The comparison does not match the verified definitions");
    }

    command("preview-scenario.cjs", [draft, scenarioId, preview, ...airOption(scenarioId)]);
    const html = fs.readFileSync(preview, "utf8");
    const header = html.slice(html.indexOf("<header>"), html.indexOf("</header>"));
    if (!header.includes("<h1>" + scenarioId + "</h1>") ||
        !header.includes("Scenario version " + after.version + " · " + after.ruleset + " v" + after.rulesVersion) ||
        !header.includes("<dt>Core definition SHA-256</dt><dd><code>" + after.definition.sha256 + "</code></dd>")) {
      throw new Error("The preview does not match the verified revised definition");
    }

    fs.writeFileSync(path.join(destination, "comparison.json"), comparison, { flag: "wx", mode: 0o600 });
    const receipt = {
      schemaVersion: singleId ? 2 : 1,
      proposal: { schemaVersion, sha256: sha256(proposal) },
      changed: { before, after },
      ...(singleId ? { scope: "single-scenario" } : { unchanged: sibling }),
      artifacts: { "comparison.json": sha256(comparison), "preview.html": sha256(html) }
    };
    const fd = fs.openSync(path.join(destination, "receipt.json"), "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(receipt, null, 2) + "\n");
    } catch (error) {
      fs.closeSync(fd);
      fs.unlinkSync(path.join(destination, "receipt.json"));
      throw error;
    }
    fs.closeSync(fd);
    return draft;
  } catch (error) {
    // E06 rolls back its own partial copy. Preserve any remaining files and
    // mark the folder as incomplete by leaving it without a receipt.
    try {
      fs.rmdirSync(destination);
    } catch {
      throw new Error(clean(error.message) + ". Incomplete output at " + destination);
    }
    throw error;
  }
}

async function play(draft, website) {
  const child = spawn(process.execPath, [path.join(__dirname, "../tests/e10-playtest.cjs"), draft, website],
    { stdio: "inherit" });
  // The terminal sends Ctrl+C to the foreground child too. Wait for E10
  // to clean up its server instead of exiting on the parent's interrupt.
  const waitForChild = () => {};
  process.on("SIGINT", waitForChild);
  try {
    const [code, signal] = await once(child, "close");
    if (code !== 0) throw new Error("Private Play stopped (" + (signal ?? code) + ")");
  } finally {
    process.off("SIGINT", waitForChild);
  }
}

async function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  const withPlay = args.length === 5 && args[3] === "--play";
  const single = args.length === 5 && args[3] === "--single-scenario";
  const inputs = args.slice(0, 3).concat(withPlay || single ? args[4] : []);
  if ((args.length !== 3 && !withPlay && !single) || inputs.some(value => !value.trim() || value.startsWith("--"))) {
    console.error("Usage: " + usage);
    process.exitCode = 2;
    return;
  }
  const { library, file, destination } = locations(...args.slice(0, 3));
  const website = withPlay ? playSource(args[4], library, file, destination) : undefined;
  const draft = prepare(library, file, destination, single ? args[4] : undefined);
  if (website) await play(draft, website);
  console.log("Prepared private playtest at " + JSON.stringify(destination));
}

main(process.argv.slice(2)).catch(error => {
  console.error("Could not complete private playtest: " + clean(error.message));
  process.exitCode = 1;
});
