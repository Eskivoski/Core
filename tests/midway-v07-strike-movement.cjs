"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const v8 = require("node:v8");
const { library } = require("./scenario-fixture.cjs");
const reference = require("./midway-v07-reference-engine.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../server/adapters/midway-1942/recovery.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const preview = createMapPreview(library);
const { engine: M } = preview;
const ops = serverOperations();
const capture = ops.capture(() => preview);
const restore = createRecovery(preview.scenario, M);
const visible = ops.visible(() => preview, projectCounters, projectClassifications, createHmac);
const hornet = ["hornet-sbd-1", "hornet-sbd-2"];
const yorktown = ["yorktown-sbd-1", "yorktown-sbd-2"];
const stateOf = ({ rng, ...state }) => state;
const reverse = obj => Object.fromEntries(Object.entries(obj).reverse());

function reload(s) {
  const room = { id: "c".repeat(24), secret: "local", state: stateOf(s),
    hostSide: "jp", mode: "ai", seats: { jp: {} }, history: [] };
  capture(room);
  const resumed = v8.deserialize(v8.serialize(room));
  restore(resumed);
  assert.deepEqual(stateOf(resumed.state), stateOf(s));
  return resumed;
}

function checkFlight(core, html, id) {
  const g = core.flights[id], h = html.flights[id];
  const e = g.elements[0], f = h.elements[0];
  assert.deepEqual([g.state, g.order?.kind, g.count, e.kind, e.returning, e.landing, e.orbitSince],
    [h.state, h.order?.kind, h.count, f.kind, f.returning, f.landing, f.orbitSince], id);
  assert.ok(M.distance(e.pos, f.pos) < 1e-9, id);
  assert.ok(Math.abs(e.fuel - f.fuel) < 1e-9, id);
  assert.ok(Math.abs(e.heading - f.heading) < 1e-9, id);
  if (f.posOrder) assert.ok(M.distance(e.posOrder, f.posOrder) < 1e-9, id);
}

function rolls(s) {
  return Array.from(s.audit.filter(a => a.time === s.time && a.kind === "roll"),
    a => [a.expected, a.spread, a.rounding, a.result]);
}

// Enterprise moves before Hornet, Yorktown after it. Swap the releasing
// flight, never the canonical deployment order. Midway is the only field
// within the distant group's reserve, and a waypoint precedes the target.
function approach(engine, attacker, hp) {
  const s = engine.create({ human: "jp" });
  s.phase = "play";
  s.randomState = 1642;
  for (const g of Object.values(s.flights)) g.order = null;
  const { x, y } = s.bases.midway.pos;
  const tone = s.bases.tone;
  Object.assign(tone, { hp, pos: { x: x - 40, y } });
  for (const id of [attacker, hornet[0]]) {
    const g = s.flights[id];
    const route = id === attacker ? [] : [{ x: x - 20, y: y + 10 }];
    Object.assign(g, { state: "air", armed: true, sorties: 1, order: { kind: "attack", target: tone.id, route } });
    const e = { ...reference.element(g, tone), ...g.order };
    if (id !== attacker) Object.assign(e, { pos: { x: x - 10, y }, fuel: 40 });
    g.elements = [e];
  }
  engine.tick(s, false);
  return s;
}

test("a distant strike learns of a sinking on the releasing flight's turn in either relative order", () => {
  for (const attacker of ["enterprise-sbd-1", yorktown[0]]) for (const hp of [1, 100]) {
    const core = approach(M, attacker, hp), html = approach(reference, attacker, hp);
    const sunk = hp === 1;
    assert.equal(core.bases.tone.hp, html.bases.tone.hp);
    assert.equal(core.bases.tone.hp === 0, sunk);
    assert.deepEqual(rolls(core), rolls(html));
    assert.equal(core.randomState, html.randomState);
    const fire = core.audit.filter(a => a.waveAA);
    assert.deepEqual(fire.map(a => a.waveAA.members.map(m => m.unit)), [[attacker]]);
    checkFlight(core, html, hornet[0]);
    const e = core.flights[hornet[0]].elements[0];
    assert.equal(e.kind, sunk ? "orbit" : "attack");
    assert.equal(e.returning, sunk && attacker === "enterprise-sbd-1");
    if (e.returning) assert.equal(e.landing, "midway");
    else assert.ok(e.pos.y > core.bases.midway.pos.y);
  }
});

for (const [seed, impact, landing] of [[2026, 176, 214.5], [1642, 178, 214.75]]) {
  test("passive Japan preserves Tone fire, movement and Hornet service on " + seed, () => {
    const [core, html] = [M, reference].map(engine => {
      const s = engine.create({ human: "jp", computerSide: "us" });
      s.randomState = seed;
      assert.ok(engine.start(s));
      return s;
    });
    let inverse, resumed;
    for (let time = .25; time <= (seed === 1642 ? 338.25 : landing + 40); time += .25) {
      if (time === impact) {
        inverse = reload(core).state;
        inverse.flights = reverse(inverse.flights);
        inverse.bases = reverse(inverse.bases);
      }
      M.tick(core);
      reference.tick(html);
      assert.equal(core.time, time);
      assert.equal(html.time, time);
      assert.equal(core.randomState, html.randomState);
      if (time === impact || time === impact + .25) {
        M.tick(inverse);
        assert.deepEqual(stateOf(inverse), stateOf(core));
        if (resumed) {
          M.tick(resumed);
          assert.deepEqual(stateOf(resumed), stateOf(core));
        }
        for (const id of [...hornet, ...yorktown]) checkFlight(core, html, id);
        for (const id of hornet) {
          const e = core.flights[id].elements[0];
          assert.equal(e.returning, time > impact);
          if (time === impact) {
            assert.deepEqual(e.posOrder, e.pos);
            assert.equal(e.orbitSince, null);
          } else assert.equal(e.landing, "midway");
        }
      }
      if (time === impact) {
        assert.equal(core.bases.tone.hp, 0);
        const events = core.audit.filter(a => a.time === time);
        const waves = events.filter(a => a.waveAA).map(a => a.waveAA);
        assert.deepEqual(waves.map(w => w.target), ["tone"]);
        assert.deepEqual(waves[0].members.map(m => [m.unit, m.count, m.lost]),
          [[yorktown[0], 14, 1], [yorktown[1], 14, 2]]);
        assert.deepEqual(events.filter(a => a.kind === "strike").map(a => a.unit), [yorktown[0]]);
        assert.deepEqual(rolls(core), rolls(html));
        assert.equal(core.flights[yorktown[1]].elements[0].returning, true);
        const room = reload(core);
        resumed = room.state;
        for (const side of ["us", "jp"]) {
          assert.doesNotMatch(JSON.stringify(visible(room, side)), /sinkings|priorFix|waveAA|randomState|audit/);
        }
      }
      if (time >= landing - .5 && time <= landing + 40) {
        for (const s of [core, html]) for (const id of hornet) {
          const g = s.flights[id];
          assert.equal(g.count, 13);
          assert.equal(g.state, time < landing ? "air" : time < landing + 40 ? "service" : "ready");
          if (time >= landing) assert.equal(g.base, "midway");
        }
        if (time <= landing) assert.equal(M.aboard(core, core.bases.midway), reference.aboard(html, html.bases.midway));
      }
      if (seed === 1642 && (time === 338 || time === 338.25)) {
        for (const id of ["enterprise-sbd-1", "enterprise-sbd-2"]) {
          checkFlight(core, html, id);
          assert.equal(core.flights[id].elements[0].orbitSince, time === 338 ? null : 338.25);
        }
      }
    }
  });
}
