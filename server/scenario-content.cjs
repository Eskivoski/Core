"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { validateChart } = require("./map-chart.cjs");
const { resolveRoles } = require("./scenario-roles.cjs");

const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const profilePath = "units/visual-profiles.json";
const navalPriorityPath = "units/naval-visual-priorities.json";
const counterColor = /^#[0-9a-f]{6}$/i;
const counterLabel = /^[^\s\p{C}](?:[^\p{C}]{0,22}[^\s\p{C}])?$/u;

function loadHistoricalInset(data, id, readImage) {
  const keys = ["schemaVersion", "scenarioId", "chartNumber", "chartYear", "battleYear", "boundaryYear", "sourceUrl"];
  assert.ok(data && Object.getPrototypeOf(data) === Object.prototype &&
    Object.keys(data).length === keys.length && keys.every(key => Object.hasOwn(data, key)),
    "Invalid historical inset fields");
  assert.equal(data.schemaVersion, 1, "Unsupported historical inset schema");
  assert.equal(data.scenarioId, id, "Historical inset scenario ID does not match manifest");
  const { chartNumber, chartYear, battleYear, boundaryYear, sourceUrl } = data;
  assert.match(chartNumber, /^[A-Za-z0-9][A-Za-z0-9 -]{0,23}$/, "Invalid historical chart number");
  assert.ok([chartYear, battleYear, boundaryYear].every(year => Number.isInteger(year) && year >= 1000 && year <= 9999),
    "Invalid historical inset year");
  const source = typeof sourceUrl === "string" && URL.parse(sourceUrl);
  assert.ok(source && source.protocol === "https:" && !source.username && !source.password && sourceUrl.length <= 2048,
    "Invalid historical inset source URL");
  const image = readImage();
  assert.ok(Buffer.byteLength(image) <= 32 * 1024 && /^<svg\b/.test(image), "Invalid historical inset image");
  return { chartNumber, chartYear, battleYear, boundaryYear, sourceUrl: source.href,
    image: "data:image/svg+xml;base64," + Buffer.from(image).toString("base64") };
}

function resolveMapRepresentation(data, id) {
  const record = value => value !== null && typeof value === "object" && !Array.isArray(value);
  assert.ok(record(data) && Object.keys(data).every(key =>
    ["schemaVersion", "scenarioId", "families", "symbolSizes"].includes(key)), "Invalid map representation");
  assert.equal(data.schemaVersion, 1, "Unsupported map representation schema");
  assert.equal(data.scenarioId, id, "Map representation scenario ID does not match manifest");
  assert.ok(record(data.families), "Invalid map representation families");
  if (data.symbolSizes !== undefined) {
    assert.ok(record(data.symbolSizes), "Invalid map symbol sizes");
    for (const [kind, pixels] of Object.entries(data.symbolSizes)) {
      assert.ok(["icon", "counter"].includes(kind) && Number.isFinite(pixels) && pixels > 0,
        "Invalid map symbol size: " + kind);
    }
  }
  return Object.fromEntries(Object.entries(data.families).map(([family, ranges]) => {
    assert.match(family, identifier, "Invalid map representation family");
    assert.ok(Array.isArray(ranges), "Invalid map representation ranges: " + family);
    const levels = Array(9).fill(null);
    for (const range of ranges) {
      assert.ok(record(range) && Object.keys(range).length === 3, "Invalid map representation range: " + family);
      const { from, through, mode } = range;
      assert.ok(Number.isInteger(from) && Number.isInteger(through) && from >= 1 && through <= 9 && from <= through,
        "Invalid map representation endpoints: " + family);
      assert.ok(mode === "icon" || mode === "counter", "Invalid map representation mode: " + family);
      for (let level = from - 1; level < through; level++) {
        assert.equal(levels[level], null, "Overlapping map representation ranges: " + family);
        levels[level] = mode;
      }
    }
    return [family, levels.map(mode => mode ?? "icon")];
  }));
}

function resolveNavalVisuals(catalog, surface, registry) {
  const visuals = new Map();
  if (catalog === undefined) return visuals;
  assert.equal(catalog.schemaVersion, 1, "Unsupported naval visual priority schema");
  const { order, models } = catalog;
  assert.ok(Array.isArray(order) && order.length > 0 && order.every(id => typeof id === "string" && identifier.test(id)) &&
    new Set(order).size === order.length, "Invalid naval visual priority order");
  assert.ok(models && Object.getPrototypeOf(models) === Object.prototype, "Invalid naval visual priority models");
  for (const [id, category] of Object.entries(models)) {
    assert.match(id, identifier);
    assert.ok(order.includes(category), "Unknown naval visual priority: " + id);
  }
  for (const { id, typeId } of surface) {
    const { kind, key } = registry.get(typeId);
    if (kind === "island" || kind === "submarine") continue;
    const priority = order.indexOf(Object.hasOwn(models, typeId) ? models[typeId] : kind);
    if (priority >= 0) visuals.set(id, { priority, key });
  }
  return visuals;
}

// Default for existing single-scenario callers. A content adapter supplies the
// deployment layout, configurable fields and rendering assets, never file paths to open directly.
function loadScenario(library, id, content = require("./adapters/midway-1942/content.cjs")) {
  return loadScenarioWithAdapter(library, id, () => ({ content })).scenario;
}

// Select against the same validated manifest that will be fingerprinted.
// The caller supplies code. The manifest supplies only the rules identity.
function loadScenarioWithAdapter(library, id, selectAdapter) {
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
  const optional = file => fs.lstatSync(path.join(root, file), { throwIfNoEntry: false }) ? parse(file) : undefined;
  const manifest = parse(scenarioDirectory + "scenario.json");
  assert.equal(manifest.id, id);
  assert.equal(manifest.schemaVersion, 1);
  assert.ok(Number.isSafeInteger(manifest.version) && manifest.version > 0, "Invalid scenario version");
  assert.match(manifest.ruleset, identifier, "Invalid ruleset");
  assert.ok(Number.isSafeInteger(manifest.rulesVersion) && manifest.rulesVersion > 0, "Invalid rules version");
  const adapter = selectAdapter({ id, ruleset: manifest.ruleset, rulesVersion: manifest.rulesVersion });
  const { content } = adapter;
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
  content.normalizeBalance?.(balance);
  const map = loadAsset(manifest.map);
  if (Object.hasOwn(map, "chart")) validateChart(map);
  const objectives = loadAsset(manifest.objectives);
  // This presentation resource belongs to the loaded catalog, independently
  // of the simulation definition used to look up saved games.
  const representation = optional(scenarioDirectory + "map-representation.json");
  const mapRepresentation = representation === undefined ? undefined : resolveMapRepresentation(representation, id);
  const inset = optional(scenarioDirectory + "historical-inset.json");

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
  const instances = content.instances(deployment);
  for (const entry of instances) {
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
      assert.ok(content.overrideFields.has(field) && Object.hasOwn(registry.get(typeId), field) &&
        Number.isFinite(value) && value >= 0, "Invalid unit override: " + typeId + "." + field);
    }
  }

  const artwork = content.loadArtwork([...usedTypes].map(typeId => registry.get(typeId)), read);
  const units = Object.fromEntries([...usedTypes].map(typeId => {
    const { silhouette, id: libraryId, schemaVersion, ...unit } = registry.get(typeId);
    return [libraryId, { ...unit, ...overrides[typeId] }];
  }));
  const roles = resolveRoles(optional("units/roles.json"),
    optional(scenarioDirectory + "deployment/roles.json"), id, instances, registry);
  const scenario = { manifest, deployment, balance, map, objectives, units, artwork, elements, counters, roles };
  if (Array.isArray(deployment.surface)) {
    scenario.navalVisuals = resolveNavalVisuals(optional(navalPriorityPath), deployment.surface, registry);
  }
  if (mapRepresentation !== undefined) scenario.mapRepresentation = mapRepresentation;
  if (representation?.symbolSizes) scenario.mapSymbolSizes = representation.symbolSizes;
  if (inset !== undefined) {
    scenario.historicalInset = loadHistoricalInset(inset, id, () => read(scenarioDirectory + "historical-inset.svg"));
  }
  return { scenario, adapter };
}

module.exports = { loadScenario, loadScenarioWithAdapter };
