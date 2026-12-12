"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { runInNewContext } = require("node:vm");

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
const map = { dimensions, anchor };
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

test("the Midway chart is opt-in by room scenario and draws against the current camera", () => {
  assert.equal(MidwayChart.create("another-scenario"), null);
  assert.equal(MidwayChart.create(undefined, map), null);
  const chart = MidwayChart.create("midway-1942", map);
  const { ctx, calls } = context(400, 290);
  const viewport = EskivoskiInterface.createMapViewport(ctx.canvas, dimensions);
  const overview = viewport.projection();
  chart.paint(ctx, overview, "es");
  assert.equal(calls.paths.length, 1);
  assert(close(calls.paths[0].width * overview.scale, .75));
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
});
