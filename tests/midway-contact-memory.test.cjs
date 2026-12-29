"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, copyMidwayContent, midway, temporary } = require("./scenario-fixture.cjs");

function configure(root, contactMemoryMinutes) {
  const file = path.join(root, "scenarios", midway, "deployment/balance.json");
  const balance = JSON.parse(fs.readFileSync(file));
  fs.writeFileSync(file, JSON.stringify({ ...balance, contactMemoryMinutes }));
  return createCatalog({ library: root }).main.current;
}

test("Scenario contact lifetimes validate per family and preserve the original save definition at 30 minutes", t => {
  const root = copyMidwayContent(temporary(t));
  const legacy = configure(root, undefined);
  const defaults = configure(root, { air: 30, naval: 30 });
  assert.deepEqual(defaults.format.metadata.definition, legacy.format.metadata.definition);
  const alternate = configure(root, { air: 5 });
  assert.notDeepEqual(alternate.format.metadata.definition, legacy.format.metadata.definition);
  assert.equal(alternate.engine.contactMinutes("air"), 5);
  assert.equal(alternate.engine.contactMinutes("naval"), 30);
  assert.equal(legacy.engine.contactMinutes("air"), 30);
  const oldFrame = [{ kind: "naval", seen: 1 }, { kind: "air", seen: 28 }];
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 31), [oldFrame[1]]);
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 30), oldFrame);
  assert.deepEqual(legacy.engine.visibleContacts(oldFrame, 20), [oldFrame[0]]);
  for (const invalid of [null, [], 3, { air: 0 }, { naval: -1 }, { air: "5" }, { naval: 1.5 }, { sea: 10 }]) {
    assert.throws(() => configure(root, invalid), /contactMemoryMinutes/);
  }
});

test("A fresh radar fix extends a ship track and visual reacquisition after expiry produces another report", t => {
  const { engine } = configure(copyMidwayContent(temporary(t)), { naval: 2 });
  const game = engine.create();
  game.randomState = 17;
  assert.ok(engine.start(game));
  const ship = game.bases.akagi;
  const far = ship.pos;
  const near = { x: game.bases.midway.pos.x - 35, y: game.bases.midway.pos.y };
  const reports = () => game.reports.filter(r => r.side === "us" && ["evShipRadar", "evShipSighted"].includes(r.key));
  const known = () => engine.known(game, "us").some(c => c.id === ship.id);
  ship.route = [];
  ship.pos = near;
  engine.tick(game);
  const first = reports()[0];
  assert.equal(first.key, "evShipRadar");
  assert.ok(known());
  engine.tick(game);
  assert.equal(reports().length, 1);
  const last = game.intel.us.akagi.seen;
  assert.ok(last > first.time);
  ship.pos = far;
  while (game.time < last + 1.75) engine.tick(game);
  assert.ok(known());
  engine.tick(game);
  assert.equal(game.time, last + 2);
  assert.equal(known(), false);
  assert.equal(engine.contactFor(game, "us", ship.id), undefined);
  assert.equal(reports()[0], first);
  assert.ok(engine.navalStrikeUnlocked(game, "us"));
  ship.pos = { ...game.bases.midway.pos };
  engine.tick(game);
  assert.ok(known());
  assert.equal(reports()[1].key, "evShipSighted");
  assert.deepEqual(reports().map(r => r.time), [first.time, game.time]);
});

test("Continuous visual observation reveals a ship class before its identity, without advancing target identification", t => {
  const { engine } = configure(copyMidwayContent(temporary(t)), { naval: 30 });
  for (const [id, category] of [["akagi", "carrier"], ["tone", "cruiser"]]) {
    const game = engine.create();
    assert.ok(engine.start(game));
    const ship = game.bases[id];
    const track = () => game.intel.us[id];
    const near = game.bases.midway.pos;
    ship.route = [];
    ship.pos = { x: near.x - 35, y: near.y };
    engine.tick(game);
    assert.equal(track().source, "radar");
    assert.equal(track().observedClass, undefined);
    ship.pos = { ...near };
    engine.tick(game);
    const first = game.time;
    while (game.time < first + 2) {
      assert.equal(track().observedClass, game.time - first < 1 ? "vessel" : category);
      assert.equal(track().unitType, undefined);
      assert.equal(track().label, undefined);
      assert.equal(track().damage, undefined);
      engine.tick(game);
    }
    assert.equal(track().label, ship.name);
    assert.equal(track().unitType, category);
  }
});
