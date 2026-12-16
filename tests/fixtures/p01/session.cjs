"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { inventory } = require("../../../scripts/design-copy-files.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");
const { loadScenario } = require("../../../server/scenario-content.cjs");

const cli = require.resolve("../../p01-playtest.cjs");
const midway = "midway-1942";
const fingerprint = library => definitionFor(loadScenario(library, midway)).sha256;

function fixture(t) {
  const library = fs.realpathSync(process.env.LIBRARY_DIR);
  const website = fs.realpathSync(process.env.WEBSITE_DIR);
  const original = [library, website].map(dir => inventory(dir, true));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "p01-"));
  const temp = path.join(root, "private temp");
  const foreign = path.join(temp, "t04b-server-existing");
  fs.mkdirSync(foreign, { recursive: true });
  const unrelated = path.join(foreign, "existing.sqlite");
  fs.writeFileSync(unrelated, "unrelated data");
  fs.writeFileSync(path.join(foreign, "a".repeat(24) + ".bin"), "unrelated room");
  const before = inventory(temp);
  t.after(() => {
    try {
      assert.deepEqual(inventory(temp), before, "Leaked data or changed unrelated files");
      assert.deepEqual([library, website].map(dir => inventory(dir, true)), original, "Changed a source tree");
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  const env = {
    ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, DATA_DIR: foreign,
    LIBRARY_DIR: foreign, SCENARIO_CATALOG_FILE: unrelated, MIDWAY_ACCESS_FILE: unrelated,
    MIDWAY_SESSION_SECRET_FILE: unrelated, MIDWAY_INVITATIONS_DB: unrelated, MIDWAY_PAYMENTS_FILE: unrelated,
    MIDWAY_WEBSITE_PREVIEW_DIR: foreign, MIDWAY_SUPABASE_AUTH_URL: "http://127.0.0.1:1",
    MIDWAY_PILOT_ORGANIZATION: "1", MIDWAY_PILOT_GROUPING: "1", HOST: "0.0.0.0", PORT: "1"
  };
  return { root, temp, library, website, env };
}

async function closed(url) {
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(6000) }),
    error => error.cause?.code === "ECONNREFUSED", "Core still listening");
}

// Drive the operator's stdin, including restart. Each boot must report
// the supplied definition, even when the input directory has since changed.
async function playtest(t, { library, website, env }, flags, exercise, shutdown = "quit") {
  const expected = fingerprint(library);
  const child = spawn(process.execPath, [cli, library, website, ...flags], { env, windowsHide: true });
  const exit = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  t.signal.addEventListener("abort", () => child.stdin.end(), { once: true });
  const session = { expected, restart: boot };
  async function boot() {
    const previous = session.home;
    if (previous) child.stdin.write("restart\n");
    let hash;
    for (;;) {
      const { done, value } = await lines.next();
      assert.ok(!done, "Launcher stopped before readiness: " + errors);
      if (value.startsWith(midway + " ")) hash = /SHA-256 ([0-9a-f]{64}) /.exec(value)?.[1];
      if (!value.startsWith("Play: ")) continue;
      assert.equal(hash, expected);
      const home = value.slice(6);
      assert.match(home, /^http:\/\/127\.0\.0\.1:\d+\/p01\/[0-9a-f]{16}\/web\/$/);
      session.home = home;
      session.base = new URL("../", home).href;
      if (previous) {
        assert.notEqual(new URL(previous).pathname, new URL(home).pathname);
        if (new URL(previous).origin !== new URL(home).origin) await closed(previous);
      }
      t.diagnostic("Verified " + hash + " at " + new URL(home).origin);
      return;
    }
  }
  try {
    await boot();
    await exercise(session);
  } finally {
    if (shutdown === "eof") child.stdin.end();
    else if (child.stdin.writable) child.stdin.write("quit\n");
    let forced = false;
    const timer = setTimeout(() => { forced = true; child.stdin.end(); }, 10000);
    const result = await exit;
    clearTimeout(timer);
    assert.deepEqual(result, [0, null], errors);
    assert.equal(forced, false, "quit needed EOF");
    if (session.home) await closed(session.home);
  }
}

module.exports = { cli, midway, fixture, fingerprint, playtest };
