"use strict";

// Explicit historical run. Requires the listed Core and Library Git objects.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { library, temporary } = require("./scenario-fixture.cjs");
const { seeds } = require("../scripts/midway-edition-sample.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const root = path.resolve(__dirname, "..");

function archive(t, cwd, revision) {
  const dir = temporary(t);
  const tar = path.join(dir, "snapshot.tar");
  const files = cwd === root ? ["server", "engine", "scripts"] : ["units", "scenarios/midway-1942"];
  execFileSync("git", ["-c", "core.autocrlf=false", "archive", "--format=tar", "--output=" + tar,
    revision, ...files], { cwd, windowsHide: true });
  execFileSync("tar", ["-xf", tar, "-C", dir], { windowsHide: true });
  return dir;
}

function paired(engines, human, seed) {
  const games = engines.map(M => {
    const s = M.create({ human, computerSide: human === "jp" ? "us" : "jp" });
    s.randomState = seed;
    assert.ok(M.start(s));
    return s;
  });
  const first = engines.slice(1).map(() => null);
  for (let step = 1; step <= 1680; step++) {
    engines.forEach((M, i) => {
      const s = games[i];
      M.tick(s);
      assert.equal(s.time, step / 4);
      if (i && games[i - 1].randomState !== s.randomState && !first[i - 1]) {
        const wave = s.audit.find(a => a.time === s.time && a.waveAA);
        first[i - 1] = { time: s.time, target: wave?.waveAA.target };
      }
    });
  }
  assert.ok(games.every(s => s.phase === "end"));
  return { human, seed, first, scores: games.map(s => [s.results.jp, s.results.us]) };
}

test("seven paired deck and target fire controls keep separate first random differences", t => {
  const engines = ["713de0f88ecb4d62453a30ad956ed1eff14d8e87", "52e08f44fcaba71b6f70aa9b1ac88474f0159940",
    "04c3ab490277c0a0deb52b7248f0d17f62069768", "67e73e2ff59045acdcdcbb50d4ab652b098c81ee"]
    .map(sha => require(path.join(archive(t, root, sha), "server/adapters/midway-1942/simulation.cjs")).createMapPreview(library).engine);
  for (const [i, seed] of seeds.slice(0, 7).entries()) {
    const decks = paired(engines.slice(0, 2), "jp", seed);
    const fire = paired(engines.slice(2), "jp", seed);
    t.diagnostic(JSON.stringify({ decks, fire }));
    assert.deepEqual(decks.scores, [[0, [35, 37, 29, 29, 32, 33, 34][i]], [0, [48, 45, 48, 48, 48, 45, 45][i]]]);
    assert.equal(decks.first[0].time, [176.75, 204.75, 197.25, 174.25, 176, 177.75, 197.25][i]);
    assert.deepEqual(fire.first, [i < 3 ? { time: 123, target: "akagi" } : { time: 133, target: "tone" }]);
    assert.deepEqual(fire.scores, [[0, [48, 45, 48, 48, 48, 45, 45][i]], [0, [45, 48, 45, 48, 35, 48, 48][i]]]);
  }
});

test("repeat the 42 opening runs independently of the later identification control", t => {
  const engines = ["268cfbea5766e5cb7b3231e98cd65fe2439e0315", "10c0b1254bb325570b54e211b6d51a6a5b0cd637"]
    .map(sha => require(path.join(archive(t, root, sha), "server/adapters/midway-1942/simulation.cjs")).createMapPreview(library).engine);
  for (const human of ["us", "jp"]) for (const [i, seed] of seeds.slice(0, 7).entries()) {
    const run = paired([...engines, reference], human, seed);
    t.diagnostic(JSON.stringify(run));
    assert.deepEqual(run.scores[0], human === "us" ? [28, 0] : [0, [45, 48, 45, 48, 35, 48, 48][i]]);
    assert.deepEqual(run.scores[1], human === "us" ?
      [[33, 20], [20, 0], [22, 0], [57, 0], [24, 0], [16, 4], [21, 0]][i] :
      [0, [45, 70, 45, 48, 35, 48, 48][i]]);
    assert.deepEqual(run.scores[2], human === "us" ?
      [[33, 20], [0, 20], [0, 20], [57, 0], [0, 20], [21, 0], [21, 0]][i] :
      [0, [51, 70, 62, 48, 42, 48, 48][i]]);
  }
});

test("rerun the E02 draft sampler and explain US diversion reports in a disposable copy", t => {
  const core = archive(t, root, "9d659ab6430a77f5a438f47d6ff44ca116cfdf82");
  const e01 = archive(t, library, "c0cb026538b1a98df7b2f97f14c5c42c451cce0c");
  const e02 = archive(t, library, "393ac5e0ca77b9864486864ec19d758df4e6fe5a");
  const script = path.join(core, "scripts/midway-edition-sample.cjs");
  const run = () => execFileSync(process.execPath, [script, e01, e02],
    { cwd: core, windowsHide: true, encoding: "utf8" }).trim().split(/\r?\n/).map(line => JSON.parse(line));
  const records = run();
  assert.equal(records.length, 24);
  const old = records.filter((r, i) => i % 2 === 0);
  const draft = records.filter((r, i) => i % 2);
  const full = rows => rows.filter(r => !r.demo && r.ai === "jp");
  assert.ok(old.every(r => r.definition === "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279"));
  assert.ok(draft.every(r => r.definition === "05b47d1c5059c42a3fa93cc8c4bf6150ed12390839a848dab39a89937f9d6dbd"));
  for (const row of records) t.diagnostic(JSON.stringify(row));
  assert.deepEqual(full(old).map(r => r.closed), [299.5, 80.25, 80.25]);
  assert.deepEqual(full(draft).map(r => r.closed), [null, 416, 416]);
  assert.deepEqual(full(draft).map(r => [r.seed, r.results.jp, r.results.us, r.results.winner]),
    [[1642, 0, 20, "us"], [1942, 1, 19, "us"], [2026, 1, 19, "us"]]);
  assert.ok(records.every(r => !r.fuelLoss));
  assert.equal(draft.filter(r => r.ai === "us").reduce((n, r) => n + r.diversions, 0), 36);

  // Observe the actual choice, before the element changes destination.
  // Never write to the checkout or change the old catalog on disk.
  const file = path.join(core, "engine/modules/aeronaval/midway-engine.js");
  const source = fs.readFileSync(file, "utf8");
  const marker = 'log(s, g.side, "evDivert", g.name, leg.b.name);';
  assert.equal(source.split(marker).length, 2);
  fs.writeFileSync(file, source.replace(marker, marker + `
      if (g.side === "us" && s.computerSide === "us") {
        const { origin } = landingOptions(s, g, e);
        const reason = !facility(s, home) ? "closed" : !hasLandingSpace(s, home, e) ? "space" :
          !origin ? "no leg" : legFuel(origin) > e.fuel + .03 ? "range" : "home";
        require("node:fs").appendFileSync("choices.jsonl", JSON.stringify({
          time: s.time, unit: g.id, from: home.id, to: leg.b.id, reason
        }) + "\\n");
      }`));
  assert.deepEqual(run(), records);
  const choices = fs.readFileSync(path.join(core, "choices.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line));
  t.diagnostic(JSON.stringify({ choices }));
  assert.equal(choices.length, 36);
  assert.ok(choices.every(c => c.reason === "range" && c.to === "midway"));
});
