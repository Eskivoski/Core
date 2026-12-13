"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { verifiedExport } = require("./v06-copies.cjs");
const { air } = require("./v06-pilot.cjs");

// Exercise the actual commands with isolated inputs. The first rehearsal
// diagnostic precedes both Website scripts and all server processes.
function reject(env, reason, runner = "./v12-rollback.cjs") {
  const result = spawnSync(process.execPath, ["--test", "--test-reporter=spec", require.resolve(runner)],
    { encoding: "utf8", env, timeout: 30000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  const output = result.stdout + result.stderr;
  assert.match(output, reason);
  assert.doesNotMatch(output, /Source manifests/);
}

test("V12 blocks invalid releases before staging either pilot", async t => {
  const previous = verifiedExport("V12_PREVIOUS");
  const candidate = verifiedExport("V12_CANDIDATE");
  assert.ok(!Object.hasOwn(previous.scenarios, air) && Object.hasOwn(candidate.scenarios, air),
    "Expected the family pilot followed by the historical pilot before swapping inputs");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v12-inputs-"));
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));
  const env = {
    TEMP: scratch, TMP: scratch, TMPDIR: scratch,
    V12_PREVIOUS: previous.root, V12_PREVIOUS_SHA256: previous.manifest,
    V12_CANDIDATE: candidate.root, V12_CANDIDATE_SHA256: candidate.manifest
  };

  await t.test("no fallback for a missing or incorrect trusted digest", () => {
    reject({ ...env, V12_PREVIOUS_SHA256: "" }, /Set V12_PREVIOUS_SHA256/);
    reject({ ...env, V12_CANDIDATE_SHA256: "0".repeat(64) }, /V12_CANDIDATE failed V05 verification: Manifest checksum/);
  });
  await t.test("swapped directories fail even if their digests travel with them", () => {
    const swapped = { ...env, V12_PREVIOUS: candidate.root, V12_CANDIDATE: previous.root };
    reject(swapped, /V12_PREVIOUS failed V05 verification: Manifest checksum/);
    reject({ ...swapped, V12_PREVIOUS_SHA256: candidate.manifest, V12_CANDIDATE_SHA256: previous.manifest },
      /V12_PREVIOUS has the wrong pilot role/);
    reject({ ...env, V12_CANDIDATE: previous.root, V12_CANDIDATE_SHA256: previous.manifest },
      /V12_CANDIDATE has the wrong pilot role/);
  });
  await t.test("an intact manifest cannot authorize missing or changed files", () => {
    const copy = path.join(scratch, "candidate");
    fs.cpSync(candidate.root, copy, { recursive: true });
    const inputs = { ...env, V12_CANDIDATE: copy };
    const script = path.join(copy, "Website/scripts/stage-historical-pilot.cjs");
    fs.unlinkSync(script);
    reject(inputs, /Missing file: Website\/scripts\/stage-historical-pilot.cjs/);
    const marker = path.join(scratch, "executed");
    fs.writeFileSync(script, 'require("node:fs").writeFileSync(' + JSON.stringify(marker) + ', "unexpected")');
    reject(inputs, /Content changed: Website\/scripts\/stage-historical-pilot.cjs/);
    assert.ok(!fs.existsSync(marker));
    reject({ ...inputs, TEMP: copy, TMP: copy, TMPDIR: copy }, /Keep temporary data outside both exports/);
  });
  await t.test("V06 still requires its original commits and source bytes", () => {
    const runner = "./v06-rollback.cjs";
    reject({ ...env, V06_PREVIOUS: candidate.root }, /V06_PREVIOUS Core commit/, runner);
    reject({ ...env, V06_PREVIOUS: previous.root, V06_CANDIDATE: previous.root }, /V06_CANDIDATE Core commit/, runner);
    const copy = path.join(scratch, "previous");
    fs.cpSync(previous.root, copy, { recursive: true });
    fs.appendFileSync(path.join(copy, "Core/README.md"), "changed");
    reject({ ...env, V06_PREVIOUS: copy }, /V06_PREVIOUS Core content/, runner);
  });
  assert.deepEqual(verifiedExport("V12_PREVIOUS"), previous);
  assert.deepEqual(verifiedExport("V12_CANDIDATE"), candidate);
});
