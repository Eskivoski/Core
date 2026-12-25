"use strict";

// Map viewport and distance measurement from the consolidated IC 004 interface.
const EskivoskiInterface = (() => {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function createMapViewport(canvas, size, { maxZoom = 8.58 } = {}) {
    const camera = { zoom: 1, x: 0, y: 0 };
    const levels = Array.from({ length: 9 }, (_, i) => maxZoom ** (i / 8));
    let wheelDelta = 0, lastWheelTime = 0;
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

    function zoomAt(zoom, cursor, resetZoom, renderMap) {
      if (zoom === camera.zoom) return false;
      if (zoom === 1) {
        resetZoom();
        return true;
      }
      const anchor = mapPosition(cursor);
      const scale = fitMapScale() * zoom;
      camera.zoom = zoom;
      camera.x = size.width / 2 - anchor.x + (cursor.x - canvas.width / 2) / scale;
      camera.y = size.height / 2 - anchor.y + (cursor.y - canvas.height / 2) / scale;
      // Preserve the anchor even when the map has to extend into the margins.
      renderMap();
      return true;
    }

    function nextZoom(direction) {
      return direction > 0
        ? levels.find(level => level > camera.zoom) ?? camera.zoom
        : levels.findLast(level => level < camera.zoom) ?? camera.zoom;
    }

    function zoomWithWheel(event, resetZoom, renderMap) {
      if (event.ctrlKey || event.metaKey) {
        wheelDelta = 0;
        return false;
      }
      event.preventDefault();
      const { deltaMode, deltaY, timeStamp } = event;
      if (!Number.isFinite(deltaY) || !deltaY) return false;
      // One line, page or normal wheel tick advances at most one stop.
      // Accumulate smaller movements only within a single direction and burst.
      const step = 60;
      const delta = deltaMode === 1 || deltaMode === 2 ? deltaY * step : deltaY;
      if (timeStamp - lastWheelTime > 200 || wheelDelta * delta < 0) wheelDelta = 0;
      lastWheelTime = timeStamp;
      wheelDelta += delta;
      if (Math.abs(wheelDelta) < step) return false;
      wheelDelta = Math.abs(delta) >= step ? 0 : wheelDelta - Math.sign(delta) * step;
      syncCanvasSize();
      return zoomAt(nextZoom(-deltaY), cursorPosition(event), resetZoom, renderMap);
    }

    function zoomByStep(direction, resetZoom, renderMap) {
      zoomAtCenter(nextZoom(direction), resetZoom, renderMap);
    }

    function zoomWithButton(factor, resetZoom, renderMap) {
      zoomAtCenter(Math.max(1, Math.min(maxZoom, camera.zoom * factor)), resetZoom, renderMap);
    }

    function zoomAtCenter(zoom, resetZoom, renderMap) {
      wheelDelta = 0;
      syncCanvasSize();
      zoomAt(zoom, { x: canvas.width / 2, y: canvas.height / 2 }, resetZoom, renderMap);
    }

    function moveCamera(x, y) {
      const bounds = cameraBounds(projection().scale);
      // Allow an existing margin to shrink smoothly after a cursor-anchored zoom.
      camera.x = Math.max(Math.min(-bounds.x, camera.x), Math.min(Math.max(bounds.x, camera.x), x));
      camera.y = Math.max(Math.min(-bounds.y, camera.y), Math.min(Math.max(bounds.y, camera.y), y));
    }

    function panTo(pan, cursor) {
      const scale = projection().scale;
      const x = pan.x + (cursor.x - pan.start.x) / scale;
      const y = pan.y + (cursor.y - pan.start.y) / scale;
      moveCamera(x, y);
      // Re-anchor on the edge so reversing the drag moves the map immediately.
      if (camera.x !== x || camera.y !== y) {
        pan.start = cursor;
        pan.x = camera.x;
        pan.y = camera.y;
      }
    }

    function reset() {
      wheelDelta = 0;
      Object.assign(camera, { zoom: 1, x: 0, y: 0 });
    }

    const zoomLevel = () => levels.findLastIndex(level => level <= camera.zoom) + 1;
    return { camera, zoomLevel, reset, cameraBounds, projection, syncCanvasSize, cursorPosition, mapPosition,
      zoomWithWheel, zoomByStep, zoomWithButton, panTo, moveCamera };
  }

  function mapScaleBar(projection) {
    const target = 93;
    const magnitude = 10 ** Math.floor(Math.log10(target / projection.scale));
    const distances = [1, 2, 5, 10].map(step => step * magnitude);
    const error = miles => Math.abs(miles * projection.scale - target);
    const miles = distances.reduce((best, next) => error(next) < error(best) ? next : best);
    return { miles, width: miles * projection.scale };
  }

  function mapSymbolMetrics({
    representation, level, legacyCounter = false,
    sizes: { icon = 20, counter = 46 } = {}
  }) {
    const legacyMode = legacyCounter ? "counter" : "icon";
    return {
      // The target measures visible ink on the longest side of the silhouette.
      silhouetteExtent: icon,
      tokenWidth: counter,
      modeFor: family => representation ? representation[family]?.[level - 1] ?? "icon" : legacyMode
    };
  }

  const defaultRadiusPercent = 45;

  // Each position may belong to one neighborhood only. The caller supplies
  // one visible side and family, in either world or screen coordinates.
  function visualNeighborhoods(units, radius) {
    const groups = [];
    const ids = [...units.keys()].sort();
    const neighbors = new Map(ids.map(id => [id, new Set()]));
    for (const [i, id] of ids.entries()) {
      for (const other of ids.slice(i + 1)) {
        if (distance(units.get(id), units.get(other)) <= radius) {
          neighbors.get(id).add(other);
          neighbors.get(other).add(id);
        }
      }
    }

    while (neighbors.size) {
      let centerId, nearest;
      // The map is in instance ID order, so equal counts keep the first ID.
      for (const [id, nearby] of neighbors) {
        if (!nearest || nearby.size > nearest.size) {
          centerId = id;
          nearest = nearby;
        }
      }
      const memberIds = [centerId, ...nearest].sort();
      groups.push({ centerId, memberIds });
      for (const id of memberIds) {
        for (const other of neighbors.get(id)) neighbors.get(other).delete(id);
        neighbors.delete(id);
      }
    }
    return groups;
  }

  function hoverContacts(markers, target, scaleBar, radiusPercent = defaultRadiusPercent) {
    // Work exclusively from painted sightings, never from the opposing roster.
    const contacts = new Map(markers.filter(m => m.symbol && m.bounds && m.enemy === target.enemy &&
      m.contactKind === target.contactKind).map(m => [m.id, m]));
    const positions = new Map([...contacts].map(([id, m]) => [id, m.p]));
    const groups = visualNeighborhoods(positions, scaleBar.width * radiusPercent / 100);
    const group = groups.find(g => g.memberIds.includes(target.id));
    return (group?.memberIds ?? []).map(id => contacts.get(id).symbol)
      .sort((a, b) => b.percent - a.percent);
  }

  // Partition the active Midway view in world coordinates before map layout.
  // Sightings may describe an estimate or a formation. Their markers stay
  // separate from identified units and never contribute to a unit count.
  function midwayVisualGroups(state, {
    projection, width, height, perspective = state.human,
    scaleBar = mapScaleBar(projection), radiusPercent = defaultRadiusPercent, representedIds = new Set(), navalOnly = false, airMarkers
  }) {
    const replay = Array.isArray(state.ships);
    if ((perspective !== "us" && perspective !== "jp" && !(replay && perspective === "all")) ||
        (!replay && perspective !== state.human)) return [];
    if (!Number.isFinite(radiusPercent) || radiusPercent < 0) throw new RangeError("Invalid group radius percentage");

    const radius = scaleBar.miles * radiusPercent / 100;
    const partitions = new Map();
    const seen = new Set();
    function add(unit, family, pos) {
      const { id, side } = unit;
      if ((side !== "us" && side !== "jp") || (perspective !== "all" && side !== perspective) ||
          typeof id !== "string" || !id || seen.has(id) || representedIds.has(id) ||
          !Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) return;
      const { x, y } = projection.to(pos);
      if (!(x >= 0 && x < width && y >= 0 && y < height)) return;

      seen.add(id);
      const key = side + ":" + family;
      const partition = partitions.get(key) ?? { side, family, units: new Map() };
      partition.units.set(id, pos);
      partitions.set(key, partition);
    }

    for (const ship of replay ? state.ships : Object.values(state.bases)) {
      if (!ship.island && ship.hp > 0) add(ship, "naval", ship.pos);
    }
    if (airMarkers) {
      // Use the plotted positions when the renderer supplies its visible flights.
      for (const { unit, position } of airMarkers) add(unit, "air", position);
    } else if (!navalOnly) for (const flight of Object.values(state.flights)) {
      if (flight.state === "air" && (perspective === "all" || flight.side === perspective)) {
        add(flight, "air", replay ? flight.pos : Midway.getPosition(flight));
      }
    }

    const groups = [];
    for (const key of [...partitions.keys()].sort()) {
      const { side, family, units } = partitions.get(key);
      for (const group of visualNeighborhoods(units, radius)) groups.push({ side, family, ...group });
    }
    return groups;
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

  return { createMapViewport, mapScaleBar, mapSymbolMetrics, midwayVisualGroups, hoverContacts, paintMeasure };
})();

// Optional, validated presentation layers from the room's map. The common
// viewport still owns the screen transform and the game owns all distances.
const MidwayChart = (() => {
  const radians = Math.PI / 180;
  const standard = {
    ocean: "#bddbea", grid: "rgba(54, 100, 125, .32)", frame: "#8eaab7", coordinate: "#365666", name: "#634a2e",
    reef: { fill: "#d6e8df", stroke: "#719798" },
    lagoon: { fill: "#c2dfe8", stroke: "#84a6a8" },
    land: { fill: "#d6ddb0", stroke: "#718676" }
  };
  const strong = {
    ocean: "#e1f1f8", grid: "rgba(34, 79, 99, .56)", frame: "#496978", coordinate: "#102d38", name: "#43290e",
    reef: { fill: "#d6e8df", stroke: "#375858" },
    lagoon: { fill: "#c2dfe8", stroke: "#365b5c" },
    land: { fill: "#d6ddb0", stroke: "#425645" }
  };

  // B01 shipped in Core before Library had chart data. This snapshot belongs
  // only to these two released definitions. Never borrow the active map or
  // write a default into the configuration hashed by T03.
  const b01Definitions = new Set([
    "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31", // db385da
    "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd"  // e908087
  ]);
  const b01 = {
    origin: { latitude: 28.2, longitude: -177 - 23 / 60 }, radius: 3440.065, label: "Midway",
    graticule: { stepsMinutes: [5, 10, 15, 30, 60, 120], minSpacingPx: 64 },
    illustration: { kind: "schematic", minWidthPx: 30, outlines: [
      { surface: "reef", points: [[-3.1,-0.9],[-2.7,-2],[-1.8,-2.8],[-0.2,-3.1],[1.3,-2.8],[2.5,-2.1],[3.1,-0.9],[3.3,0.5],[2.8,1.8],[1.7,2.4],[0.4,2.3],[-1.2,2.2],[-2.6,1.6],[-3.1,0.6]] },
      { surface: "lagoon", points: [[-2.65,-0.7],[-2.3,-1.7],[-1.4,-2.4],[-0.2,-2.65],[1.15,-2.4],[2.2,-1.75],[2.75,-0.7],[2.85,0.45],[2.35,1.65],[1.5,1.95],[0.4,1.7],[-0.9,1.85],[-2.25,1.3],[-2.7,0.3]] },
      { surface: "land", points: [[-1.6,0.65],[-1.17,0.57],[-0.85,0.77],[-0.82,1.15],[-1.1,1.63],[-1.48,1.5],[-1.69,1.12]] },
      { surface: "land", points: [[0.52,1.48],[0.94,1.06],[1.38,1.19],[1.28,1.66],[0.9,1.78]] }
    ] }
  };

  function previousChart(scenarioId) {
    // The configuration script runs after interface.js, before game.js.
    if (scenarioId !== "midway-1942" || typeof MidwayIdentity === "undefined") return null;
    const { scenario, definition } = MidwayIdentity;
    return scenario?.id === scenarioId && definition?.schemaVersion === 1 &&
      b01Definitions.has(definition.sha256) ? b01 : null;
  }

  function projection({ dimensions, anchor }, { origin, radius }) {
    const lat0 = origin.latitude * radians;
    const sinLat0 = Math.sin(lat0);
    const cosLat0 = Math.cos(lat0);
    function project(latitude, longitude) {
      const lat = latitude * radians;
      const delta = (longitude - origin.longitude) * radians;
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

    // The spherical cap through the farthest corner encloses the map.
    // Keep longitude continuous across ±180° until labelling the grid.
    const reach = Math.hypot(Math.max(anchor.x, dimensions.width - anchor.x),
      Math.max(anchor.y, dimensions.height - anchor.y)) / radius;
    const dLat = reach / radians;
    const dLon = Math.asin(Math.sin(reach) / cosLat0) / radians;
    const latitudes = [origin.latitude - dLat, origin.latitude + dLat];
    const longitudes = [origin.longitude - dLon, origin.longitude + dLon];
    return { project, latitudes, longitudes, milesPerMinute: radius * radians * cosLat0 / 60 };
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

  function makeGrid({ project, latitudes, longitudes }, step) {
    const lines = [];
    const path = new Path2D();
    const axes = [["lat", latitudes, longitudes], ["lon", longitudes, latitudes]];
    for (const [axis, [min, max], [from, to]] of axes) {
      // Sample at fixed eighth-degree intervals as in B01, independent of
      // the extent. Cover the last segment even at a fractional edge.
      const start = Math.floor(from * 8), end = Math.ceil(to * 8);
      for (let minutes = Math.ceil(min * 60 / step) * step; minutes <= max * 60; minutes += step) {
        const degrees = minutes / 60;
        const points = [];
        for (let i = start; i <= end; i++) {
          const value = i / 8;
          const p = axis === "lat" ? project(degrees, value) : project(value, degrees);
          points.push(p);
          if (i === start) path.moveTo(p.x, p.y);
          else path.lineTo(p.x, p.y);
        }
        const values = points.map(p => axis === "lat" ? p.y : p.x);
        lines.push({ axis, minutes, points, min: Math.min(...values), max: Math.max(...values) });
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
    const hemisphere = axis === "lat" ? (minutes < 0 ? "S" : "N") : lon < 0 ? (language === "es" ? "O" : "W") : "E";
    return Math.floor(value / 60) + "°" + (remainder ? String(remainder).padStart(2, "0") + "′" : "") + " " + hemisphere;
  }

  function paintCoordinates(ctx, t, lines, bounds, language, blocked, colors) {
    const { left, right, top, bottom } = bounds;
    const placed = [];
    ctx.font = "11px Arial";
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = colors.coordinate;
    ctx.strokeStyle = colors.ocean;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    for (const { axis, minutes, points, min, max } of lines) {
      const latitude = axis === "lat";
      const offset = latitude ? t.y : t.x;
      if (offset + max * t.scale < (latitude ? top : left) ||
          offset + min * t.scale > (latitude ? bottom : right)) continue;
      const label = coordinateLabel(axis, minutes, language);
      const halfWidth = latitude ? 0 : ctx.measureText(label).width / 2;
      // Recompute each crossing on the clipped curve. Opposite endpoints
      // need not share a screen coordinate, especially after a pan.
      // Move whole-degree labels farther along their grid line when their
      // margins are occupied. Keep the usual edge positions first.
      const span = latitude ? right - left : bottom - top;
      const maxInset = minutes % 60 === 0 ? Math.max(48, span / 2 - 16) : 48;
      const lanes = 2 * (Math.floor(maxInset / 6) + 1);
      for (let lane = 0; lane < lanes; lane++) {
        const inset = Math.floor(lane / 2) * 6;
        const far = lane % 2 !== 0;
        const edgeX = far ? right - inset : left + inset;
        const edgeY = far ? bottom - inset : top + inset;
        const x = latitude ? edgeX + (far ? -6 : 6) : crossing(t, points, "y", edgeY);
        const y = latitude ? crossing(t, points, "x", edgeX) : edgeY;
        if (!(x > left + halfWidth && x < right - halfWidth && y >= top && y <= bottom)) continue;
        // A short whole-degree longitude can also sit immediately beside
        // its meridian. Keep longer minute labels centered on the line.
        const offsets = latitude ? [[0, -3], [0, 12], [0, 16]] : [[0, far ? -6 : 14]];
        if (!latitude && minutes % 60 === 0) offsets.push([4, offsets[0][1]], [-4, offsets[0][1]]);
        const drawn = offsets.some(([dx, dy]) => {
          ctx.textAlign = latitude ? (far ? "right" : "left") : dx === 0 ? "center" : dx > 0 ? "left" : "right";
          const box = textBox(ctx, label, x + dx, y + dy);
          if (box.x < left + 1 || box.y < top + 1 || box.x + box.width > right - 1 ||
              box.y + box.height > bottom - 1 || blocked(box) ||
              placed.some(b => box.x < b.x + b.width + 2 && b.x < box.x + box.width + 2 &&
                box.y < b.y + b.height + 2 && b.y < box.y + box.height + 2)) return false;
          placed.push(box);
          ctx.strokeText(label, x + dx, y + dy);
          ctx.fillText(label, x + dx, y + dy);
          return true;
        });
        if (drawn) break;
      }
    }
    return placed;
  }

  // TextMetrics accounts for alignment and baseline. Include the round halo.
  function textBox(ctx, label, x, y) {
    const m = ctx.measureText(label);
    const halo = ctx.lineWidth / 2;
    return { x: x - m.actualBoundingBoxLeft - halo, y: y - m.actualBoundingBoxAscent - halo,
      width: m.actualBoundingBoxLeft + m.actualBoundingBoxRight + 2 * halo,
      height: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + 2 * halo };
  }

  function nameStyle(ctx, centered, colors = standard) {
    ctx.font = "bold 14px Arial";
    ctx.textAlign = centered ? "center" : "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = colors.ocean;
    ctx.fillStyle = colors.name;
  }

  function clippedBox(bounds, box) {
    const left = Math.max(bounds.left, box.x);
    const right = Math.min(bounds.right, box.x + box.width);
    const top = Math.max(bounds.top, box.y);
    const bottom = Math.min(bounds.bottom, box.y + box.height);
    if (left >= right || top >= bottom) return null;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  function create(scenarioId, map) {
    if (!scenarioId || !map) return null;
    const chart = Object.hasOwn(map, "chart") ? map.chart : previousChart(scenarioId);
    if (!chart) return null;
    const { dimensions, anchor } = map;
    const { graticule, illustration, label } = chart;
    const geo = projection(map, chart);
    const grids = new Map();
    function gridAt(scale) {
      if (!graticule) return null;
      const { stepsMinutes, minSpacingPx } = graticule;
      const step = stepsMinutes.find(n => n * geo.milesPerMinute * scale >= minSpacingPx) ?? stepsMinutes.at(-1);
      if (!grids.has(step)) grids.set(step, makeGrid(geo, step));
      return grids.get(step);
    }

    const outlines = illustration?.outlines ?? [];
    const shapes = outlines.map(({ surface, points }) => ({ surface, path: makeOutline(points) }));
    const points = outlines.flatMap(outline => outline.points);
    const xs = points.map(([x]) => x);
    const span = illustration ? Math.max(...xs) - Math.min(...xs) : 0;
    const ys = points.map(([, y]) => y);
    const top = Math.min(0, ...ys), south = Math.max(0, ...ys);
    const west = Math.min(0, ...xs), east = Math.max(0, ...xs);

    function fitName(box, bounds, p, scale, accepts) {
      const { width, height } = box;
      const fits = b => b.x >= bounds.left + 1 && b.y >= bounds.top + 1 &&
        b.x + width <= bounds.right - 1 && b.y + height <= bounds.bottom - 1 && accepts(b);
      if (fits(box)) return box;
      const left = p.x + west * scale, right = p.x + east * scale;
      const above = p.y + top * scale, below = p.y + south * scale;
      if (right < bounds.left || left > bounds.right || below < bounds.top || above > bounds.bottom) return null;

      // Slide above or below the illustration first, then try either side.
      // Move only the baseline, keeping the projected anchor and scale fixed.
      const x = Math.max(bounds.left + 4, Math.min(box.x, bounds.right - width - 4));
      const y = Math.max(bounds.top + 4, Math.min(p.y - height / 2, bounds.bottom - height - 4));
      return [
        { x, y: box.y },
        { x, y: above - height - 8 },
        { x, y: below + 8 },
        { x: left - width - 8, y },
        { x: right + 8, y }
      ].map(pos => ({ ...pos, width, height })).find(fits) ?? null;
    }

    function prepare(ctx, t, language, acceptsName) {
      const { width, height } = ctx.canvas;
      const right = t.x + dimensions.width * t.scale;
      const bottom = t.y + dimensions.height * t.scale;
      const bounds = { left: Math.max(0, t.x), right: Math.min(width, right),
        top: Math.max(0, t.y), bottom: Math.min(height, bottom) };
      if (bounds.left >= bounds.right || bounds.top >= bounds.bottom) return null;
      const detail = illustration && t.scale * span >= illustration.minWidthPx;
      const p = t.to(anchor);
      const compact = !detail && dimensions.width * t.scale < 280 && p.y + 40 <= bounds.bottom;
      const x = compact ? p.x : p.x + 9;
      const y = p.y + (compact ? 36 : detail ? top * t.scale - 5 : -7);
      ctx.save();
      nameStyle(ctx, compact);
      const ink = textBox(ctx, label, x, y);
      ctx.restore();
      // Standalone paint reports clipped ink. Interactive layout requires a
      // complete label, including its halo, or reserves no space for it.
      const nameBox = acceptsName ? fitName(ink, bounds, p, detail ? t.scale : 0, acceptsName) : clippedBox(bounds, ink);
      const name = { x, y, compact, nameBox };
      if (acceptsName && nameBox) {
        name.x += nameBox.x - ink.x;
        name.y += nameBox.y - ink.y;
      }
      return { nameBox, draw: (blocked, highContrast) =>
        draw(ctx, t, language, bounds, detail, name, blocked, highContrast ? strong : standard) };
    }

    function draw(ctx, t, language, bounds, detail, name, blocked, colors) {
      const grid = gridAt(t.scale);
      const w = dimensions.width * t.scale, h = dimensions.height * t.scale;
      ctx.save();
      ctx.beginPath();
      ctx.rect(t.x, t.y, w, h);
      ctx.clip();
      ctx.fillStyle = colors.ocean;
      ctx.fillRect(bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.scale(t.scale, t.scale);
      if (grid) {
        ctx.strokeStyle = colors.grid;
        ctx.lineWidth = .75 / t.scale;
        ctx.stroke(grid.path);
      }
      if (detail) {
        ctx.translate(anchor.x, anchor.y);
        ctx.lineWidth = 1 / t.scale;
        for (const { path, surface } of shapes) {
          ctx.fillStyle = colors[surface].fill;
          ctx.strokeStyle = colors[surface].stroke;
          ctx.fill(path);
          ctx.stroke(path);
        }
      }
      ctx.restore();
      const coordinates = grid ? paintCoordinates(ctx, t, grid.lines, bounds, language, blocked, colors) : [];
      if (name.nameBox) {
        nameStyle(ctx, name.compact, colors);
        ctx.strokeText(label, name.x, name.y);
        ctx.fillText(label, name.x, name.y);
      }
      ctx.restore();
      ctx.save();
      ctx.strokeStyle = colors.frame;
      ctx.strokeRect(t.x, t.y, w, h);
      ctx.restore();
      return coordinates;
    }

    function paint(ctx, t, language) {
      const layer = prepare(ctx, t, language);
      layer?.draw(() => false);
      return layer?.nameBox ?? null;
    }

    return { paint, prepare };
  }

  return { create };
})();
