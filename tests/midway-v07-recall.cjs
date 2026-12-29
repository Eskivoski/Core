"use strict";

// Explicit 6/5 comparison with the pinned v.07 HTML and public order preview.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHmac } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { runInNewContext } = require("node:vm");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters, projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { orderCommand, previewOrders } = require("../interface/web/v07/order-plans.js");
const { library } = require("./scenario-fixture.cjs");
const html = require("./midway-v07-reference-engine.cjs");

const preview = createMapPreview(library);
const M = preview.engine;
const visible = serverOperations().visible(() => preview, projectCounters, projectClassifications, createHmac);
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
const engine = read("engine/modules/aeronaval/midway-engine.js")
  .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
const client = runInNewContext([preview.clientScript, engine, read("engine/modules/aeronaval/flight-operations.js"),
  read("interface/web/engine.js"), "Midway"].join("\n"));

const home = "kaga-kate-1", waiting = "kaga-kate-2", fighter = "kaga-zero-2";
const members = (rules, s, wave) => Array.from(rules.waveReturnGroups(s, "jp", wave), g => g.id);
const manual = ({ rng, ...s }) => M.attachRandom({ ...structuredClone(s), human: "jp", computerSide: null });

function project(s, side) {
  const seat = visible({ id: "c".repeat(24), state: s, history: [], mode: "pvp", secret: "local" }, side);
  assert.doesNotMatch(JSON.stringify(seat), /randomState|nextAI|navalReadyAt/);
  return seat;
}

function checkEscort(s, wave) {
  const copy = manual(s);
  const cmd = orderCommand({ mode: "escort", ids: [fighter], target: home, route: [] });
  assert.equal(M.validOrder(copy, copy.flights[fighter], { kind: "escort", escortPackage: wave }), true);
  assert.deepEqual(M.order(copy, "jp", cmd.ids, cmd.order), [fighter]);
  assert.deepEqual(copy.flights[fighter].order, { kind: "escort", escortPackage: wave });
}

function checkManual(s, wave, expected) {
  const seat = project(s, "jp");
  const list = (view, options) => Array.from(previewOrders(client, view, { kind: "members", wave, ...options }));
  assert.deepEqual(list(seat), expected);
  assert.deepEqual(list(seat, { retarget: true }), [waiting]);
  const all = [...expected, home].sort();
  assert.deepEqual(list(seat, { withRoute: true }).sort(), all);
  const opponent = project(s, "us");
  assert.ok(!opponent.flights[home]);
  for (const withRoute of [true, false]) {
    assert.ok(!list(opponent, { withRoute }).some(id => all.includes(id)));
  }
  checkEscort(s, wave);
  const cmd = orderCommand({ mode: "withdrawalRoute", wave, route: [{ x: 255, y: 80 }] });
  for (const route of [undefined, []]) {
    const copy = manual(s);
    assert.deepEqual(M.returnWave(copy, "jp", wave, route), expected);
    assert.deepEqual(copy.flights[home], s.flights[home]);
    assert.equal(copy.flights[waiting].order.kind, "return");
    checkEscort(copy, wave);
    assert.deepEqual(M.returnWave(copy, "jp", wave), []);
    const after = project(copy, "jp");
    assert.deepEqual(list(after), []);
    assert.deepEqual(list(after, { withRoute: true }), [home]);
    assert.deepEqual(M.returnWave(copy, "jp", cmd.wave, cmd.route), [home]);
    assert.deepEqual(copy.flights[home].elements[0].route, cmd.route);
  }
  const routed = manual(s);
  assert.deepEqual(M.returnWave(routed, "jp", cmd.wave, cmd.route).sort(), all);
  for (const id of all) assert.deepEqual(routed.flights[id].elements[0].route, cmd.route);

  // Only a participant in the requested withdrawal can block it in combat.
  const busy = manual(s);
  busy.flights[home].elements[0].engagement = { velocity: { x: 0, y: 0 } };
  assert.deepEqual(M.returnWave(busy, "jp", wave, cmd.route), []);
  assert.deepEqual(M.returnWave(busy, "jp", wave), expected);
}

for (const [seed, wave, recall, expected, steps, result] of [
  [13, 3, 284.25, ["kaga-zero-1", waiting], 406, [57, 0]],
  [1642, 5, 380.25, [waiting], 160, [33, 20]]
]) {
  test("Kaga's returning Kate keeps wave escort through AI and manual recall on " + seed, () => {
    const [s, ref] = [M, html].map(rules => {
      const game = rules.create({ human: "us", computerSide: "jp" });
      game.randomState = seed;
      assert.ok(rules.start(game));
      return game;
    });
    let checked = 0;
    for (let tick = 1; tick <= 1680; tick++) {
      M.tick(s);
      html.tick(ref);
      assert.equal(s.time, tick / 4);
      assert.equal(ref.time, s.time);
      assert.equal(s.randomState, ref.randomState);
      const g = s.flights[home], h = ref.flights[home];
      if (s.time === recall - .25) {
        assert.equal(s.bases.enterprise.hp, 0);
        assert.equal(s.nextAI, recall);
        assert.equal(g.spent, true);
        assert.equal(g.elements[0].returning, true);
        assert.equal(s.flights[waiting].order.kind, "orbit");
        assert.deepEqual(members(html, ref, wave), expected);
        assert.deepEqual(members(M, s, wave), expected);
        checkManual(s, wave, expected);
      }
      if (s.time === recall) {
        for (const id of expected) assert.equal(s.flights[id].order.kind, "return");
        assert.deepEqual(members(M, s, wave), []);
        checkEscort(s, wave);
      }
      if (s.time >= recall && h.state === "air") {
        checked++;
        const [e] = g.elements, [other] = h.elements;
        assert.deepEqual([g.order.kind, g.order.target, e.kind, e.returning, e.landing, g.count, e.fuel],
          [h.order.kind, h.order.target, other.kind, other.returning, other.landing, h.count, other.fuel]);
        assert.equal(M.returningFromStrike(e), true);
      }
    }
    assert.equal(checked, steps);
    for (const game of [s, ref]) {
      assert.equal(game.phase, "end");
      assert.deepEqual([game.results.jp, game.results.us], result);
    }
  });
}

test("E01 retains its ordinary recall of an attack group already returning", () => {
  const old = createCatalog({ library }).main.current.engine;
  const s = old.create({ human: "jp" });
  s.phase = "play";
  const g = s.flights[home];
  Object.assign(g, { package: 3, state: "air", spent: true, order: { kind: "attack", target: "enterprise" },
    elements: [{ id: home + "-1", group: home, status: "air", kind: "attack", returning: true,
      target: "enterprise", fuel: 120, level: 0, pos: { x: 150, y: 100 } }] });
  assert.deepEqual(members(old, s, 3), [home]);
  assert.deepEqual(old.returnWave(s, "jp", 3), [home]);
  assert.deepEqual(g.order, { kind: "return" });
  assert.equal(g.elements[0].kind, "return");
});
