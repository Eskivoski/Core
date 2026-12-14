"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { test } = require("node:test");
const { midway, air, digest, fingerprint } = require("./fixtures/e10/session.cjs");

const script = path.resolve(__dirname, "../scripts/prepare-playtest.cjs");
const basePath = "/review/private/playtest";
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const scenarioAsset = (root, id, file) => read(path.join(root, "scenarios", id, file));
const revisedV1 = {
  [midway]: "52e5d6f36aa9ab0804afe853a6f6d95e7bbc47ac1d0cdc3f66459dc23f622234",
  [air]: "a90f5f4d7496c34f15a06b240230a746409f89c0b67e1c97fb211712b96b4638"
};
const base = {
  [midway]: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  [air]: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75"
};

function fixture(t) {
  const source = fs.realpathSync(process.env.LIBRARY_DIR);
  const website = fs.realpathSync(process.env.WEBSITE_DIR);
  const original = [source, website].map(digest);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "e16 private & local "));
  const temp = path.join(root, "pilot temp");
  fs.mkdirSync(temp);
  t.after(() => {
    try {
      assert.deepEqual([source, website].map(digest), original, "Changed an input export");
      assert.deepEqual(fs.readdirSync(temp), [], "Leaked pilot data");
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });
  const env = { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp, E10_BASE_PATH: basePath };
  return { source, website, root, env };
}

function proposal(root, id, schemaVersion, changes) {
  const file = path.join(root, id + " v" + schemaVersion + " proposal.json");
  const data = { schemaVersion, scenarioId: id, baseDefinitionSha256: base[id], ...changes };
  fs.writeFileSync(file, JSON.stringify(data), { flag: "wx" });
  return file;
}

function download({ root }, id) {
  const folder = process.env.E16_E09_DOWNLOADS;
  if (folder) return path.resolve(folder, id + "-duration.json");
  return proposal(root, id, 1, {
    objectives: id === midway ? { fullMinutes: 400, demoMinutes: 300 } : { rounds: 3 }
  });
}

function invoke(args, env, status = 0) {
  const run = spawnSync(process.execPath, [script, ...args], {
    env, encoding: "utf8", windowsHide: true, input: "", timeout: 35000
  });
  assert.ifError(run.error);
  assert.equal(run.status, status, run.stdout + run.stderr);
  if (status) assert.doesNotMatch(run.stdout, /Play: |Prepared private playtest/);
  return run;
}

function checkOutput(source, file, output, id) {
  assert.deepEqual(fs.readdirSync(output).sort(), ["Library", "comparison.json", "preview.html", "receipt.json"]);
  const draft = path.join(output, "Library");
  const receipt = read(path.join(output, "receipt.json"));
  const comparison = read(path.join(output, "comparison.json"));
  const preview = fs.readFileSync(path.join(output, "preview.html"), "utf8");
  const sibling = id === midway ? air : midway;
  const identity = entry => [entry.scenarioId, entry.version, entry.ruleset, entry.rulesVersion, entry.definition];
  assert.deepEqual(receipt.proposal, { schemaVersion: read(file).schemaVersion, sha256: hash(file) });
  assert.equal(receipt.schemaVersion, 1);
  assert.equal(comparison.result, "changed");
  assert.deepEqual(comparison.identityChanges, []);
  assert.ok(comparison.changes.length);
  for (const [phase, library] of [["before", source], ["after", draft]]) {
    const entry = receipt.changed[phase];
    assert.deepEqual(identity(entry), identity(comparison[phase]));
    assert.deepEqual(identity(entry), [id, 1, id === midway ? "aeronaval.midway" : "air.sector", 1,
      { schemaVersion: 1, sha256: fingerprint(library, id) }]);
  }
  assert.notEqual(receipt.changed.before.definition.sha256, receipt.changed.after.definition.sha256);
  assert.equal(receipt.unchanged.scenarioId, sibling);
  assert.equal(receipt.unchanged.definition.sha256, fingerprint(source, sibling));
  assert.equal(receipt.unchanged.definition.sha256, fingerprint(draft, sibling));
  assert.ok(preview.includes("<h1>" + id + "</h1>"));
  assert.ok(preview.includes(receipt.changed.after.definition.sha256));
  for (const name of ["comparison.json", "preview.html"]) {
    assert.equal(receipt.artifacts[name], hash(path.join(output, name)));
  }
  return { draft, receipt };
}

test("E16 prepares both E09 proposals under their original identities without launching Play", t => {
  const inputs = fixture(t);
  for (const id of [midway, air]) {
    const file = download(inputs, id);
    const output = path.join(inputs.root, id + " prepared");
    const result = invoke([inputs.source, file, output], { ...inputs.env, E10_BASE_PATH: "/invalid/../path" });
    assert.match(result.stdout, /Prepared private playtest/);
    assert.doesNotMatch(result.stdout, /Play: /);
    const { receipt } = checkOutput(inputs.source, file, output, id);
    assert.equal(receipt.changed.after.definition.sha256, revisedV1[id]);
    t.diagnostic(id + " " + receipt.changed.after.definition.sha256);
  }
});

test("E16 rejects stale, unsupported and malformed proposals before running a pilot", t => {
  const { root, source, website, env } = fixture(t);
  const output = path.join(root, "failed draft");
  const file = path.join(root, "bad proposal.json");
  const data = { schemaVersion: 1, scenarioId: air, baseDefinitionSha256: base[air], objectives: { rounds: 3 } };
  for (const [bytes, error] of [
    [JSON.stringify({ ...data, baseDefinitionSha256: "0".repeat(64) }), /stale/i],
    [JSON.stringify({ ...data, scenarioId: "t05a-circuit" }), /scenarioId/i],
    [JSON.stringify({ ...data, objectives: { rounds: 4 } }), /change/i],
    ["{", /create-design-copy\.cjs/]
  ]) {
    fs.writeFileSync(file, bytes);
    const run = invoke([source, file, output, "--play", website], env, 1);
    assert.match(run.stderr, error);
    assert.equal(fs.readFileSync(file, "utf8"), bytes);
    assert.ok(!fs.existsSync(output));
  }
});

test("E16 rejects existing and overlapping paths and requires an explicit Website for Play", t => {
  const inputs = fixture(t);
  const { root, source, website, env } = inputs;
  const file = download(inputs, midway);
  const existing = path.join(root, "existing");
  fs.mkdirSync(existing);
  fs.writeFileSync(path.join(existing, "preview.html"), "keep this");
  const output = path.join(root, "pending");
  assert.match(invoke(["--help"], env).stdout, /\[--play WEBSITE_DIR\]/);
  invoke([source, file, output, "--play"], env, 2);
  invoke([source, file, output, "--play=" + website], env, 2);
  assert.match(invoke([source, file, existing], env, 1).stderr, /already exists/i);
  assert.equal(fs.readFileSync(path.join(existing, "preview.html"), "utf8"), "keep this");
  assert.match(invoke([source, file, path.join(source, "nested output")], env, 1).stderr, /non-overlapping/i);
  assert.match(invoke([source, file, path.join(website, "prepared"), "--play", website], env, 1).stderr, /separate/i);
  assert.match(invoke([source, file, output, "--play", existing], env, 1).stderr, /staging script/i);
  assert.ok(!fs.existsSync(output));
});

test("E16 propagates E10 staging failure and keeps the verified preparation", t => {
  const inputs = fixture(t);
  const { root, source, website, env } = inputs;
  const incomplete = path.join(root, "incomplete Website");
  fs.cpSync(path.join(website, "scripts"), path.join(incomplete, "scripts"), { recursive: true });
  const file = download(inputs, air);
  const output = path.join(root, "prepared before failure");
  assert.match(invoke([source, file, output, "--play", incomplete], env, 1).stderr, /index\.html/);
  checkOutput(source, file, output, air);
});

async function closed(url) {
  await assert.rejects(fetch(url, { signal: AbortSignal.timeout(5000) }), error => error.cause?.code === "ECONNREFUSED");
}

test("E16 runs E10 in the foreground, keeps reports private and preserves the verified copy on quit",
  { timeout: 60000 }, async t => {
    const inputs = fixture(t);
    const { root, source, website, env } = inputs;
    const file = download(inputs, air);
    const output = path.join(root, "prepared for Play");
    const child = spawn(process.execPath, [script, source, file, output, "--play", website], { env, windowsHide: true });
    child.stdin.on("error", () => {});
    t.signal.addEventListener("abort", () => child.stdin.end(), { once: true });
    const exit = once(child, "close");
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
    let errors = "";
    child.stderr.on("data", data => { errors += data; });

    async function boot() {
      const definitions = {};
      for (;;) {
        const { done, value } = await lines.next();
        assert.ok(!done, "Play exited before readiness: " + errors);
        const match = /^(\S+) v1 SHA-256 ([0-9a-f]{64}) /.exec(value);
        if (match) definitions[match[1]] = match[2];
        if (!value.startsWith("Play: ")) continue;
        const url = value.slice(6);
        const page = new URL(url);
        assert.equal(page.protocol, "http:");
        assert.equal(page.hostname, "127.0.0.1");
        assert.ok(page.port);
        assert.equal(page.pathname, basePath + "/web/");
        const { receipt } = checkOutput(source, file, output, air);
        assert.deepEqual(definitions, {
          [air]: receipt.changed.after.definition.sha256, [midway]: receipt.unchanged.definition.sha256
        });
        t.diagnostic(value + " " + JSON.stringify(definitions));
        return url;
      }
    }

    let url;
    let prepared;
    try {
      url = await boot();
      prepared = digest(output);
      assert.equal((await fetch(url, { signal: AbortSignal.timeout(5000) })).status, 200);
      for (const name of ["comparison.json", "preview.html", "receipt.json", "Library/scenarios/midway-1942/scenario.json"]) {
        assert.equal((await fetch(url + name, { signal: AbortSignal.timeout(5000) })).status, 404);
      }
      child.stdin.write("restart\n");
      const previous = url;
      url = await boot();
      assert.notEqual(url, previous);
      await closed(previous);
    } finally {
      // Keep stdin open so success proves quit works independently of EOF.
      child.stdin.write("quit\n");
      let neededEOF = false;
      const timer = setTimeout(() => {
        neededEOF = true;
        child.stdin.end();
      }, 10000);
      const status = await exit.finally(() => clearTimeout(timer));
      assert.ok(!neededEOF, "quit needed EOF");
      assert.deepEqual(status, [0, null], errors);
      if (url) await closed(url);
      if (prepared) assert.equal(digest(output), prepared);
    }
  });

test("E16 prepares the combined v2 proposals in either order", { skip: process.env.E16_V2 !== "1" }, t => {
  const { root, source, website, env } = fixture(t);
  const files = {
    [midway]: proposal(root, midway, 2, {
      objectives: { fullMinutes: 3, demoMinutes: 1 },
      groups: [{ id: "yorktown-wildcat-1", count: 12, demoCount: 12 }]
    }),
    [air]: proposal(root, air, 2, {
      objectives: { rounds: 3 }, balance: { pointsPerRound: 2 },
      aircraft: [{ id: "raf-504", base: "hendon" }, { id: "lw-kg76", base: "calais" },
        { id: "raf-trial", from: "raf-504", base: "hendon", designation: "Trial B" }]
    })
  };
  const definitions = [];
  for (const order of [[midway, air], [air, midway]]) {
    let library = source;
    for (const [step, id] of order.entries()) {
      const output = path.join(root, order[0] + " then " + id);
      const options = step === 1 ? ["--play", website] : [];
      const { stdout } = invoke([library, files[id], output, ...options], env);
      const { draft, receipt } = checkOutput(library, files[id], output, id);
      if (step === 1) {
        assert.match(stdout, /Play: http:\/\/127\.0\.0\.1:\d+\/review\/private\/playtest\/web\//);
        for (const entry of [receipt.changed.after, receipt.unchanged]) {
          assert.ok(stdout.includes(entry.scenarioId + " v1 SHA-256 " + entry.definition.sha256));
        }
      }
      library = draft;
    }
    const { fullMinutes, demoMinutes } = scenarioAsset(library, midway, "objectives.json");
    assert.deepEqual([fullMinutes, demoMinutes], [3, 1]);
    const { groups } = scenarioAsset(library, midway, "deployment/units.json");
    const { count, demoCount } = groups.find(group => group.id === "yorktown-wildcat-1");
    assert.deepEqual([count, demoCount], [12, 12]);
    const { aircraft } = scenarioAsset(library, air, "deployment/units.json");
    assert.deepEqual(aircraft.map(group => group.id), ["raf-504", "lw-kg76", "raf-trial"]);
    assert.equal(aircraft[2].base, "hendon");
    assert.equal(aircraft[2].historical.designation, "Trial B");
    assert.equal(scenarioAsset(library, air, "objectives.json").rounds, 3);
    assert.equal(scenarioAsset(library, air, "deployment/balance.json").pointsPerRound, 2);
    definitions.push([midway, air].map(id => fingerprint(library, id)));
  }
  assert.deepEqual(definitions[0], definitions[1]);
  t.diagnostic(JSON.stringify(definitions[0]));
});
