"use strict";

const assert = require("node:assert/strict");

const scenarioId = "battle-of-britain-1940";
const seats = Object.freeze(["raf", "lw"]);
const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const labelText = /^[^\s\p{C}](?:[^\p{C}]*[^\s\p{C}])?$/u;
const color = /^#[0-9a-f]{6}$/i;

function instances(deployment) {
  assert.ok(Array.isArray(deployment.aircraft) && Object.keys(deployment).every(field =>
    ["schemaVersion", "id", "aircraft", "unitOverrides"].includes(field)), "Expected an aircraft-only deployment");
  return deployment.aircraft;
}

// Accept a small, static SVG vocabulary. Keep only the geometry. Rebuild the
// image with the resolved counter ink, never forwarding Library markup.
function attributes(text, allowed) {
  const values = {};
  const pair = /\s+([\w-]+)\s*=\s*(["'])([^"'<>&]*)\2/y;
  const end = text.trimEnd().length;
  while (pair.lastIndex < end) {
    const match = pair.exec(text);
    assert.ok(match && allowed.includes(match[1]) && !Object.hasOwn(values, match[1]),
      "Unsupported silhouette attribute");
    values[match[1]] = match[3];
  }
  for (const field of ["fill", "stroke"]) {
    if (values[field] !== undefined) assert.match(values[field], /^(?:#[\da-f]{3}|#[\da-f]{6}|none|currentColor)$/i);
  }
  return values;
}

function geometry(svg) {
  assert.ok(svg.length <= 65536, "Oversized silhouette");
  const document = /^<svg(\s[^<>]*)>([\s\S]*)<\/svg>$/.exec(svg.trim());
  assert.ok(document, "Expected a static SVG silhouette");
  const root = attributes(document[1], ["xmlns", "width", "height", "viewBox", "role", "fill"]);
  assert.equal(root.xmlns, "http://www.w3.org/2000/svg");
  const box = root.viewBox.trim().split(/[\s,]+/).map(Number);
  assert.ok(box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0, "Invalid viewBox");
  const body = document[2].trim().replace(/^<title>[^<>&]*<\/title>\s*/, "");
  const paths = [];
  const path = /<path(\s[^<>]*?)\/>\s*/y;
  while (path.lastIndex < body.length) {
    const match = path.exec(body);
    assert.ok(match, "Expected static silhouette paths");
    const attrs = attributes(match[1], ["d", "fill", "fill-rule", "stroke", "stroke-width"]);
    const { d, "fill-rule": rule = "nonzero" } = attrs;
    assert.match(d, /^[Mm]\s*[-+.\d][MmZzLlHhVvCcSsQqTtAaEe\d.,+\s-]+$/, "Invalid path data");
    assert.ok(["evenodd", "nonzero"].includes(rule), "Invalid fill rule");
    paths.push({ d: d.replace(/\s+/g, " "), rule });
  }
  assert.ok(paths.length, "Empty silhouette");
  return { viewBox: box.join(" "), paths };
}

function loadArtwork(types, read) {
  return Object.fromEntries(types.map(({ id, silhouette }) => {
    assert.match(silhouette, /^units\/air\/(?:[a-z0-9-]+\/)*[a-z0-9-]+\.svg$/, "Invalid air silhouette reference");
    return [id, geometry(read(silhouette))];
  }));
}

function image({ viewBox, paths }, ink) {
  const body = paths.map(({ d, rule }) => '<path fill-rule="' + rule + '" d="' + d + '"/>').join("");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + viewBox + '" fill="' + ink + '">' + body + '</svg>';
  return "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64");
}

function locations(entries, base) {
  assert.ok(Array.isArray(entries) && entries.length >= 2, "Expected distinct bases and sectors");
  const ids = new Set();
  return entries.map(({ id, label, lat, lon, side }) => {
    assert.match(id, identifier);
    assert.ok(!ids.has(id), "Duplicate location");
    ids.add(id);
    assert.match(label, labelText);
    assert.ok(Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180,
      "Invalid coordinates");
    if (!base) return { id, label, lat, lon };
    assert.ok(seats.includes(side), "Invalid base side");
    return { id, label, side, lat, lon };
  });
}

function validateDefinition({ manifest, deployment, map, objectives, balance, units, elements, counters, artwork }) {
  assert.ok(manifest.id === scenarioId && manifest.ruleset === "air.sector" && manifest.rulesVersion === 1,
    "Unsupported historical air scenario or ruleset");
  assert.deepEqual(manifest.modes, ["local"], "Expected local mode only");
  const { rounds } = objectives;
  const { pointsPerRound } = balance;
  assert.ok(Number.isSafeInteger(rounds) && rounds > 0 && rounds <= 100, "Invalid round count");
  assert.ok(Number.isSafeInteger(pointsPerRound) && pointsPerRound > 0 &&
    Number.isSafeInteger(rounds * pointsPerRound), "Invalid scoring");

  const bases = locations(map.bases, true);
  const sectors = locations(map.sectors, false);
  const seen = new Set();
  const groups = instances(deployment).map(({ id, typeId, side, base, historical }) => {
    assert.match(id, identifier);
    assert.ok(!seen.has(id) && elements.get(scenarioId + ".instance." + id) === typeId, "Invalid group reference");
    seen.add(id);
    assert.ok(bases.some(entry => entry.id === base && entry.side === side), "Invalid group base");
    const type = units[typeId];
    assert.equal(type?.kind, "aircraft", "Expected an aircraft type");
    assert.match(type.key, identifier);
    assert.match(type.label, labelText);
    const { capabilities } = type;
    assert.ok(Array.isArray(capabilities) ? capabilities.includes("commit") : capabilities?.commit === true,
      "Missing commit capability");
    const counter = counters.get(id);
    assert.ok(historical && counter && counter.typeId === typeId && counter.key === type.key &&
      counter.origin === base && counter.affiliation === historical.affiliation &&
      counter.designation === historical.designation &&
      (historical.profileId === undefined || historical.profileId === counter.profile.id), "Invalid counter reference");
    const { face, ink } = counter.profile;
    assert.match(face, color);
    assert.match(ink, color);
    return { id, typeId, side, base, designation: counter.designation, label: type.label,
      face, ink, silhouette: image(artwork[typeId], ink) };
  });
  assert.ok(seats.every(seat => groups.some(group => group.side === seat)), "Missing group for seat");
  return { bases, sectors, units: groups };
}

module.exports = { scenarioId, seats, instances, overrideFields: new Set(), loadArtwork, validateDefinition };
