"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { loadScenario } = require("../../../server/scenario-content.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");

const cli = path.resolve(__dirname, "../../e10-playtest.cjs");
const midway = "midway-1942";
const air = "battle-of-britain-1940";

function digest(root) {
  const hash = createHash("sha256");
  for (const name of fs.readdirSync(root, { recursive: true }).sort()) {
    const file = path.join(root, name);
    hash.update(JSON.stringify(name));
    if (fs.statSync(file).isFile()) hash.update(createHash("sha256").update(fs.readFileSync(file)).digest());
  }
  return hash.digest("hex");
}

function fixture(t) {
  const source = fs.realpathSync(process.env.LIBRARY_DIR);
  const website = fs.realpathSync(process.env.WEBSITE_DIR);
  const before = [source, website].map(digest);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e10-"));
  const draft = path.join(root, "Private Library");
  const temp = path.join(root, "scratch");
  t.after(() => {
    try {
      assert.deepEqual([source, website].map(digest), before, "Changed an input export");
      assert.deepEqual(fs.readdirSync(temp), [], "Leaked pilot data");
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  fs.mkdirSync(temp);
  for (const name of ["units", "scenarios/" + midway, "scenarios/" + air]) {
    fs.cpSync(path.join(source, name), path.join(draft, name), { recursive: true,
      filter(file) {
        const info = fs.lstatSync(file);
        return info.isDirectory() || (info.isFile() && /\.(json|svg)$/.test(file));
      }
    });
  }
  function edit(id, fields, name = "objectives.json") {
    const file = path.join(draft, "scenarios", id, name);
    const data = JSON.parse(fs.readFileSync(file));
    fs.writeFileSync(file, JSON.stringify({ ...data, ...fields }));
  }
  const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, E10_BASE_PATH: "/review/private/pilot" };
  return { draft, source, website, temp, edit, env };
}

function fingerprint(root, id) {
  const content = id === air ? require("../../../server/adapters/historical-air/content.cjs") : undefined;
  return definitionFor(loadScenario(root, id, content)).sha256;
}

async function closed(url) {
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(5000) }), error => error.cause?.code === "ECONNREFUSED");
}

// Drive the public command, including its stdin and stdout. Never boot a
// second server from the test or assume the launcher's printed hashes are true.
async function playtest(t, { draft, website, env }, exercise) {
  const before = digest(draft);
  const expected = { [midway]: fingerprint(draft, midway), [air]: fingerprint(draft, air) };
  const child = spawn(process.execPath, [cli, draft, website], { env, windowsHide: true });
  const exit = once(child, "close");
  t.signal.addEventListener("abort", () => child.stdin.end(), { once: true });
  let errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const p = { basePath: env.E10_BASE_PATH, home: () => p.origin + p.basePath + "/web/", restart: boot };
  async function boot() {
    const previous = p.origin;
    if (previous) child.stdin.write("restart\n");
    const revisions = {};
    for (;;) {
      const { done, value } = await lines.next();
      assert.ok(!done, "Playtest exited before readiness: " + errors);
      const match = /^(\S+) v\d+ SHA-256 ([0-9a-f]{64}) /.exec(value);
      if (match) revisions[match[1]] = match[2];
      if (!value.startsWith("Play: ")) continue;
      assert.deepEqual(revisions, expected);
      p.origin = new URL(value.slice(6)).origin;
      assert.match(p.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
      assert.equal(value, "Play: " + p.home());
      if (previous) await closed(previous);
      t.diagnostic(value + " " + JSON.stringify(revisions));
      return;
    }
  }
  try {
    await boot();
    await exercise(p);
  } finally {
    // Keep stdin open until the process exits to test quit independently of EOF.
    if (child.stdin.writable) child.stdin.write("quit\n");
    let neededEOF = false;
    const timer = setTimeout(() => {
      neededEOF = true;
      child.stdin.end();
    }, 10000);
    const [code, signal] = await exit;
    clearTimeout(timer);
    assert.ok(!neededEOF, "quit needed EOF to stop the pilot");
    assert.deepEqual([code, signal], [0, null], errors);
    if (p.origin) await closed(p.origin);
    assert.equal(digest(draft), before, "Changed the private draft");
  }
}

module.exports = { cli, midway, air, fixture, digest, fingerprint, playtest };
