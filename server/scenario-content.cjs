"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

// Default for existing single-scenario callers. A content adapter supplies the
// deployment layout, configurable fields and rendering assets, never file paths to open directly.
function loadScenario(library, id, content = require("./adapters/midway-1942/content.cjs")) {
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
  assert.ok(Number.isSafeInteger(manifest.version) && manifest.version > 0, "Invalid scenario version");
  assert.match(manifest.ruleset, identifier, "Invalid ruleset");
  assert.ok(Number.isSafeInteger(manifest.rulesVersion) && manifest.rulesVersion > 0, "Invalid rules version");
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

  const elements = new Map();
  for (const entry of content.instances(deployment)) {
    const traceId = id + ".instance." + entry.id;
    register(traceId);
    assert.ok(registry.has(entry.typeId), "Unknown unit ID: " + entry.typeId);
    elements.set(traceId, entry.typeId);
  }
  const usedTypes = new Set(elements.values());
  const overrides = deployment.unitOverrides ?? {};
  for (const [typeId, fields] of Object.entries(overrides)) {
    assert.ok(usedTypes.has(typeId), "Override for unknown scenario unit: " + typeId);
    for (const [field, value] of Object.entries(fields)) {
      assert.ok(content.overrideFields.has(field) && Object.hasOwn(registry.get(typeId), field) &&
        Number.isFinite(value) && value >= 0, "Invalid unit override: " + typeId + "." + field);
    }
  }

  const artwork = content.loadArtwork([...usedTypes].map(typeId => registry.get(typeId)), read);
  const units = Object.fromEntries([...usedTypes].map(typeId => {
    const { silhouette, id: libraryId, schemaVersion, ...unit } = registry.get(typeId);
    return [libraryId, { ...unit, ...overrides[typeId] }];
  }));
  return { manifest, deployment, balance, map, objectives, units, artwork, elements };
}

module.exports = { loadScenario };
