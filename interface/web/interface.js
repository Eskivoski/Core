"use strict";

// Map viewport and distance measurement from the consolidated IC 004 interface.
const EskivoskiInterface = (() => {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function createMapViewport(canvas, size, { maxZoom = 5 * Math.exp(.18 * 3) } = {}) {
    const camera = { zoom: 1, x: 0, y: 0 };
    const mapSize = { left: -8, right: size.width + 8, top: -7, bottom: size.height + 7 };

    function fitMapScale() {
      return Math.min((canvas.width - 24) / (mapSize.right - mapSize.left),
        (canvas.height - 16) / (mapSize.bottom - mapSize.top));
    }

    function cameraBounds(scale) {
      return {
        x: Math.max(0, (size.width - canvas.width / scale) / 2),
        y: Math.max(0, (size.height - canvas.height / scale) / 2)
      };
    }

    function projection() {
      const width = canvas.width, height = canvas.height;
      const scale = fitMapScale() * camera.zoom;
      const x = width / 2 + (camera.x - size.width / 2) * scale;
      const y = height / 2 + (camera.y - size.height / 2) * scale;
      return { scale, x, y, to: p => ({ x: x + p.x * scale, y: y + p.y * scale }) };
    }

    function syncCanvasSize() {
      const width = canvas.clientWidth || canvas.width;
      const height = canvas.clientHeight || canvas.height;
      if (width !== canvas.width) canvas.width = width;
      if (height !== canvas.height) canvas.height = height;
    }

    function cursorPosition(event) {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
    }

    function mapPosition(p) {
      const t = projection();
      return { x: (p.x - t.x) / t.scale, y: (p.y - t.y) / t.scale };
    }

    function zoomAt(factor, cursor, resetZoom, renderMap) {
      const zoom = Math.max(1, Math.min(maxZoom, camera.zoom * factor));
      if (zoom === camera.zoom) return;
      if (zoom === 1) {
        resetZoom();
        return;
      }
      const anchor = mapPosition(cursor);
      const scale = fitMapScale() * zoom;
      camera.zoom = zoom;
      camera.x = size.width / 2 - anchor.x + (cursor.x - canvas.width / 2) / scale;
      camera.y = size.height / 2 - anchor.y + (cursor.y - canvas.height / 2) / scale;
      // Preserve the anchor even when the map has to extend into the margins.
      renderMap();
    }



    function zoomWithWheel(event, resetZoom, renderMap) {
      event.preventDefault();
      syncCanvasSize();
      const factor = Math.exp(-event.deltaY * (event.deltaMode ? .045 : .0018));
      zoomAt(factor, cursorPosition(event), resetZoom, renderMap);
    }

    function zoomWithButton(factor, resetZoom, renderMap) {
      syncCanvasSize();
      zoomAt(factor, { x: canvas.width / 2, y: canvas.height / 2 }, resetZoom, renderMap);
    }

    function panTo(pan, cursor) {
      const scale = projection().scale;
      const x = pan.x + (cursor.x - pan.start.x) / scale;
      const y = pan.y + (cursor.y - pan.start.y) / scale;
      const bounds = cameraBounds(scale);
      // Allow an existing margin to shrink smoothly after a cursor-anchored zoom.
      camera.x = Math.max(Math.min(-bounds.x, camera.x), Math.min(Math.max(bounds.x, camera.x), x));
      camera.y = Math.max(Math.min(-bounds.y, camera.y), Math.min(Math.max(bounds.y, camera.y), y));
      // Re-anchor on the edge so reversing the drag moves the map immediately.
      if (camera.x !== x || camera.y !== y) {
        pan.start = cursor;
        pan.x = camera.x;
        pan.y = camera.y;
      }
    }

    function reset() {
      Object.assign(camera, { zoom: 1, x: 0, y: 0 });
    }

    return { camera, reset, cameraBounds, projection, syncCanvasSize, cursorPosition, mapPosition, zoomWithWheel, zoomWithButton, panTo };
  }

  function paintMeasure(measure, t, { line, caption, label, language }) {
    if (!measure) return;
    const [start, end] = measure;
    line(measure, t, "#704725", true);
    const mid = t.to({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
    const amount = new Intl.NumberFormat(language, { maximumFractionDigits: 1, minimumFractionDigits: 1 })
      .format(distance(start, end));
    caption(label(amount), { x: mid.x + 6, y: mid.y - 8 }, "#704725", 13);
  }

  return { createMapViewport, paintMeasure };
})();

// Midway's optional presentation layer. The common viewport still owns the
// screen transform and the game still owns all positions and distances.
const MidwayChart = (() => {
  const radians = Math.PI / 180;
  const lat0 = 28.2 * radians;
  const lon0 = (-177 - 23 / 60) * radians;
  const sinLat0 = Math.sin(lat0);
  const cosLat0 = Math.cos(lat0);
  const radius = 3440.065;
  const steps = [5, 10, 15, 30, 60, 120];
  const ocean = "#bddbea";

  // Library/scenarios/midway-1942/cartography: schematic local outlines in NM.
  // No coastline is implied by the overview's point symbol.
  const outlines = [
    { fill: "#d6e8df", stroke: "#719798", points: [[-3.1,-.9],[-2.7,-2],[-1.8,-2.8],[-.2,-3.1],[1.3,-2.8],[2.5,-2.1],[3.1,-.9],[3.3,.5],[2.8,1.8],[1.7,2.4],[.4,2.3],[-1.2,2.2],[-2.6,1.6],[-3.1,.6]] },
    { fill: "#c2dfe8", stroke: "#84a6a8", points: [[-2.65,-.7],[-2.3,-1.7],[-1.4,-2.4],[-.2,-2.65],[1.15,-2.4],[2.2,-1.75],[2.75,-.7],[2.85,.45],[2.35,1.65],[1.5,1.95],[.4,1.7],[-.9,1.85],[-2.25,1.3],[-2.7,.3]] },
    { fill: "#d6ddb0", stroke: "#718676", points: [[-1.6,.65],[-1.17,.57],[-.85,.77],[-.82,1.15],[-1.1,1.63],[-1.48,1.5],[-1.69,1.12]] },
    { fill: "#d6ddb0", stroke: "#718676", points: [[.52,1.48],[.94,1.06],[1.38,1.19],[1.28,1.66],[.9,1.78]] }
  ];

  function project(anchor, latitude, longitude) {
    const lat = latitude * radians;
    const delta = longitude * radians - lon0;
    const sinLat = Math.sin(lat);
    const cosLat = Math.cos(lat);
    const cosine = sinLat0 * sinLat + cosLat0 * cosLat * Math.cos(delta);
    const angle = Math.acos(Math.max(-1, Math.min(1, cosine)));
    const scale = angle < 1e-10 ? radius : radius * angle / Math.sin(angle);
    return {
      x: anchor.x + scale * cosLat * Math.sin(delta),
      y: anchor.y - scale * (cosLat0 * sinLat - sinLat0 * cosLat * Math.cos(delta))
    };
  }

  function makeOutline(points) {
    const path = new Path2D();
    const start = points[0], end = points.at(-1);
    path.moveTo((start[0] + end[0]) / 2, (start[1] + end[1]) / 2);
    points.forEach(([x, y], i) => {
      const [nextX, nextY] = points[(i + 1) % points.length];
      path.quadraticCurveTo(x, y, (x + nextX) / 2, (y + nextY) / 2);
    });
    path.closePath();
    return path;
  }

  function makeGrid(anchor, step) {
    const lines = [];
    const path = new Path2D();
    for (const [axis, min, max, from, to] of [["lat", 24, 32, -183, -172], ["lon", -183, -172, 24, 32]]) {
      for (let minutes = Math.ceil(min * 60 / step) * step; minutes <= max * 60; minutes += step) {
        const degrees = minutes / 60;
        const points = [];
        for (let value = from; value <= to; value += .125) {
          const p = axis === "lat" ? project(anchor, degrees, value) : project(anchor, value, degrees);
          points.push(p);
          if (value === from) path.moveTo(p.x, p.y);
          else path.lineTo(p.x, p.y);
        }
        lines.push({ axis, minutes, points });
      }
    }
    return { lines, path };
  }

  function crossing(t, points, coordinate, edge) {
    const other = coordinate === "x" ? "y" : "x";
    const limit = (edge - t[coordinate]) / t.scale;
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i];
      if (a[coordinate] === b[coordinate] || (a[coordinate] - limit) * (b[coordinate] - limit) > 0) continue;
      const fraction = (limit - a[coordinate]) / (b[coordinate] - a[coordinate]);
      return t[other] + (a[other] + (b[other] - a[other]) * fraction) * t.scale;
    }
    return NaN;
  }

  function coordinateLabel(axis, minutes, language) {
    const lon = ((minutes + 32400) % 21600) - 10800;
    const value = Math.abs(axis === "lat" ? minutes : lon);
    const remainder = value % 60;
    const hemisphere = axis === "lat" ? "N" : lon < 0 ? (language === "es" ? "O" : "W") : "E";
    return Math.floor(value / 60) + "°" + (remainder ? String(remainder).padStart(2, "0") + "′" : "") + " " + hemisphere;
  }

  function paintCoordinates(ctx, t, lines, bounds, language, canvasHeight) {
    const { left, right, top, bottom } = bounds;
    ctx.font = "11px Arial";
    ctx.fillStyle = "#365666";
    ctx.strokeStyle = ocean;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    for (const { axis, minutes, points } of lines) {
      const latitude = axis === "lat";
      const x = latitude ? left + 6 : crossing(t, points, "y", top);
      const y = latitude ? crossing(t, points, "x", left) - 3 : top + 14;
      if (!(x >= left + 4 && x <= right - 4 && y >= top + 14 && y <= bottom - 4)) continue;
      const label = coordinateLabel(axis, minutes, language);
      const labelWidth = ctx.measureText(label).width;
      const start = latitude ? x : x - labelWidth / 2;
      if (start < left + 4 || start + labelWidth > right - 4) continue;
      // Keep screen-space furniture clear when the chart reaches the viewport edges.
      if ((start < 50 && y < 54) || (latitude && x < 120 && y > canvasHeight - 38)) continue;
      ctx.textAlign = latitude ? "left" : "center";
      ctx.strokeText(label, x, y);
      ctx.fillText(label, x, y);
    }
  }

  function create(scenarioId, map) {
    if (scenarioId !== "midway-1942") return null;
    const { dimensions, anchor } = map;
    const grids = new Map();
    const atoll = outlines.map(outline => ({ ...outline, path: makeOutline(outline.points) }));

    function paint(ctx, t, language) {
      const { width, height } = ctx.canvas;
      const right = t.x + dimensions.width * t.scale;
      const bottom = t.y + dimensions.height * t.scale;
      const bounds = { left: Math.max(0, t.x), right: Math.min(width, right),
        top: Math.max(0, t.y), bottom: Math.min(height, bottom) };
      if (bounds.left >= bounds.right || bounds.top >= bounds.bottom) return;
      const milesPerMinute = radius * radians * cosLat0 / 60;
      const step = steps.find(value => value * milesPerMinute * t.scale >= 64) ?? steps.at(-1);
      const detail = t.scale * 6.4 >= 30;
      if (!grids.has(step)) grids.set(step, makeGrid(anchor, step));
      const grid = grids.get(step);
      ctx.save();
      ctx.beginPath();
      ctx.rect(t.x, t.y, right - t.x, bottom - t.y);
      ctx.clip();
      ctx.fillStyle = ocean;
      ctx.fillRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.scale(t.scale, t.scale);
      ctx.strokeStyle = "rgba(54, 100, 125, .32)";
      ctx.lineWidth = .75 / t.scale;
      ctx.stroke(grid.path);
      if (detail) {
        ctx.translate(anchor.x, anchor.y);
        ctx.lineWidth = 1 / t.scale;
        for (const { path, fill, stroke } of atoll) {
          ctx.fillStyle = fill;
          ctx.strokeStyle = stroke;
          ctx.fill(path);
          ctx.stroke(path);
        }
      }
      ctx.restore();
      paintCoordinates(ctx, t, grid.lines, bounds, language, height);
      const p = t.to(anchor);
      const offset = detail ? 3.1 * t.scale + 5 : 7;
      ctx.font = "bold 14px Arial";
      ctx.textAlign = "left";
      ctx.lineWidth = 3.5;
      ctx.fillStyle = "#634a2e";
      ctx.strokeText("Midway", p.x + 9, p.y - offset);
      ctx.fillText("Midway", p.x + 9, p.y - offset);
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = "#8eaab7";
      ctx.strokeRect(t.x, t.y, right - t.x, bottom - t.y);
      ctx.restore();
    }

    return { paint };
  }

  return { create };
})();
