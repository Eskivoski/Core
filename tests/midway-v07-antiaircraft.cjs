"use strict";

// Explicit differential test. The audited HTML is read from Coordination
// by the test helper only. Core executes an entire authoritative tick.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const ids = ["enterprise-sbd-1", "enterprise-sbd-2"];

function setup(engine, tone, chikuma, seed) {
  const s = engine.create({ human: "us" });
  s.phase = "play";
  s.randomState = seed;
  s.nextWave.us = 2;
  for (const g of Object.values(s.flights)) g.order = null;
  const target = s.bases.akagi;
  for (const [id, d] of [["tone", tone], ["chikuma", chikuma]]) {
    s.bases[id].pos = { x: target.pos.x + d, y: target.pos.y };
  }
  for (const id of ids) {
    const g = s.flights[id];
    assert.equal(g.count, 13);
    Object.assign(g, { state: "air", package: 1, armed: true, order: { kind: "attack", target: target.id } });
    g.elements = [{ ...reference.element(g, target), ...g.order }];
  }
  return s;
}

for (const [tone, chikuma, expected] of [[8.01, 20, 1645], [8, 20, 1811], [7, 8, 1978]]) {
  test("500 v.07 rolls and per-element allocations at " + tone + " / " + chikuma + " NM", t => {
    let total = 0;
    for (let seed = 1; seed <= 500; seed++) {
      const r = setup(reference, tone, chikuma, seed);
      const groups = ids.map(id => r.flights[id]);
      const referenceLoss = g => reference.waveAA(r, g, g.elements[0], r.bases.akagi);
      const first = referenceLoss(groups[0]);
      const after = [r.randomState, ...groups.map(g => g.count)];
      const second = referenceLoss(groups[1]);
      assert.deepEqual([r.randomState, ...groups.map(g => g.count)], after);
      assert.equal(r.audit.length, 1);
      const s = setup(M, tone, chikuma, seed);
      if (seed % 2 === 0) s.flights = Object.fromEntries(Object.entries(s.flights).reverse());
      M.tick(s);
      // One shared roll, then one hit roll per element. A repeated deduction
      // or even a stray random draw would change the strength or the stream.
      assert.deepEqual(s.audit.map(a => a.kind), ["roll", "strike", "roll", "strike", "roll"]);
      const [aa, a, hit1, b, hit2] = s.audit;
      assert.deepEqual([a.aa, b.aa], [first, second], "seed " + seed);
      assert.equal(aa.expected, r.audit[0].expected);
      assert.equal(aa.result, first + second);
      assert.deepEqual(aa.waveAA.members.map(m => m.lost), [first, second]);
      assert.deepEqual([hit1.spread, hit1.rounding, hit2.spread, hit2.rounding], [r.rng(), r.rng(), r.rng(), r.rng()]);
      assert.equal(s.randomState, r.randomState);
      for (const g of groups) {
        const f = s.flights[g.id];
        assert.equal(f.count, g.count);
        assert.equal(f.count, f.elements[0].count);
      }
      total += aa.result;
    }
    assert.equal(total, expected);
    t.diagnostic("Losses " + total + ", mean " + total / 500);
  });
}

test("replay each target fire tick in reverse from a checkpoint in full and demo games", t => {
  const capture = serverOperations().capture(() => preview);
  const restore = createRecovery(preview.scenario, M);
  const stateOf = ({ rng, ...state }) => state;
  const reverse = obj => Object.fromEntries(Object.entries(obj).reverse());
  let ticks = 0, checks = 0, firingTicks = 0, rolls = 0, losses = 0;
  function resume(s) {
    const room = { state: structuredClone(stateOf(s)), history: [], hostSide: s.human,
      seats: { [s.human]: {} }, mode: s.demo ? "demo" : "ai" };
    capture(room);
    restore(room);
    checks++;
    return room.state;
  }
  for (const human of ["us", "jp"]) for (const demo of [false, true]) for (const seed of [1642, 7, 28]) {
    const s = M.create({ human, computerSide: M.other(human), demo });
    s.randomState = seed;
    M.start(s);
    let copy = resume(s);
    while (s.phase === "play") {
      const start = s.audit.length;
      const before = s.time;
      M.tick(s);
      assert.equal(s.time, before + .25);
      ticks++;
      const fire = s.audit.slice(start).filter(event => event.waveAA);
      if (fire.length) {
        const inverse = resume(copy);
        inverse.flights = reverse(inverse.flights);
        inverse.bases = reverse(inverse.bases);
        for (const g of Object.values(inverse.flights)) if (g.order?.kind === "attack") g.elements.reverse();
        M.tick(inverse);
        assert.deepEqual(stateOf(inverse), stateOf(s));
        firingTicks++;
        const keys = new Set();
        for (const { waveAA: wave, result } of fire) {
          const { side, target, members } = wave;
          keys.add(JSON.stringify([side, wave.package ?? members[0].unit, target]));
          const size = members.reduce((n, m) => n + m.count, 0);
          const lost = members.reduce((n, m) => n + m.lost, 0);
          assert.ok(members.every(m => m.lost >= 0 && m.lost <= m.count));
          assert.equal(lost, Math.min(size, result));
          rolls++;
          losses += lost;
        }
        assert.equal(keys.size, fire.length);
      }
      M.tick(copy);
      if (fire.length || s.time % 15 === 0 || s.phase === "end") {
        assert.deepEqual(stateOf(copy), stateOf(s));
        copy = resume(copy);
      }
    }
    assert.equal(s.phase, "end");
    t.diagnostic([human, demo ? "demo" : "full", seed, s.time, s.randomState, JSON.stringify(s.results)].join(" "));
  }
  assert.ok(firingTicks > 0 && rolls >= firingTicks && losses > 0);
  t.diagnostic(JSON.stringify({ ticks, checks, firingTicks, rolls, losses }));
});
