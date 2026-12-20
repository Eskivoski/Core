"use strict";

const assert = require("node:assert/strict");
const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;

function entries(value = {}) {
  assert.ok(value && typeof value === "object" && !Array.isArray(value), "Invalid role mapping");
  return Object.entries(value);
}

function resolveRoles(catalog, scenario, scenarioId, instances, registry) {
  const resolved = new Map();
  if (catalog === undefined) {
    assert.equal(scenario, undefined, "Scenario role overrides require the Library role catalog");
    return resolved;
  }
  assert.equal(catalog?.schemaVersion, 1, "Unsupported Library role schema");
  const families = new Map(entries(catalog.families ?? null));
  for (const [family, roles] of families) {
    assert.ok(identifier.test(family) && Array.isArray(roles) && roles.length &&
      new Set(roles).size === roles.length && roles.every(role => typeof role === "string" && identifier.test(role)),
    "Invalid role family: " + family);
  }
  const models = new Map();

  function apply(base, override, id) {
    assert.ok(override && typeof override === "object" && !Array.isArray(override), "Invalid role definition: " + id);
    const { roles = base.roles, primaryRole = base.primaryRole } = override;
    const { family } = base;
    const allowed = families.get(family);
    assert.ok(Array.isArray(allowed) && Array.isArray(roles) &&
      new Set(roles).size === roles.length &&
      roles.every(role => typeof role === "string" && allowed.includes(role)) &&
      roles.includes(primaryRole), "Invalid roles or primary role: " + id);
    return { family, roles, primaryRole };
  }

  for (const [id, model] of entries(catalog.models ?? null)) {
    assert.ok(identifier.test(id) && typeof model?.family === "string", "Invalid role model: " + id);
    models.set(id, apply({ family: model.family }, model, id));
  }
  const aliases = new Map(entries(catalog.modelAliases));
  for (const [id, modelId] of aliases) {
    assert.ok(identifier.test(id) && !models.has(id) && models.has(modelId), "Invalid role alias: " + id);
  }
  const deployed = new Map(instances.map(entry => [entry.id, entry]));
  const canonicalId = typeId => aliases.get(typeId) ?? typeId;
  const scenarioModels = new Map();
  const overrides = new Map();
  if (scenario !== undefined) {
    assert.equal(scenario?.schemaVersion, 1, "Unsupported scenario role schema");
    assert.equal(scenario.scenarioId, scenarioId, "Scenario role ID does not match manifest");
    for (const [id, override] of entries(scenario.modelOverrides)) {
      assert.ok(models.has(id), "Unknown canonical role model: " + id);
      scenarioModels.set(id, apply(models.get(id), override, id));
    }
    for (const [id, override] of entries(scenario.instanceOverrides)) {
      assert.ok(deployed.has(id), "Unknown role instance: " + id);
      overrides.set(id, override);
    }
  }
  for (const { id, typeId, base: origin } of instances) {
    const modelId = canonicalId(typeId);
    const model = scenarioModels.get(modelId) ?? models.get(modelId);
    assert.ok(model || !overrides.has(id), "Role override has no catalog model: " + id);
    if (!model) continue;
    const classification = overrides.has(id) ? apply(model, overrides.get(id), id) : model;
    resolved.set(id, { classification, key: registry.get(typeId).key, origin });
  }
  return resolved;
}

module.exports = { resolveRoles };
