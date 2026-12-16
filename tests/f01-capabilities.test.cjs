"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { library, midway } = require("./scenario-fixture.cjs");

test("F01 isolated capability check: a naval sighting grants no course to an air-only selection", () => {
  const { engine } = createSimulation(loadScenario(library, midway));
  const game = engine.create({ rng: () => 0.5 });
  assert.equal(engine.start(game), true);
  const target = game.bases.akagi;
  const seen = state => engine.known(state, "us").find(c => c.id === target.id);
  engine.tick(game);
  assert.equal(seen(game), undefined);

  // Place the target under an opening patrol. Let the normal engine decide
  // which contacts exist, with both fleets still present.
  const scout = Object.values(game.flights).find(g => g.opening && g.side === "us");
  target.pos = { ...engine.getPosition(scout) };
  engine.tick(game);
  const contact = seen(game);
  assert.equal(contact.kind, "naval");
  assert.equal(contact.live, true);
  assert.equal(contact.source, "visual");
  assert.equal(engine.known(game, "us").some(c => c.id === "kaga"), false);

  // Restrict only the input to the existing order and planning functions.
  // Never start, tick, save or score this reduced set as a Midway game.
  const air = {
    ...game,
    bases: Object.fromEntries(Object.entries(game.bases).filter(([, b]) => b.island || b.side !== "us")),
    flights: Object.fromEntries(Object.entries(game.flights).filter(([, g]) => g.base === "midway"))
  };
  assert.deepEqual(seen(air), contact);
  const route = [{ ...game.bases.midway.pos }];
  const patrol = { kind: "patrol" };
  const fighter = Object.values(air.flights).find(g => engine.validOrder(air, g, patrol));
  assert.deepEqual(engine.order(air, "us", [fighter.id], patrol), [fighter.id]);
  const before = structuredClone(air.bases);
  for (const id of [...Object.keys(air.bases), fighter.id]) {
    assert.equal(engine.coursePlan(air, "us", [id], route), null);
    assert.equal(engine.setCourses(air, "us", [id], route), false);
  }
  assert.deepEqual(air.bases, before);
  assert.equal(engine.setCourses(game, "jp", [contact.id], route), true);
  assert.deepEqual(target.route, route);
});
