"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { fixtures, sample } = require("../scripts/midway-edition-sample.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const build = fixtures();
const M = build("candidate");

function start(engine, seed, demo = false) {
  const s = engine.create({ human: "us", computerSide: "jp", demo });
  s.randomState = seed;
  assert.ok(engine.start(s));
  return s;
}

function finish(engine, s) {
  for (let step = s.time * 4; step < 1680; step++) engine.tick(s);
  assert.equal(s.phase, "end");
  return [s.time, s.results.jp, s.results.us, s.results.winner];
}

test("single-factor fixtures leave the candidate intact and demo forces unchanged", () => {
  const total = (engine, demo) => Object.values(engine.create({ demo }).flights).reduce((n, g) => n + g.count, 0);
  const small = build("size"), forces = build("forces"), range = build("range");
  assert.deepEqual(small.MAP, { width: 275, height: 200 });
  assert.equal(small.PATROL_RADIUS, 17.5);
  assert.deepEqual([total(forces, false), total(M, false), total(forces, true), total(M, true)], [558, 566, 210, 210]);
  assert.deepEqual([range.TYPES.sbd.cruise, range.TYPES.sbd.fuel], [113, 270]);
  assert.deepEqual([M.MAP.width, M.MAP.height, M.PATROL_RADIUS, M.TYPES.sbd.fuel], [385, 280, 24.5, 400]);
  const input = { human: "us", demo: true, active: true, seed: 1642 };
  assert.deepEqual(sample(forces, input), sample(M, input));
  const passive = { ...input, demo: false, active: false, seed: 627 };
  const game = sample(M, passive);
  const expected = finish(reference, start(reference, passive.seed));
  assert.deepEqual(expected, [420, 21, 0, "jp"]);
  assert.deepEqual([game.minutes, game.jp, game.us, game.winner], expected);
  assert.ok(game.waves.some(w => w.members.length > 1));
  assert.ok(sample(build("individual"), { ...passive, factor: "individual" }).waves.every(w => w.members.length === 1));
  const commitments = engine => {
    const s = start(engine, 7);
    engine.tick(s);
    return Object.values(s.flights).filter(g => g.order?.target === "midway").length;
  };
  assert.deepEqual([commitments(build("policy")), commitments(M)], [13, 6]);
});

test("objectives override points, with the island required for Japan and a draw for mutual loss", () => {
  for (const demo of [true, false]) {
    const limit = demo ? 360 : 420;
    for (const [lost, island, expected] of [["jp", false, "us"], ["us", false, null],
      ["us", true, "jp"], ["both", true, "draw"]]) {
      const s = start(M, 42, demo);
      for (const b of Object.values(s.bases)) {
        if (b.kind === "carrier" && (lost === "both" || b.side === lost)) b.hp = 0;
      }
      if (island) Object.assign(s.bases.midway, { hp: 0, installations: 0, runways: [0, 0, 0] });
      M.tick(s);
      if (!expected) {
        assert.equal(s.phase, "play");
        continue;
      }
      assert.equal(s.time, .25);
      assert.equal(s.phase, "end");
      assert.equal(s.results.decidedByObjectives, true);
      assert.equal(s.results.winner, expected);
      if (lost === "both") assert.equal(M.score(s).winner, "us");
    }
    // A detached clock boundary, with no combat or pending plan.
    for (const [closedTime, margin, winner] of [[22, 4, "draw"], [35, 6, "jp"], [0, 20, "us"]]) {
      const s = M.create({ demo });
      s.randomState = 7;
      M.start(s);
      s.time = limit - .5;
      s.bases.midway.closedTime = closedTime;
      M.tick(s);
      assert.equal(s.phase, "play");
      M.tick(s);
      assert.equal(s.time, limit);
      assert.equal(s.phase, "end");
      assert.equal(s.results.winner, winner);
      assert.equal(Math.abs(s.results.jp - s.results.us), margin);
      assert.ok(!s.results.decidedByObjectives);
    }
  }
});

const attacks = s => s.audit.filter(a => a.time === s.time && a.kind === "strike").map(a => a.unit);
const rolls = s => Array.from(s.audit.filter(a => a.time === s.time && a.kind === "roll"), a => a.result);
const combat = s => Array.from(s.audit.filter(a => a.kind === "airCombat"), a => [a.time, a.attacker, a.defender, a.escort]);
const hits = s => Array.from(s.reports.filter(r => r.time === s.time && r.key === "evStrike"), r => r.args.slice(-2).join("/"));

function checkReleases(core, html, units, results, remaining) {
  const at = s => s.audit.filter(a => a.time === s.time);
  const draws = s => Array.from(at(s).filter(a => a.kind === "roll"),
    a => [a.expected, a.spread, a.rounding, a.result]);
  // Equal RNG positions alone can hide a different allocation to each Val.
  assert.deepEqual(draws(core), draws(html));
  for (const s of [core, html]) {
    assert.deepEqual(Array.from(attacks(s)), units);
    assert.deepEqual(hits(s), results);
    assert.equal(s.bases.midway.installations, remaining);
  }
  assert.deepEqual(at(core).filter(a => a.waveAA).flatMap(a => a.waveAA.members.map(m => m.lost)),
    results.map(result => Number(result.split("/")[1])));
}

function checkCombat(core, html, attacker, defender, results) {
  for (const s of [core, html]) {
    const pairs = combat(s).filter(a => a[0] === s.time).map(a => a.slice(1, 3));
    assert.deepEqual(pairs, [[attacker, defender]]);
    assert.deepEqual(rolls(s), results);
  }
}

for (const [seed, gap] of [[7, 345.5], [42, 341.75], [1942, 343.75]]) {
  test("match the HTML through minute 420 for wave membership, rolls and interceptions on " + seed, t => {
    const core = start(M, seed), html = start(reference, seed);
    const vals = ["akagi-val-1", "akagi-val-2", "kaga-val-1", "kaga-val-2"];
    for (let time = .25; time <= 420; time += .25) {
      M.tick(core);
      reference.tick(html);
      assert.equal(core.time, time);
      assert.equal(html.time, time);
      assert.equal(core.randomState, html.randomState, "random state at " + time);
      assert.equal(core.bases.midway.installations, html.bases.midway.installations);
      assert.deepEqual(rolls(core), rolls(html), "roll order at " + time);
      if (time === gap || (seed === 1942 && time === 344)) {
        // The pre-fix encounter here consumed four draws even without casualties.
        for (const s of [core, html]) {
          assert.deepEqual(combat(s).filter(a => a[0] === time), []);
          assert.deepEqual(rolls(s), []);
        }
      }
      if (seed === 7 && core.time === 241.75) {
        checkReleases(core, html, ["soryu-kate-1", "hiryu-kate-1"], ["2/2", "2/1"], 55);
        const at = s => s.audit.filter(a => a.time === s.time);
        assert.deepEqual(at(core).map(a => a.waveAA ? "aa" : a.kind), ["aa", "strike", "roll", "aa", "strike", "roll"]);
        assert.deepEqual(Array.from(at(html), a => a.kind), ["strike", "roll", "roll", "strike", "roll", "roll"]);
        assert.equal(core.randomState, 2391883993);
      }
      if (seed === 1942 && core.time === 85.5) {
        checkReleases(core, html, vals, ["2/1", "2/1", "2/0", "2/2"], 140);
        for (const s of [core, html]) assert.deepEqual(vals.slice(2).map(id => s.flights[id].count), [9, 7]);
        assert.equal(core.randomState, 3279486386);
      }
      if (seed === 1942 && core.time === 230) {
        checkReleases(core, html, vals, ["2/0", "1/1", "2/2", "2/0"], 75);
      }
      if (seed === 1942 && core.time === 304.25) {
        for (const s of [core, html]) {
          assert.equal(s.midwayIntel.installations, 30);
          const commitments = Object.values(s.flights).filter(g =>
            g.order?.target === "midway" && g.order.kind === "attack" && !g.spent);
          assert.deepEqual(commitments.map(g => g.id), vals);
          assert.equal(s.flights["kaga-val-2"].state, "launching");
        }
      }
      if (seed === 1942 && core.time === 331.75) {
        checkReleases(core, html, vals, ["2/1", "1/1", "2/0", "1/1"], 20);
        assert.equal(core.randomState, 1568226667);
      }
      if (seed === 42 && [332.5, 333, 340.25, 340.5].includes(core.time)) {
        for (const s of [core, html]) {
          const kaga = s.flights["kaga-zero-2"], zero = kaga.elements[0];
          if (s.time === 332.5) {
            assert.equal(zero.engagement.d.id, "midway-pby-1-1-1");
            assert.equal(zero.patrolReturn, true);
            continue;
          }
          assert.deepEqual([zero.kind, kaga.order.kind, zero.target, zero.ammo], ["orbit", "orbit", null, 9.25]);
          assert.ok(!zero.engagement);
          if (s.time === 340.5) {
            assert.deepEqual(combat(s).filter(a => a[0] === s.time).map(a => a[1]), ["hiryu-zero-1"]);
            assert.deepEqual(rolls(s), [0, 0]);
          }
        }
      }
      if (seed === 7 && time === 346) {
        checkCombat(core, html, "kaga-zero-2", "midway-pby-1", [0, 0]);
      }
      if (seed === 42 && time === 342.25) {
        checkCombat(core, html, "hiryu-zero-1", "midway-pby-2", [1, 0]);
      }
      if (seed === 42 && time === 351.25) {
        checkCombat(core, html, "soryu-zero-2", "midway-pby-2", [0, 0]);
      }
      if (seed === 1942 && time === 344.25) {
        checkCombat(core, html, "hiryu-zero-1", "midway-pby-1", [0, 0, 1, 3]);
        checkReleases(core, html, ["soryu-kate-1"], ["3/1"], 5);
        assert.equal(core.randomState, 2888262904);
      }
    }
    assert.deepEqual(combat(core), combat(html));
    const [count, random] = { 7: [7, 1944295614], 42: [31, 1680954561], 1942: [30, 4208299141] }[seed];
    assert.equal(combat(core).length, count);
    assert.equal(core.randomState, random);
    for (const s of [core, html]) {
      assert.equal(s.phase, "end");
      assert.deepEqual([s.results.jp, s.results.us, s.results.winner, s.bases.midway.closedTime],
        seed === 1942 ? [21, 0, "jp", 58.25] : [0, 20, "us", 0]);
    }
    t.diagnostic(JSON.stringify({ seed, gap, count, random }));
  });
}
