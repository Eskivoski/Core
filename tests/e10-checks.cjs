"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { cli, midway, air, fixture, digest, fingerprint, playtest } = require("./fixtures/e10/session.cjs");

function run({ draft, website, temp, env }, error, args = [draft, website]) {
  const before = digest(draft);
  const result = spawnSync(process.execPath, [cli, ...args], {
    env, input: "", timeout: 45000, windowsHide: true, encoding: "utf8"
  });
  assert.ifError(result.error);
  assert.equal(result.status, error ? 1 : 0, result.stderr);
  assert.equal(digest(draft), before);
  assert.deepEqual(fs.readdirSync(temp), []);
  if (error) {
    assert.match(result.stderr, error);
    assert.doesNotMatch(result.stdout, /Play: /);
  }
  return result.stdout;
}

test("E10 requires two explicit roots and a local prefix", t => {
  const inputs = fixture(t);
  run(inputs, /Usage:/, []);
  run(inputs, /Usage:/, [inputs.draft, inputs.website, "--historical-pilot"]);
  inputs.env.E10_BASE_PATH = "/review/../public";
  run(inputs, /Expected a path/);
});

test("E10 rejects invalid minutes, rounds, scoring and crossed identities before staging", t => {
  const inputs = fixture(t);
  // No staging script here. Both definitions must be checked first.
  inputs.website = inputs.draft;
  const { edit } = inputs;
  edit(midway, { fullMinutes: 10, demoMinutes: 11 });
  run(inputs, /midway-1942 validation failed: Invalid scenario time limits/);
  edit(midway, { fullMinutes: Number.MAX_SAFE_INTEGER + 1 });
  run(inputs, /midway-1942 validation failed: Expected safe integer minutes/);
  edit(midway, { fullMinutes: 400, demoMinutes: 300 });
  edit(air, { rounds: 101 });
  run(inputs, /battle-of-britain-1940 validation failed: Invalid round count/);
  edit(air, { rounds: 3 });
  edit(air, { pointsPerRound: Number.MAX_SAFE_INTEGER }, "deployment/balance.json");
  run(inputs, /battle-of-britain-1940 validation failed: Invalid scoring/);
  edit(air, { ruleset: "aeronaval.midway" }, "scenario.json");
  run(inputs, /battle-of-britain-1940 validation failed: Unsupported ruleset/);
  edit(midway, { id: "t05a-circuit" }, "scenario.json");
  run(inputs, /midway-1942 validation failed/);
});

test("E10 fails closed on incomplete content and removes partial staging", t => {
  const inputs = fixture(t);
  const incomplete = path.join(path.dirname(inputs.temp), "incomplete");
  fs.cpSync(path.join(inputs.website, "scripts"), path.join(incomplete, "scripts"), { recursive: true });
  run({ ...inputs, website: incomplete }, /index\.html/);
  fs.unlinkSync(path.join(inputs.draft, "scenarios", air, "map.json"));
  run(inputs, /battle-of-britain-1940 validation failed: .*map\.json/);
});

test("E10 shows one changed air revision, keeps Midway and closes on EOF", t => {
  const inputs = fixture(t);
  inputs.edit(air, { rounds: 3 });
  const output = run(inputs);
  assert.ok(output.includes(fingerprint(inputs.source, midway)));
  assert.ok(output.includes(fingerprint(inputs.draft, air) + " (3 rounds)"));
  assert.ok(!output.includes(fingerprint(inputs.source, air)));
  assert.match(output, /restart.*quit/);
  assert.match(output, /Play: http:\/\/127\.0\.0\.1:\d+\/review\/private\/pilot\/web\//);
});

test("E10 pins a changed Midway revision across restart even if the draft changes", { timeout: 60000 }, async t => {
  const inputs = fixture(t);
  inputs.edit(midway, { fullMinutes: 400, demoMinutes: 300 });
  assert.notEqual(fingerprint(inputs.source, midway), fingerprint(inputs.draft, midway));
  assert.equal(fingerprint(inputs.source, air), fingerprint(inputs.draft, air));
  await playtest(t, inputs, async p => {
    for (const relative of ["players.json", "catalog.json", "access.json", "scenarios/" + midway + "/objectives.json"]) {
      assert.equal((await fetch(p.home() + relative)).status, 404);
    }
    const file = path.join(inputs.draft, "scenarios", midway, "objectives.json");
    const original = fs.readFileSync(file);
    try {
      inputs.edit(midway, { fullMinutes: 401 });
      await p.restart();
      const response = await fetch(p.origin + p.basePath + "/midway-configuration.js");
      assert.equal(response.status, 200);
      assert.match(await response.text(), /"objectives":\{"fullMinutes":400,"demoMinutes":300\}/);
      assert.equal(JSON.parse(fs.readFileSync(file)).fullMinutes, 401);
    } finally {
      fs.writeFileSync(file, original);
    }
  });
});
