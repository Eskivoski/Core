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

for (const [seed, minute] of [[7, 241.75], [42, 341.75], [1942, 331.75]]) {
  test("trace wave membership, roll order and earlier interceptions through divergence on " + seed, t => {
    const core = start(M, seed), html = start(reference, seed);
    while (core.time < minute) {
      M.tick(core);
      reference.tick(html);
      assert.equal(core.time, html.time);
      if (core.time < minute) assert.equal(core.randomState, html.randomState);
      if (seed === 1942 && core.time === 85.5) {
        // Same generator position, different allocations and hits already.
        assert.deepEqual(hits(core), ["2/1", "2/1", "2/1", "3/1"]);
        assert.deepEqual(hits(html), ["2/1", "2/1", "2/0", "2/2"]);
        assert.deepEqual([core, html].map(s => [1, 2].map(n => s.flights["kaga-val-" + n].count)), [[8, 8], [9, 7]]);
      }
      if (seed === 1942 && core.time === 304.25) {
        const commitments = s => Object.values(s.flights).filter(g =>
          g.order?.target === "midway" && g.order.kind === "attack" && !g.spent).length;
        assert.deepEqual([core, html].map(s => [s.midwayIntel.installations,
          commitments(s), s.flights["kaga-val-2"].state]), [[20, 3, "ready"], [30, 4, "launching"]]);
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
    }
    assert.notEqual(core.randomState, html.randomState);
    const prior = s => combat(s).filter(a => a[0] < minute);
    assert.deepEqual(prior(core), prior(html));
    t.diagnostic(JSON.stringify({ seed, minute, earlierCombats: prior(core).length,
      events: [core, html].map(s => ({ attacks: attacks(s), rolls: rolls(s), hitsAndAA: hits(s) })) }));
    if (seed === 7) {
      const pair = ["soryu-kate-1", "hiryu-kate-1"];
      assert.deepEqual(attacks(core), pair);
      assert.deepEqual(Array.from(attacks(html)), pair);
      assert.deepEqual(hits(core), ["3/2", "3/2"]);
      assert.deepEqual(hits(html), ["2/2", "2/1"]);
      const at = s => s.audit.filter(a => a.time === minute);
      assert.deepEqual(at(core).map(a => a.waveAA ? "aa" : a.kind), ["aa", "aa", "strike", "roll", "strike", "roll"]);
      assert.deepEqual(Array.from(at(html), a => a.kind), ["strike", "roll", "roll", "strike", "roll", "roll"]);
    } else if (seed === 42) {
      // Hiryu's next engagement resolves at 341.75 here and 342.25 in the HTML.
      const current = s => combat(s).filter(a => a[0] === s.time).map(a => a.slice(1, 3));
      const hiryu = [["hiryu-zero-1", "midway-pby-2"]];
      assert.deepEqual([current(core), current(html)], [hiryu, []]);
      assert.deepEqual([rolls(core), rolls(html)], [[1, 0], []]);
      for (let step = 0; step < 2; step++) {
        M.tick(core);
        reference.tick(html);
      }
      assert.equal(html.time, 342.25);
      assert.deepEqual([current(core), current(html)], [[], hiryu]);
      assert.deepEqual([rolls(core), rolls(html)], [[], [1, 0]]);
      assert.equal(core.randomState, html.randomState);
      const expected = finish(reference, html);
      assert.deepEqual(expected, [420, 0, 20, "us"]);
      assert.deepEqual(finish(M, core), expected);
    } else {
      assert.deepEqual(attacks(core), ["akagi-val-1", "akagi-val-2", "kaga-val-1"]);
      assert.deepEqual(Array.from(attacks(html)), [...attacks(core), "kaga-val-2"]);
      assert.equal(core.flights["kaga-val-2"].state, "ready");
    }
  });
}
