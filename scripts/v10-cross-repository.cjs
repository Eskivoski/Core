"use strict";

const { fork, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");

const inputOptions = ["core", "website", "library", "historical-library", "legacy-server",
  "node-modules", "chrome", "scratch"];
const help = "Usage: node scripts/v10-cross-repository.cjs " +
  inputOptions.map(key => `--${key} <path>`).join(" ") + " [--timeout-ms <milliseconds>]";
const worker = path.join(__dirname, "v10-test-worker.cjs");
const windows = process.platform === "win32";

function parse() {
  const keys = [...inputOptions, "timeout-ms"];
  const { values } = parseArgs({ options: Object.fromEntries([
    ...keys.map(key => [key, { type: "string", multiple: true }]), ["help", { type: "boolean" }]
  ]) });
  if (values.help) return null;
  for (const key of keys) {
    if (key === "timeout-ms" && !values[key]) continue;
    if (values[key]?.length !== 1 || !values[key][0]) throw new Error(`Supply --${key} exactly once`);
    values[key] = values[key][0];
  }
  const timeout = Number(values["timeout-ms"] ?? 240000);
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 2147483647) {
    throw new Error("--timeout-ms must be a positive integer no greater than 2147483647");
  }
  values.timeout = timeout;
  return values;
}

function resolveInputs(options) {
  const missing = [];
  for (const key of inputOptions) {
    const file = key === "legacy-server" || key === "chrome";
    try {
      const location = fs.realpathSync(options[key]);
      const stat = fs.statSync(location);
      if (file ? !stat.isFile() : !stat.isDirectory()) throw new Error();
      fs.accessSync(location, key === "chrome" && !windows ? fs.constants.X_OK : fs.constants.R_OK);
      options[key] = location;
    } catch {
      missing.push(`--${key} (${file ? "readable file or executable" : "readable directory"} required)`);
    }
  }
  if (missing.length) throw new Error("Missing or unusable inputs: " + missing.join(", "));
  if (!fs.statSync(path.join(options["node-modules"], "playwright/package.json"), { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Missing Playwright in --node-modules (expected playwright/package.json)");
  }
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function fingerprint(root, label) {
  const entries = [];
  function walk(dir, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!prefix && entry.name === ".git") continue;
      const relative = prefix + entry.name;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(absolute, relative + "/");
      else if (entry.isFile()) entries.push([relative, sha256(fs.readFileSync(absolute))]);
      else throw new Error(`${label} must contain only regular files and directories`);
    }
  }
  try {
    walk(root);
  } catch (error) {
    if (error.code) throw new Error(`Cannot fingerprint ${label} (${error.code})`);
    throw error;
  }
  entries.sort(([a], [b]) => Number(a > b) - Number(a < b));
  if (!entries.length) throw new Error(`${label} contains no source files`);
  return { sha256: sha256(JSON.stringify(entries)), files: entries.length };
}

function overlapsSource(scratch, root) {
  const relative = path.relative(root, scratch);
  return !relative || (relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative));
}

function sources(options) {
  return {
    Core: options.core,
    Website: options.website,
    currentLibrary: options.library,
    historicalLibrary: options["historical-library"],
    IC004: path.dirname(options["legacy-server"])
  };
}

function suites(options) {
  return [{
    name: "Core scenario-website", root: options.core, file: "tests/scenario-website.cjs",
    library: "historical-library", required: [
      "Website #22 and Core share Play, OTP, invites, listing, re-entry and logout on loopback",
      "New game updates the Website bookmark and lets the host reopen the very same room",
      "signing in inside the original Midway demo also refreshes Website",
      "signing out inside the Play lobby clears the Website account and bookmark",
      "signing out inside the legacy Midway lobby clears the Website account and bookmark",
      "a dropped poll retries the same room and a denied poll closes it without JSON",
      "a stale lobby cannot create a game as the next signed-in account",
      "returning to an open lobby drops the private game list after logout",
      "returning to an open lobby drops the private game list after revocation",
      "the lobby retries a dropped session check without fetching the game list again",
      "a visible lobby clears its list after logout in another Website tab without a focus event",
      "a direct room keeps its URL for reauthentication when the session ends",
      "a revoked direct room link returns to a usable lobby",
      "an open Play tab drops its private view on logout",
      "an open Play tab drops its private view on revocation",
      "IC 004 migrates a path-limited browser seat with a reference",
      "IC 004 migrates a path-limited browser seat with email sign-in"
    ]
  }, {
    name: "Website navigation with real Core", root: options.website, file: "tests/play-core-browser.cjs",
    library: "library", required: ["Website Play and My Games use current rooms and permissions from published Core"],
    stage: "stage-historical-pilot.cjs"
  }, {
    name: "H06 historical scenarios", root: options.core, file: "tests/h06-browser.cjs",
    library: "library", required: ["H06 Play, two historical clients, private turns and both recovered results"],
    stage: "stage-historical-pilot.cjs"
  }, {
    name: "T07 two-family pilot", root: options.core, file: "tests/t07-browser.cjs",
    library: "library", required: ["T07 staged Play and real Core share two room families across a restart"],
    stage: "stage-family-pilot.cjs"
  }];
}

function suiteEnv(options, suite, temp) {
  const env = {};
  for (const key of ["PATH", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return {
    ...env, TEMP: temp, TMP: temp, TMPDIR: temp,
    NODE_PATH: options["node-modules"], CHROME_BIN: options.chrome,
    WEBSITE_DIR: options.website, LIBRARY_DIR: options[suite.library],
    H06_CORE_DIR: options.core, T07_CORE_DIR: options.core,
    H06_BASE_PATH: "/review/pilot", T07_BASE_PATH: "/review/pilot",
    ...(suite.library === "historical-library" && { MIDWAY_LEGACY_SERVER: options["legacy-server"] })
  };
}

function terminate(child) {
  if (!child.pid) return;
  if (windows) {
    const kill = spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
      timeout: 5000, windowsHide: true, stdio: "ignore"
    });
    if (kill.status !== 0) child.kill();
    return;
  }
  function signal(name) {
    try { process.kill(-child.pid, name); } catch (error) {
      if (error.code !== "ESRCH") child.kill(name);
    }
  }
  signal("SIGTERM");
  // Give Playwright time to close the browser it launched in a separate group.
  return new Promise(resolve => setTimeout(() => { signal("SIGKILL"); resolve(); }, 1000));
}

async function runSuite(options, suite, temp, signal) {
  const file = path.join(suite.root, suite.file);
  const isFile = candidate => fs.statSync(candidate, { throwIfNoEntry: false })?.isFile();
  if (!isFile(file)) return { problem: "Missing test entry point: " + suite.file };
  if (suite.stage && !isFile(path.join(options.website, "scripts", suite.stage))) {
    return { problem: "Missing Website staging script: scripts/" + suite.stage };
  }
  if (signal.aborted) return { problem: "Run interrupted before this suite" };

  return new Promise(resolve => {
    const settings = { file, required: suite.required,
      ...(suite.library === "historical-library" && { core: options.core }) };
    const child = fork(worker, [JSON.stringify(settings)], {
      cwd: suite.root, env: suiteEnv(options, suite, temp), execArgv: [],
      detached: !windows, windowsHide: true, stdio: ["ignore", "ignore", "ignore", "ipc"]
    });
    let result, stopped, teardown;
    function stop(problem) {
      if (stopped) return;
      stopped = problem;
      teardown = terminate(child);
    }
    const cancel = () => stop("Run interrupted");
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => stop(`Suite timed out after ${options.timeout} ms`), options.timeout);
    child.on("message", message => { result = message; });
    child.on("error", () => { result = { problem: "Could not start or communicate with the test worker" }; });
    child.on("close", async (code, childSignal) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      await teardown;
      if (stopped) return resolve({ problem: stopped });
      if (result?.problem) return resolve(result);
      if (code !== 0 || !result) {
        return resolve({ problem: `Test worker did not complete (${childSignal || `exit ${code}`})` });
      }
      resolve(result);
    });
  });
}

async function main() {
  const options = parse();
  if (!options) return console.log(help);
  if (Number(process.versions.node.split(".")[0]) < 24) throw new Error("Node 24 or newer is required");
  resolveInputs(options);
  const roots = sources(options);
  if (Object.values(roots).some(root => overlapsSource(options.scratch, root))) {
    throw new Error("--scratch must be outside all input trees");
  }
  const identities = Object.fromEntries(Object.entries(roots).map(([label, root]) => [label, fingerprint(root, label)]));
  if (identities.currentLibrary.sha256 === identities.historicalLibrary.sha256) {
    throw new Error("Current and historical Library inputs contain the same files");
  }
  console.log(JSON.stringify({ inputs: identities, legacyServerSha256: sha256(fs.readFileSync(options["legacy-server"])),
    node: process.version,
    playwright: require(path.join(options["node-modules"], "playwright/package.json")).version }));

  const controller = new AbortController();
  const cancel = () => controller.abort();
  const temp = fs.mkdtempSync(path.join(options.scratch, "v10-"));
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    for (const suite of suites(options)) {
      const result = await runSuite(options, suite, temp, controller.signal);
      console.log(JSON.stringify({ suite: suite.name, file: suite.file,
        library: suite.library === "library" ? "currentLibrary" : "historicalLibrary",
        success: false, ...result }));
      if (!result.success) process.exitCode = 1;
    }
    for (const [label, root] of Object.entries(roots)) {
      if (fingerprint(root, label).sha256 !== identities[label].sha256) {
        process.exitCode = 1;
        console.error(JSON.stringify({ problem: `${label} changed during the checks` }));
      }
    }
    if (controller.signal.aborted) process.exitCode = 1;
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  }
  console.log(JSON.stringify({ success: !process.exitCode }));
}

main().catch(error => {
  console.error(JSON.stringify({ problem: error.path ? `Local filesystem operation failed (${error.code})` : error.message,
    success: false }));
  process.exitCode = 1;
});
