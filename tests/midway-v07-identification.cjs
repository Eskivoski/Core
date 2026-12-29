"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const { library, temporary } = require("./scenario-fixture.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const adapter = "server/adapters/midway-1942/simulation.cjs";
const preview = dir => require(path.join(dir, adapter)).createMapPreview(library).engine;

// Each row pins the original first draw, the remaining first difference
// (if any), then JP/US scores for #203, current 6/5 and the standalone.
const controls = {
  jp: [
    [1642, 57.25, undefined, [0,45], [0,51], [0,51]],
    [7, 57.25, undefined, [0,70], [0,70], [0,70]],
    [28, 57.25, undefined, [0,45], [0,62], [0,62]],
    [13, 57.25, undefined, [0,48], [0,48], [0,48]],
    [42, 57.25, undefined, [0,35], [0,42], [0,42]],
    [371, 57.25, undefined, [0,48], [0,48], [0,48]],
    [1942, 57.25, undefined, [0,48], [0,48], [0,48]]
  ],
  us: [
    [1642, 54.25, undefined, [33,20], [33,20], [33,20]],
    [7, 54.25, undefined, [20,0], [0,20], [0,20]],
    [28, 56, undefined, [22,0], [0,20], [0,20]],
    [13, 54.25, undefined, [57,0], [57,0], [57,0]],
    [42, 54.25, undefined, [24,0], [0,20], [0,20]],
    [371, 54.5, undefined, [16,4], [21,0], [21,0]],
    [1942, 54.25, undefined, [21,0], [21,0], [21,0]]
  ]
};

test("fourteen passive games compare #203, identification and the pinned HTML every quarter minute", t => {
  const root = path.resolve(__dirname, "..");
  const dir = temporary(t);
  const tar = path.join(dir, "control.tar");
  execFileSync("git", ["-c", "core.autocrlf=false", "archive", "--format=tar", "--output=" + tar,
    "10c0b1254bb325570b54e211b6d51a6a5b0cd637", "server", "engine", "scripts"], { cwd: root });
  execFileSync("tar", ["-xf", tar, "-C", dir]);
  const engines = [preview(dir), preview(root), reference];
  for (const human of ["jp", "us"]) for (const [seed, before, after, ...expected] of controls[human]) {
    const states = engines.map(M => {
      const s = M.create({ human, computerSide: human === "jp" ? "us" : "jp" });
      s.randomState = seed;
      M.start(s);
      return s;
    });
    let old, current, fix, firstOrder;
    for (let step = 1; step <= 1680; step++) {
      engines.forEach((M, i) => { if (states[i].phase === "play") M.tick(states[i]); });
      const [a, b, html] = states;
      assert.equal(b.time, step / 4);
      if (b.time === before) {
        assert.equal(b.randomState, (a.randomState + 0x6d2b79f5) >>> 0);
        assert.equal(b.randomState, html.randomState);
      }
      if (a.randomState !== html.randomState) old ??= b.time;
      if (b.randomState !== html.randomState) current ??= b.time;
      if (!firstOrder) {
        const id = Object.keys(b.flights).find(id => b.flights[id].order?.target !== html.flights[id]?.order?.target);
        if (id) firstOrder = [b.time, id, b.flights[id].order?.target, html.flights[id]?.order?.target];
      }
      if (human === "jp" && seed === 1642 && b.time === 248.25) {
        fix = states.map(s => [s.flights["midway-vindicator-1"].count, s.intel.us.chikuma.live]);
        assert.deepEqual(fix, [[10, true], [6, false], [6, false]]);
      }
    }
    const scores = states.map(s => [s.results.jp, s.results.us]);
    t.diagnostic(JSON.stringify({ human, seed, old, current, firstOrder, fix, scores }));
    assert.deepEqual([old, current, ...scores], [before, after, ...expected]);
    if (human === "jp" && seed === 1642) assert.equal(firstOrder, undefined);
  }
});
