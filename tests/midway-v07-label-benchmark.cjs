"use strict";
const { performance } = require("node:perf_hooks");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
async function main() {
  const { meetingLabelBox } = await import(pathToFileURL(path.resolve("interface/web/v07/chart.js")));
  function old(mark, w, h, width, height, obstacles) {
    const gap = 4, xs = [mark.x + 9, mark.x - w - 9], ys = [mark.y - h - 4, mark.y + 8];
    for (const box of obstacles) { xs.push(box.x - w - gap, box.x + box.w + gap); ys.push(box.y - h - gap, box.y + box.h + gap); }
    let best, cost = Infinity;
    for (const rawY of ys) for (const rawX of xs) {
      const x = Math.max(2, Math.min(width - w - 2, rawX)), y = Math.max(2, Math.min(height - h - 2, rawY));
      const box = { x, y, w, h };
      if (w + 4 > width || h + 4 > height || obstacles.some(b => box.x < b.x + b.w && b.x < box.x + box.w && box.y < b.y + b.h && b.y < box.y + box.h)) continue;
      const d = Math.hypot(x - mark.x, y - mark.y);
      if (d < cost) { best = box; cost = d; }
    }
    return best;
  }
  for (const [kind, n] of [["off-chart", 50], ["off-chart", 100], ["off-chart", 200], ["crowded", 200]]) {
    const obstacles = Array.from({ length: n }, (_, i) => kind === "crowded" ?
      ({ x: (i * 43) % 600, y: (i * 97) % 400, w: 26, h: 26 }) :
      ({ x: 10000 + i, y: 10000, w: 10, h: 10 }));
    const args = [{ x: 300, y: 200 }, 80, 17, 600, 400, obstacles];
    for (const [name, fn] of [["old", old], ["bounded", meetingLabelBox]]) {
      const start = performance.now(); fn(...args);
      console.log(kind, n, name, (performance.now() - start).toFixed(2), "ms");
    }
  }
}
main();
