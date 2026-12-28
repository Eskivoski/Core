"use strict";

// Explicit comparison run. Requires the pinned Core history and the Coordination blob.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const path = require("node:path");
const { test } = require("node:test");
const { library, temporary } = require("./scenario-fixture.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const adapter = "server/adapters/midway-1942/simulation.cjs";
const preview = dir => require(path.join(dir, adapter)).createMapPreview(library).engine;
const root = path.resolve(__dirname, "..");
const M = preview(root);

function historical(t, sha) {
  const dir = temporary(t);
  const tar = path.join(dir, "control.tar");
  const options = { cwd: root, windowsHide: true };
  execFileSync("git", ["-c", "core.autocrlf=false", "archive", "--format=tar", "--output=" + tar,
    sha, "server", "engine", "scripts"], options);
  execFileSync("tar", ["-xf", tar, "-C", dir], options);
  return preview(dir);
}

function start(engine, human, seed) {
  const state = engine.create({ human, computerSide: M.other(human) });
  state.randomState = seed;
  engine.start(state);
  return state;
}

// Sample actual transitions, including deck delays. Do not infer departure from the order.
function trace(engine, human, seed, end) {
  const s = start(engine, human, seed);
  const log = [], previous = new Map();
  while (s.time < end && s.phase === "play") {
    engine.tick(s);
    for (const g of Object.values(s.flights)) {
      if (g.side === human) continue;
      const o = g.order;
      const key = [g.state, o?.kind, o?.target ?? o?.escortPackage].join("/");
      if (previous.get(g.id) !== key && o && ["attack", "escort", "search", "follow", "intercept"].includes(o.kind)) {
        log.push([s.time, g.id, key]);
      }
      previous.set(g.id, key);
    }
  }
  return { s, log };
}

test("all seven plans match the pinned HTML through opening orders and takeoff", t => {
  const plans = new Set();
  for (const human of ["us", "jp"]) {
    for (const seed of human === "us" ? [1642, 7, 28, 371] : [1642, 7, 28, 42]) {
      const end = human === "us" ? 30 : 66.25;
      const a = trace(M, human, seed, end);
      const b = trace(reference, human, seed, end);
      assert.equal(a.s.aiFormation, b.s.aiOpeningPlan.id);
      plans.add(a.s.aiFormation);
      assert.deepEqual(a.log, b.log);
      t.diagnostic(JSON.stringify({ seed, plan: a.s.aiFormation, transitions: a.log }));
    }
  }
  assert.equal(plans.size, 7);
});

test("seed 1642 sends the prepared Kate on the last report and the other reserves on reacquisition", t => {
  const sorties = log => log.filter(([time, , key]) => time >= 172 && time <= 287 &&
    (key.endsWith("attack/enterprise") || key.endsWith("escort/akagi-kate-1")));
  const core = trace(M, "us", 1642, 420), html = trace(reference, "us", 1642, 420);
  const actual = sorties(core.log);
  assert.deepEqual(actual, sorties(html.log));
  assert.ok(actual.some(([time, id, key]) => time === 173.25 && id === "akagi-kate-1" && key === "air/attack/enterprise"));
  assert.equal(actual.filter(([time, , key]) => time === 286.25 && key === "air/attack/enterprise").length, 6);
  const strike = core.s.audit.find(e => e.kind === "strike" && e.unit === "akagi-kate-1");
  assert.deepEqual([strike.time, strike.target, strike.level, strike.payload], [281.25, "enterprise", 0, "torpedo"]);
  t.diagnostic(JSON.stringify({ actual, core: core.s.results, html: html.s.results }));
});

function margin(engine, s) {
  // Undo the assignment only in a detached forecast at the same clock reading.
  const { rng, ...fields } = s;
  const copy = structuredClone(fields);
  const g = copy.flights["yorktown-sbd-1"];
  Object.assign(g, { state: "ready", order: null, package: null });
  const forecast = () => engine.flightEstimate(copy, g, { kind: "attack", target: "tone" });
  const full = forecast();
  copy.bases.midway.hp = 0;
  return { full, withoutMidway: forecast() };
}

test("historical deck, target fire and #203 have distinct first differences with Japan passive", t => {
  const flight = historical(t, "713de0f88ecb4d62453a30ad956ed1eff14d8e87");
  const decks = historical(t, "52e08f44fcaba71b6f70aa9b1ac88474f0159940");
  const beforeAA = historical(t, "04c3ab490277c0a0deb52b7248f0d17f62069768");
  const afterAA = historical(t, "67e73e2ff59045acdcdcbb50d4ab652b098c81ee");
  // Preserve the complete pre-identification audit and RNG control. The live
  // comparison in midway-v07-identification.cjs starts at this exact revision.
  const raids = historical(t, "10c0b1254bb325570b54e211b6d51a6a5b0cd637");
  for (const [seed, minute, target, losses, us] of [[1642, 123, "akagi", 3, 45], [42, 133, "tone", 5, 35]]) {
    const engines = seed === 1642 ? [flight, decks, beforeAA, afterAA, raids] : [beforeAA, afterAA, raids];
    const states = engines.map(engine => start(engine, "jp", seed));
    const [old, aa, candidate] = states.slice(-3);
    let first;
    for (let step = 1; step <= 1680; step++) {
      engines.forEach((engine, i) => engine.tick(states[i]));
      assert.equal(candidate.time, step / 4);
      assert.equal(candidate.randomState, aa.randomState);
      if (seed === 1642 && candidate.time === 56.25) {
        const original = margin(flight, states[0]).full;
        assert.equal(original.returnMargin.toFixed(3), "-71.766");
        const targets = s => [1, 2].map(n => s.flights["yorktown-sbd-" + n].order?.target);
        assert.deepEqual(targets(states[0]), [undefined, undefined]);
        for (const [i, engine] of engines.entries()) {
          if (!i) continue;
          assert.deepEqual(targets(states[i]), ["tone", "tone"]);
          const { full, withoutMidway } = margin(engine, states[i]);
          assert.equal(full.returnMargin.toFixed(3), "17.636");
          assert.deepEqual(withoutMidway, original);
          assert.equal(full.eta, original.eta);
          assert.equal(full.fuelCost, original.fuelCost);
          if (engine === raids) t.diagnostic(JSON.stringify({ full, withoutMidway }));
        }
      }
      if (!first && old.randomState !== aa.randomState) {
        const roll = aa.audit.find(e => e.time === aa.time && e.waveAA);
        const units = old.audit.filter(e => e.time === aa.time && e.kind === "strike" && e.target === target).map(e => e.unit);
        first = { minute: aa.time, target: roll.waveAA.target, losses: roll.result, units };
        assert.deepEqual(roll.waveAA.members.map(m => m.unit), units);
      }
    }
    assert.deepEqual([first.minute, first.target, first.losses], [minute, target, losses]);
    // At 312.25 a remembered Soryu report changes one US order for seed 1642.
    // Compare the entire audit with just this known substitution.
    const expected = structuredClone(aa.audit);
    if (seed === 1642) {
      const event = expected.find(e => e.time === 312.25 && e.kind === "order" && e.units[0].id === "enterprise-sbd-1");
      assert.deepEqual(event.units.map(u => [u.id, u.order.target]),
        [["enterprise-sbd-1", "chikuma"], ["enterprise-sbd-2", "chikuma"]]);
      for (const unit of event.units) unit.order.target = "soryu";
    }
    assert.deepEqual(candidate.audit, expected);
    assert.deepEqual(candidate.results, aa.results);
    const scores = states.map(s => s.results.us);
    assert.deepEqual(scores, seed === 1642 ? [35, 48, 48, us, us] : [48, us, us]);
    t.diagnostic(JSON.stringify({ seed, first, scores }));
  }
});

test("the US computer can also launch from recent reports, including the late seed 7 score change", t => {
  const afterAA = historical(t, "67e73e2ff59045acdcdcbb50d4ab652b098c81ee");
  for (const [seed, time, target, age] of [[1642, 312.25, "soryu", 3.25], [7, 300.25, "akagi", 5.5]]) {
    const runs = [afterAA, M, reference].map(engine => {
      const { s } = trace(engine, "jp", seed, time);
      const c = s.intel.us[target];
      const targets = [1, 2].map(n => s.flights["enterprise-sbd-" + n].order?.target);
      if (engine === M) {
        assert.equal(c.live, false);
        assert.equal(time - c.seen, age);
      }
      while (s.phase === "play" && s.time < 420) engine.tick(s);
      return { targets, us: s.results.us };
    });
    assert.deepEqual(runs[0].targets, ["chikuma", "chikuma"]);
    for (const run of runs.slice(1)) assert.deepEqual(run.targets, [target, target]);
    if (seed === 7) assert.deepEqual(runs.map(r => r.us), [48, 70, 70]);
    t.diagnostic(JSON.stringify({ seed, time, age, runs }));
  }
});
