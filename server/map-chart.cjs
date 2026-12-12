"use strict";

const assert = require("node:assert/strict");

// Every accepted field is public, including in the lobby preview. Reject extra
// keys at each level, even when they would have no effect on canvas.
function fields(value, allowed) {
  assert.ok(value && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).every(key => allowed.includes(key)), "Invalid chart fields");
}

const between = (n, min, max) => Number.isFinite(n) && n >= min && n <= max;
const list = (items, min, max) => Array.isArray(items) && between(items.length, min, max);

function validateChart({ chart, anchor, width, height }) {
  fields(chart, ["schemaVersion", "projection", "units", "radius", "origin", "label", "graticule", "illustration"]);
  const { schemaVersion, projection, units, radius, origin, label, graticule, illustration } = chart;
  assert.ok(schemaVersion === 1 && projection === "spherical-azimuthal-equidistant" &&
    units === "NM" && between(radius, 3400, 3500), "Invalid chart projection or units");
  fields(origin, ["latitude", "longitude"]);
  assert.ok(between(origin.latitude, -80, 80) && between(origin.longitude, -180, 180), "Invalid chart origin");
  assert.match(label, /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .’'()-]{0,39}$/u, "Invalid chart label");

  // A regional projection only. Bound grid construction and stay clear of
  // the poles even for an off-centre anchor.
  assert.ok([width, height].every(n => Number.isFinite(n) && n > 0) &&
    between(anchor?.x, 0, width) && between(anchor?.y, 0, height), "Invalid chart map dimensions or map anchor");
  const reach = Math.hypot(Math.max(anchor.x, width - anchor.x), Math.max(anchor.y, height - anchor.y));
  const degrees = reach / radius * 180 / Math.PI;
  assert.ok(degrees <= 10 && Math.abs(origin.latitude) + degrees <= 80, "Unsupported chart extent");

  assert.ok(graticule !== undefined || illustration !== undefined, "Missing chart layers");
  if (graticule !== undefined) {
    fields(graticule, ["stepsMinutes", "minSpacingPx"]);
    const { stepsMinutes, minSpacingPx } = graticule;
    assert.ok(between(minSpacingPx, 48, 256) && list(stepsMinutes, 1, 12) &&
      stepsMinutes.every((n, i) => Number.isInteger(n) && between(n, 5, 600) &&
        (!i || n > stepsMinutes[i - 1])), "Invalid chart graticule");
  }
  if (illustration !== undefined) {
    fields(illustration, ["kind", "minWidthPx", "outlines"]);
    const { kind, minWidthPx, outlines } = illustration;
    assert.ok(kind === "schematic" && between(minWidthPx, 1, 512) &&
      list(outlines, 1, 32), "Invalid chart illustration");
    for (const outline of outlines) {
      fields(outline, ["surface", "points"]);
      const { surface, points } = outline;
      assert.ok(["reef", "lagoon", "land"].includes(surface) && list(points, 3, 128) &&
        points.every(p => list(p, 2, 2) && between(p[0], -anchor.x, width - anchor.x) &&
          between(p[1], -anchor.y, height - anchor.y)), "Invalid chart outline");
      const twiceArea = points.reduce((sum, [x, y], i) => {
        const [u, v] = points[(i + 1) % points.length];
        return sum + x * v - y * u;
      }, 0);
      assert.ok(twiceArea !== 0, "Degenerate chart outline");
    }
  }
}

module.exports = { validateChart };
