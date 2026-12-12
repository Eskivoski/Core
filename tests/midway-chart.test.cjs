"use strict";

const assert = require("node:assert/strict");
const { readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { variant, synthetic, temporary } = require("./scenario-fixture.cjs");

class Path {
  points = [];
  moveTo(x, y) { this.points.push({ x, y }); }
  lineTo(x, y) { this.points.push({ x, y }); }
  quadraticCurveTo() {}
  closePath() {}
}

const { MidwayChart, EskivoskiInterface } = runInNewContext(
  readFileSync(path.join(__dirname, "../interface/web/interface.js"), "utf8") +
    "\n({ MidwayChart, EskivoskiInterface });",
  { Path2D: Path });
const dimensions = { width: 275, height: 200 };
const anchor = { x: 137.5, y: 100 };
// Synthetic outlines keep this test independent of the installed Library.
const descriptor = {
  schemaVersion: 1, projection: "spherical-azimuthal-equidistant", units: "NM", radius: 3440,
  origin: { latitude: 28, longitude: -177 }, label: "Midway",
  graticule: { stepsMinutes: [5, 10, 15, 30, 60, 120], minSpacingPx: 64 },
  illustration: { kind: "schematic", minWidthPx: 30,
    outlines: [-3, -1, 0, 2].map(x => ({ surface: "land", points: [[x, 0], [x + 1, 0], [x, 1]] })) }
};
const map = { dimensions, anchor, chart: descriptor };
const close = (x, y) => Math.abs(x - y) < 1e-8;

function context(width, height) {
  const calls = { paths: [], labels: [], origins: [] };
  const ctx = {
    canvas: { width, height },
    save() {}, restore() {}, beginPath() {}, clip() {}, rect() {},
    fillRect() {}, strokeRect() {}, strokeText() {}, scale() {},
    measureText(text) { return { width: text.length * 5 }; },
    translate(x, y) { calls.origins.push({ x, y }); },
    stroke(path) { calls.paths.push({ path, width: this.lineWidth }); },
    fill() {},
    fillText(text, x, y) { calls.labels.push({ text, x, y }); }
  };
  return { ctx, calls };
}

test("the optional chart draws against the current camera and preserves measurements", () => {
  assert.equal(MidwayChart.create("another-scenario"), null);
  assert.equal(MidwayChart.create("midway-1942", { dimensions, anchor }), null);
  assert.equal(MidwayChart.create(undefined, map), null);
  const chart = MidwayChart.create("midway-1942", map);
  const { ctx, calls } = context(400, 290);
  const viewport = EskivoskiInterface.createMapViewport(ctx.canvas, dimensions);
  const overview = viewport.projection();
  chart.paint(ctx, overview, "es");
  assert.equal(calls.paths.length, 1);
  assert(close(calls.paths[0].width * overview.scale, .75));
  // The meridian through the origin is sampled at its central longitude.
  // One degree north lies exactly R*pi/180 above the plane anchor.
  const north = anchor.y - descriptor.radius * Math.PI / 180;
  assert.ok(calls.paths[0].path.points.some(p => close(p.x, anchor.x) && close(p.y, north)));
  assert(calls.labels.some(({ text }) => text.endsWith(" O")));
  assert(calls.labels.some(({ text }) => text.endsWith(" N")));
  const a = viewport.mapPosition({ x: 90, y: 120 });
  const b = viewport.mapPosition({ x: 145, y: 130 });

  viewport.zoomWithButton(7, () => {}, () => {});
  const center = { x: 200, y: 145 };
  viewport.panTo({ start: center, x: viewport.camera.x, y: viewport.camera.y }, { x: 231, y: 122 });
  const detail = viewport.projection();
  assert(close(detail.to(anchor).x, 231) && close(detail.to(anchor).y, 122));
  const closeup = context(400, 290);
  chart.paint(closeup.ctx, detail, "en");
  assert.deepEqual(closeup.calls.origins[0], { x: detail.x, y: detail.y });
  assert.deepEqual(closeup.calls.origins[1], anchor);
  assert.equal(closeup.calls.paths.length, 5);
  assert.equal(closeup.calls.labels.filter(({ text }) => text === "Midway").length, 1);
  assert(closeup.calls.labels.some(({ text }) => text.includes("′")));
  assert(closeup.calls.labels.every(({ x, y }) => x > 0 && x < 400 && y > 0 && y < 290));
  const original = Math.hypot(b.x - a.x, b.y - a.y);
  const from = detail.to(a), to = detail.to(b);
  assert(close(Math.hypot(to.x - from.x, to.y - from.y) / detail.scale, original));
  const measure = t => {
    let value;
    EskivoskiInterface.paintMeasure([a, b], t, { line() {}, label: amount => amount,
      caption: amount => { value = amount; }, language: "en" });
    return value;
  };
  assert.equal(measure(overview), original.toFixed(1));
  assert.equal(measure(detail), measure(overview));

  const phone = context(214, 275);
  const small = EskivoskiInterface.createMapViewport(phone.ctx.canvas, dimensions).projection();
  chart.paint(phone.ctx, small, "es");
  const name = phone.calls.labels.find(l => l.text === descriptor.label);
  assert.ok(close(name.x, small.to(anchor).x) && name.y > small.to(anchor).y);
});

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

test("southern off-centre chart crosses the antimeridian and layers work independently", t => {
  const load = sample(t);
  const chart = { ...descriptor, origin: { latitude: -31, longitude: 179.5 }, label: "Isla Sur" };
  const draw = config => {
    const another = publicMap(load({ width: 320, height: 240, anchor: { x: 120, y: 80 }, chart: config }));
    const { ctx, calls } = context(900, 700);
    const viewport = EskivoskiInterface.createMapViewport(ctx.canvas, another.dimensions);
    const camera = viewport.projection();
    MidwayChart.create(synthetic, another).paint(ctx, camera, "es");
    const p = camera.to(another.anchor);
    assert.ok(calls.labels.some(l => l.text === chart.label && close(l.x, p.x + 9)));
    assert.ok(!calls.labels.some(l => l.text === "Midway"));
    return calls;
  };
  const grid = draw({ ...chart, illustration: undefined });
  assert.equal(grid.paths.length, 1);
  for (const suffix of [" S", " E", " O"]) assert.ok(grid.labels.some(l => l.text.endsWith(suffix)));
  const sparse = draw({ ...chart, graticule: { stepsMinutes: [120], minSpacingPx: 64 } });
  assert.ok(sparse.paths[0].path.points.length < grid.paths[0].path.points.length);
  const land = draw({ ...chart, graticule: undefined, illustration: { ...chart.illustration, minWidthPx: 5 } });
  assert.deepEqual(land.origins[1], { x: 120, y: 80 });
  assert.equal(land.paths.length, 4);
  assert.equal(land.labels.length, 1);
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
