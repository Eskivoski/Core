"use strict";

const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { variant, synthetic, temporary } = require("./scenario-fixture.cjs");

const anchor = { x: 137.5, y: 100 };
// Synthetic outlines keep this test independent of the installed Library.
const descriptor = {
  schemaVersion: 1, projection: "spherical-azimuthal-equidistant", units: "NM", radius: 3440,
  origin: { latitude: 28, longitude: -177 }, label: "Midway",
  graticule: { stepsMinutes: [5, 10, 15, 30, 60, 120], minSpacingPx: 64 },
  illustration: { kind: "schematic", minWidthPx: 30,
    outlines: [-3, -1, 0, 2].map(x => ({ surface: "land", points: [[x, 0], [x + 1, 0], [x, 1]] })) }
};

function sample(t) {
  const root = variant(temporary(t), "map", 1, 2);
  const file = path.join(root, "scenarios", synthetic, "map.json");
  const data = JSON.parse(readFileSync(file));
  delete data.chart;
  return changes => {
    writeFileSync(file, JSON.stringify({ ...data, ...changes }));
    return loadScenario(root, synthetic);
  };
}

function publicMap(scenario) {
  const { clientScript } = createSimulation(scenario);
  return JSON.parse(clientScript.slice("const MidwayUnitConfiguration = ".length, -2)).map;
}

test("a visual edit alone identifies a revision and projects only public map fields", t => {
  const load = sample(t);
  const plain = load();
  const before = definitionFor(plain);
  assert.equal(Object.hasOwn(publicMap(plain), "chart"), false);
  assert.deepEqual(definitionFor(plain), before);
  const first = load({ chart: descriptor });
  assert.deepEqual(publicMap(first).chart, descriptor);
  const edited = structuredClone(descriptor);
  edited.illustration.outlines[0].points[0][0] -= 0.1;
  const second = load({ chart: edited });
  assert.deepEqual(publicMap(second).chart, edited);
  assert.deepEqual(first.manifest, second.manifest);
  assert.notDeepEqual(definitionFor(first), before);
  assert.notDeepEqual(definitionFor(second), definitionFor(first));
  const extra = load({ chart: descriptor, internal: "hidden", anchor: { ...anchor, note: "hidden" } });
  assert.deepEqual(publicMap(extra), { ...publicMap(plain), chart: descriptor });
});

test("invalid or executable chart data fails at load time, including unknown nested keys", t => {
  const load = sample(t);
  for (const change of [
    c => c.schemaVersion++, c => c.units = "km", c => c.projection = "mercator", c => c.radius = 0,
    c => c.radius = "3440", c => c.origin.latitude = 79, c => c.origin.longitude = 181,
    c => c.origin.x = 2, c => c.label = "</script>", c => c.label = "a".repeat(41),
    c => c.script = "run()", c => c.graticule = null, c => c.graticule.stepsMinutes = [],
    c => c.graticule.stepsMinutes = [0], c => c.graticule.stepsMinutes = [5.5],
    c => c.graticule.stepsMinutes = [10, 5], c => c.graticule.minSpacingPx = -1,
    c => c.illustration.kind = "surveyed", c => c.illustration.minWidthPx = null,
    c => c.illustration.outlines = [], c => c.illustration.outlines = Array(33).fill(c.illustration.outlines[0]),
    c => c.illustration.outlines[0].url = "external.svg", c => c.illustration.outlines[0].surface = "ship",
    c => c.illustration.outlines[0].points[0] = [1, 2, 3], c => c.illustration.outlines[0].points[0] = [500, 0],
    c => c.illustration.outlines[0].points = Array(129).fill([0, 0]),
    c => c.illustration.outlines[0].points = [[1, 1], [2, 2], [3, 3]],
    c => { delete c.graticule; delete c.illustration; }
  ]) {
    const chart = structuredClone(descriptor);
    change(chart);
    assert.throws(() => load({ chart }), /chart/, String(change));
  }
  for (const chart of [null, [], 1, "map.js"]) assert.throws(() => load({ chart }), /chart/);
  assert.throws(() => load({ chart: descriptor, width: 10000 }), /chart extent/);
});
