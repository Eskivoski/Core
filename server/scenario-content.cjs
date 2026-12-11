"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const overrideFields = new Set(["speed", "sea", "air", "fuel", "service"]);
const profilePath = "units/visual-profiles.json";
const counterColor = /^#[0-9a-f]{6}$/i;
const counterLabel = /^[^\s\p{C}](?:[^\p{C}]{0,22}[^\s\p{C}])?$/u;

function loadScenario(library, id) {
  assert.match(id, identifier);
  const root = fs.realpathSync(library);
  const scenarioDirectory = "scenarios/" + id + "/";
  function read(relative) {
    const file = fs.realpathSync(path.resolve(root, relative));
    const localPath = path.relative(root, file);
    assert.ok(!path.isAbsolute(localPath) && !localPath.startsWith(".." + path.sep),
      "Library reference leaves the content directory");
    return fs.readFileSync(file, "utf8");
  }
  const parse = file => JSON.parse(read(file));
  const manifest = parse(scenarioDirectory + "scenario.json");
  assert.equal(manifest.id, id);
  assert.equal(manifest.schemaVersion, 1);
  assert.ok(Number.isInteger(manifest.version) && manifest.version > 0, "Invalid scenario version");
  const contentIds = new Set([id]);
  function register(contentId) {
    assert.match(contentId, identifier);
    assert.ok(!contentIds.has(contentId), "Duplicate content ID: " + contentId);
    contentIds.add(contentId);
  }
  function loadAsset(reference) {
    register(reference.id);
    assert.ok(reference.id.startsWith(id + ".") && /^(?:[a-z0-9-]+\/)*[a-z0-9-]+\.json$/.test(reference.file),
      "Invalid scenario data reference: " + reference.id);
    const asset = parse(scenarioDirectory + reference.file);
    assert.equal(asset.schemaVersion, 1, "Unsupported data schema: " + reference.id);
    assert.equal(asset.id, reference.id, "Data ID does not match manifest");
    return asset;
  }
  const deployment = loadAsset(manifest.deployment);
  const balance = loadAsset(manifest.balance);
  const map = loadAsset(manifest.map);
  const objectives = loadAsset(manifest.objectives);
  assert.ok([objectives.fullMinutes, objectives.demoMinutes].every(n => Number.isInteger(n) && n > 0) &&
    objectives.demoMinutes <= objectives.fullMinutes, "Invalid scenario time limits");
  assert.ok(deployment.surface.some(entry => entry.id === objectives.airfieldVictoryTarget &&
    entry.side === "us" && entry.fixed), "Unknown victory objective target");
  const dimensions = [map.width, map.height];
  assert.ok(dimensions.every(n => Number.isFinite(n) && n > 0), "Invalid map dimensions");
  assert.ok([map.anchor.x, map.anchor.y].every((n, i) => Number.isFinite(n) && n >= 0 && n <= dimensions[i]),
    "Invalid map anchor");
  for (const zone of Object.values(map.zones)) {
    assert.ok([zone.axisDegrees, zone.halfDegrees, zone.inner, zone.outer].every(Number.isFinite) &&
      zone.halfDegrees > 0 && zone.halfDegrees <= 180 && zone.inner >= 0 && zone.outer > zone.inner,
    "Invalid deployment zone");
  }
  assert.deepEqual(Object.keys(map.zones).sort(), ["jp", "us"]);

  const registry = new Map();
  for (const category of fs.readdirSync(path.join(root, "units"), { withFileTypes: true })) {
    if (!category.isDirectory()) continue;
    const directory = "units/" + category.name + "/";
    for (const filename of fs.readdirSync(path.join(root, directory)).sort()) {
      if (!filename.endsWith(".json")) continue;
      const unit = parse(directory + filename);
      register(unit.id);
      assert.equal(unit.schemaVersion, 1, "Unsupported unit schema: " + unit.id);
      registry.set(unit.id, unit);
    }
  }

  // Profiles live beside the unit directories and have their own schema.
  const visual = fs.existsSync(path.join(root, profilePath)) ? parse(profilePath) : null;
  const profiles = new Map();
  const defaults = new Map();
  if (visual) {
    assert.equal(visual.schemaVersion, 1, "Unsupported visual profile schema");
    for (const [profileId, { face, ink }] of Object.entries(visual.profiles)) {
      assert.match(profileId, identifier);
      assert.match(face, counterColor, "Invalid counter face color: " + profileId);
      assert.match(ink, counterColor, "Invalid counter ink color: " + profileId);
      profiles.set(profileId, { id: profileId, face, ink });
    }
    for (const [affiliation, profileId] of Object.entries(visual.defaults)) {
      assert.match(affiliation, identifier);
      assert.ok(profiles.has(profileId), "Unknown default visual profile: " + profileId);
      defaults.set(affiliation, profileId);
    }
  }

  const elements = new Map();
  const counters = new Map();
  for (const entry of [...deployment.surface, ...deployment.groups]) {
    assert.match(entry.id, identifier);
    const traceId = id + ".instance." + entry.id;
    register(traceId);
    assert.ok(registry.has(entry.typeId), "Unknown unit ID: " + entry.typeId);
    elements.set(traceId, entry.typeId);
    if (entry.historical !== undefined) {
      const { affiliation, designation, formation, profileId = defaults.get(affiliation) } = entry.historical;
      assert.ok(defaults.has(affiliation), "Unknown counter affiliation: " + affiliation);
      assert.ok(profiles.has(profileId), "Unknown visual profile: " + profileId);
      assert.match(designation, counterLabel, "Invalid historical designation: " + entry.id);
      if (formation !== undefined) {
        assert.ok(!entry.base, "An aircraft group takes its assignment from its base: " + entry.id);
        assert.match(formation, counterLabel, "Invalid historical formation: " + entry.id);
      }
      counters.set(entry.id, { typeId: entry.typeId, key: registry.get(entry.typeId).key,
        origin: entry.base, affiliation, designation, formation, profile: profiles.get(profileId) });
    }
  }
  const usedTypes = new Set(elements.values());
  const overrides = deployment.unitOverrides ?? {};
  for (const [typeId, fields] of Object.entries(overrides)) {
    assert.ok(usedTypes.has(typeId), "Override for unknown scenario unit: " + typeId);
    for (const [field, value] of Object.entries(fields)) {
      assert.ok(overrideFields.has(field) && Object.hasOwn(registry.get(typeId), field) &&
        Number.isFinite(value) && value >= 0, "Invalid unit override: " + typeId + "." + field);
    }
  }

  function art(file) {
    const shape = read(file).match(/<path\b[^>]*\bd="([Mm][0-9A-Za-z.,\s-]+)"/)?.[1];
    assert.ok(shape, "Missing canvas-compatible SVG path: " + file);
    return shape;
  }
  const carrierSilhouette = "units/naval/silhouettes/carrier.svg";
  const artwork = { carrier: art(fs.existsSync(path.join(root, carrierSilhouette))
    ? carrierSilhouette : "assets/midway/carrier.svg") };
  const units = Object.fromEntries([...usedTypes].map(typeId => {
    const { silhouette, id: libraryId, schemaVersion, ...unit } = registry.get(typeId);
    artwork[unit.kind === "island" ? "island" : unit.key] = art(silhouette);
    return [libraryId, { ...unit, ...overrides[typeId] }];
  }));
  return { manifest, deployment, balance, map, objectives, units, artwork, elements, counters };
}

module.exports = { loadScenario };
