"use strict";

// Matched passive opponents isolate AI behavior. These are not human win rates.
const assert = require("node:assert/strict");
const path = require("node:path");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const roots = process.argv.slice(2);
assert.equal(roots.length, 2, "Supply the E01 and E02 Library roots");
const contexts = roots.map(dir => createCatalog({ library: path.resolve(dir) }).main.current);
assert.deepEqual(contexts.map(c => c.format.metadata.scenario.rulesVersion), [3, 4]);

function sample({ engine, format }, seed, demo, human) {
  const ai = engine.other(human);
  const s = engine.create({ human, computerSide: ai, demo });
  s.randomState = seed;
  assert.ok(engine.start(s));
  let firstContact = null, closed = null, fuelLoss = 0, diversions = 0;
  let index = 0;
  for (let step = 0; s.phase === "play" && step < 4000; step++) {
    engine.tick(s);
    if (!engine.facility(s, s.bases.midway)) closed ??= s.time;
    for (; index < s.reports.length; index++) {
      const r = s.reports[index];
      if (r.side !== ai) continue;
      if (["evShipRadar", "evShipSighted", "evRadar", "evAircraftSighted"].includes(r.key)) firstContact ??= r.time;
      if (r.key === "evFuelLoss") fuelLoss += r.args[1];
      if (r.key === "evDivert") diversions++;
    }
    for (const b of Object.values(s.bases)) {
      if (b.kind === "carrier" && engine.aircraftCapacity) {
        assert.ok(engine.aboard(s, b) <= engine.carrierCapacity(b), b.id + " at " + s.time);
      }
    }
  }
  assert.equal(s.phase, "end");
  const sunk = Object.values(s.bases).filter(b => b.kind === "carrier" && b.hp <= 0).map(b => b.id);
  return { definition: format.metadata.definition.sha256, seed, demo, ai, firstContact, closed,
    strikes: s.reports.filter(r => r.side === ai && ["evStrike", "evStrikeDestroyedBase", "evStrikeSunk"].includes(r.key)).length,
    fuelLoss, diversions, sunk, minutes: s.time, results: s.results };
}

for (const seed of [1642, 1942, 2026]) for (const demo of [true, false]) {
  for (const human of ["us", "jp"]) for (const context of contexts) {
    console.log(JSON.stringify(sample(context, seed, demo, human)));
  }
}
