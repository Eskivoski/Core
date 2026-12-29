"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { eligible, schedule, strikeTime } = require("../interface/web/v07/planner.js");
const { previewOrders } = require("../interface/web/v07/order-plans.js");
const { plannerLabels } = require("../interface/web/v07/planner-labels.js");
const { library } = require("./scenario-fixture.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { engine: rules } = createMapPreview(library);

const ids = ["akagi-val-1", "kaga-val-1"];
function fixture() {
  const state = rules.create({ human: "jp", computerSide: "us" });
  state.randomState = 1642;
  rules.start(state);
  const { x, y } = state.bases.akagi.pos;
  const seat = { side: "jp", phase: "play", mode: "ai", clock: { time: 0, limitMinutes: rules.LIMIT },
    capabilities: { coordination: true }, coordinated: [] };
  const draft = { ids, target: "midway", point: { x: x + 12, y }, route: [], edits: new Map() };
  const preview = request => previewOrders(rules, state, request);
  return { state, seat, draft, preview };
}

test("the editor requires coordination support, a live seat and distinct eligible bases", () => {
  const { state, seat, preview } = fixture();
  const offer = (next, selection = ids) => eligible({ ...seat, ...next },
    selection.map(id => state.flights[id]), type => rules.TYPES[type]);
  assert.ok(offer({}));
  assert.ok(offer({}, ["akagi-zero-1", ...ids]));
  assert.equal(offer({ capabilities: {} }), false);
  assert.equal(offer({ capabilities: { coordination: false } }), false);
  assert.equal(offer({ phase: "setup" }), false);
  assert.equal(offer({ replay: true }), false);
  assert.equal(offer({ side: "us" }), false);
  assert.equal(offer({}, [ids[0], ids[0], ids[1]]), false);
  assert.equal(offer({}, [ids[0], "akagi-zero-1"]), false);
  assert.equal(offer({}, ["akagi-zero-1", "kaga-zero-1"]), false);
  assert.equal(offer({ coordinated: [{ side: "jp", ids: [ids[0]] }] }), false);
  assert.deepEqual(preview({ kind: "strikeTargets", ids }), { naval: false, midway: true });
});

test("automatic forecasts keep Kaga assigned and edited departures follow request order", () => {
  const { state, seat, draft, preview } = fixture();
  const before = JSON.stringify(state);
  const { plan, command } = schedule(seat, draft, preview);
  assert.deepEqual(command.launches, [15.5, 6.75]);
  assert.deepEqual([plan.first, command.meetAt, command.deadline], [22, 22, 27]);
  assert.equal(plan.rows[1].margin.toFixed(4), "70.8807");
  assert.equal(JSON.stringify(state), before);
  const reversed = schedule(seat, { ...draft, ids: ids.slice().reverse(), edits: new Map([[ids[0], 14.25]]) }, preview);
  assert.deepEqual(reversed.command.launches, [6.75, 14.25]);
  assert.equal(reversed.command.fallback, undefined);
  assert.equal(strikeTime(reversed.command.launches[1]), "04:44:15");
  state.flights[ids[1]].home = "akagi";
  assert.equal(schedule(seat, draft, preview).plan.rows[1].margin.toFixed(4), "75.5007");
});

test("incomplete or inconsistent forecasts, invalid edits and unknown policies cannot authorize a command", () => {
  const { seat, draft, preview } = fixture();
  const { plan } = schedule(seat, draft, preview);
  const rows = plan.rows;
  for (const result of [null, {}, { ...plan, rows: [] }, { ...plan, rows: rows.slice().reverse() },
    ...[{ margin: NaN }, { margin: 0 }, { arrival: Infinity }, { launchAt: 6.3 }, { reason: "coordLate" }]
      .map(change => ({ ...plan, rows: [{ ...rows[0], ...change }, rows[1]] }))]) {
    assert.ok(!schedule(seat, draft, () => result).command);
  }
  for (const value of [NaN, -1, 420, 10.1]) {
    assert.ok(!schedule(seat, { ...draft, edits: new Map([[ids[0], value]]) }, preview).command);
  }
  const pvp = { ...seat, mode: "pvp" };
  for (const fallback of [undefined, "", "wait", "pause"]) {
    assert.ok(!schedule(pvp, { ...draft, fallback }, preview).command);
  }
  for (const fallback of ["proceed", "cancel"]) {
    assert.equal(schedule(pvp, { ...draft, fallback }, preview).command.fallback, fallback);
  }
});

test("the planning terms and their placeholders cover all five board languages", () => {
  const parameters = text => text.match(/\{\d+\}/g)?.sort() ?? [];
  for (const [key, translations] of Object.entries(plannerLabels)) {
    assert.equal(translations.length, 5, key);
    for (const text of translations) {
      assert.ok(text.trim().length, key);
      assert.deepEqual(parameters(text), parameters(translations[0]), key);
    }
  }
});
