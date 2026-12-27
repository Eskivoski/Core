"use strict";

const assert = require("node:assert/strict");

const sides = Object.freeze(["jp", "us"]);
const overrideFields = new Set(["speed", "sea", "air", "fuel", "service"]);
const instances = deployment => [...deployment.surface, ...deployment.groups];

// Scenario and rules revisions advance independently. The 5/4 drafts belong
// to their original packages. Reserve 6/5 for changed outcomes, with no reader
// or writer until its simulation and resolved definition have been reviewed.
const revisions = new Map([[1, 1], [2, 1], [3, 2], [4, 3]]);
const ruleVersions = new Set(revisions.values());

function supportsRuleset(ruleset, rulesVersion) {
  return ruleset === "aeronaval.midway" && ruleVersions.has(rulesVersion);
}

function supportsRules({ id, version, ruleset, rulesVersion }) {
  // Designer variants have their own scenario numbering.
  return supportsRuleset(ruleset, rulesVersion) && (id !== "midway-1942" || revisions.get(version) === rulesVersion);
}

function validateIdentity(manifest) {
  const { id, version, ruleset, rulesVersion } = manifest;
  assert.ok(supportsRules(manifest),
    "Unsupported ruleset or version: " + ruleset + " v" + rulesVersion + " for " + id + " v" + version);
}

function normalizeBalance(balance) {
  const minutes = balance.contactMemoryMinutes;
  if (minutes === undefined) return;
  assert.ok(minutes && Object.getPrototypeOf(minutes) === Object.prototype, "Invalid contactMemoryMinutes");
  for (const [family, value] of Object.entries(minutes)) {
    assert.ok(["air", "naval"].includes(family) && Number.isSafeInteger(value) && value > 0,
      "Invalid contactMemoryMinutes." + family);
    // Explicit legacy defaults must resolve to the original save definition.
    if (value === 30) delete minutes[family];
  }
  if (!Object.keys(minutes).length) delete balance.contactMemoryMinutes;
}

function loadArtwork(types, read) {
  function art(file) {
    const shape = read(file).match(/<path\b[^>]*\bd="([Mm][0-9A-Za-z.,\s-]+)"/)?.[1];
    assert.ok(shape, "Missing canvas-compatible SVG path: " + file);
    return shape;
  }
  const artwork = {};
  try {
    artwork.carrier = art("units/naval/silhouettes/carrier.svg");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    artwork.carrier = art("assets/midway/carrier.svg");
  }
  for (const unit of types) {
    artwork[unit.kind === "island" ? "island" : unit.key] = art(unit.silhouette);
  }
  return artwork;
}

function validateDefinition(scenario) {
  validateIdentity(scenario.manifest);
  validateLayout(scenario);
}

function validateLayout({ manifest, map, objectives }) {
  const { modes } = manifest;
  assert.ok(Array.isArray(modes) && modes.includes("demo") && new Set(modes).size === modes.length &&
    modes.every(mode => ["demo", "ai", "pvp"].includes(mode)), "Invalid scenario modes");
  assert.ok([objectives.fullMinutes, objectives.demoMinutes].every(n => Number.isInteger(n) && n > 0) &&
    objectives.demoMinutes <= objectives.fullMinutes, "Invalid scenario time limits");
  assert.equal(objectives.airfieldVictoryTarget, "midway", "Midway airfield victory target must be 'midway'");
  const dimensions = [map.width, map.height];
  assert.ok(dimensions.every(n => Number.isFinite(n) && n > 0), "Invalid map dimensions");
  assert.ok([map.anchor.x, map.anchor.y].every((n, i) => Number.isFinite(n) && n >= 0 && n <= dimensions[i]),
    "Invalid map anchor");
  assert.deepEqual(Object.keys(map.zones).sort(), sides, "Invalid Midway deployment sides");
  for (const zone of Object.values(map.zones)) {
    assert.ok([zone.axisDegrees, zone.halfDegrees, zone.inner, zone.outer].every(Number.isFinite) &&
      zone.halfDegrees > 0 && zone.halfDegrees <= 180 && zone.inner >= 0 && zone.outer > zone.inner,
    "Invalid deployment zone");
  }
}

module.exports = { sides, instances, overrideFields, loadArtwork, validateDefinition, validateLayout, normalizeBalance,
  validateIdentity, supportsRules, supportsRuleset };
