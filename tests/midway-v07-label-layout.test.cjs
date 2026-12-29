"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");

test("meeting captions stay inside the chart and avoid badges with bounded work", async t => {
  const { meetingLabelBox, meetingLabelObstacles } = await import("../interface/web/v07/chart.js");
  const intersects = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w &&
    a.y < b.y + b.h && b.y < a.y + a.h;
  const badge = { x: 65, y: 80, w: 26, h: 26 };
  for (const mark of [{ x: 80, y: 90 }, { x: 0, y: 0 }, { x: 213, y: 275 }]) {
    const rings = meetingLabelObstacles([mark], 5);
    const box = meetingLabelBox(mark, 80, 17, 214, 275, [badge, ...rings]);
    assert.ok(box);
    assert.ok(box.x >= 2 && box.y >= 2 && box.x + box.w <= 212 && box.y + box.h <= 273);
    assert.ok(!intersects(box, badge));
    assert.ok(!intersects(box, rings[0]), "caption overlaps rendezvous ring");
  }
  const marks = [{ x: 300, y: 200 }, { x: 350, y: 200 }, { x: 0, y: 0 }, { x: 599, y: 399 }];
  const rings = meetingLabelObstacles(marks, Math.max(5, 3.5 * 4));
  const occupied = [...rings];
  for (const mark of marks) {
    const box = meetingLabelBox(mark, 76, 17, 600, 400, occupied);
    assert.ok(box, "expected a visible caption near " + JSON.stringify(mark));
    assert.ok(occupied.every(other => !intersects(box, other)), "caption overlaps a ring or caption");
    assert.ok(box.x >= 2 && box.y >= 2 && box.x + box.w <= 598 && box.y + box.h <= 398);
    occupied.push(box);
  }
  assert.equal(meetingLabelBox({ x: 5, y: 5 }, 220, 17, 214, 275, []), null);
  assert.equal(meetingLabelBox({ x: 5, y: 5 }, 80, 17, 214, 275,
    [{ x: 0, y: 0, w: 214, h: 275 }]), null);
  let reads = 0;
  const obstacles = Array.from({ length: 1000 }, (_, i) => ({
    get x() { reads++; return 10000 + i; }, y: 10000, w: 10, h: 10
  }));
  const start = performance.now();
  assert.ok(meetingLabelBox({ x: 100, y: 100 }, 80, 17, 214, 275, obstacles));
  const elapsed = performance.now() - start;
  // Twelve columns by twelve rows, each inspecting at most every obstacle.
  assert.ok(reads <= 144 * obstacles.length * 2, String(reads));
  t.diagnostic(`1000 off-chart obstacles: ${reads} x-coordinate reads, ${elapsed.toFixed(2)} ms`);
});
