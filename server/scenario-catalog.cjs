"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadScenarioWithAdapter, freezeData } = require("./scenario-content.cjs");
const { selectAdapter } = require("./scenario-adapters.cjs");
const { createRoomFormat, unversioned } = require("./room-format.cjs");
const organization = require("./rooms/midway-organization.cjs");
const { assetDirectory, loadReferenceAssets } = require("./midway-v07-assets.cjs");

const midway = "midway-1942";
const reserved = new Set(["api", "partida", "demo", "login", "web"]);

// Only operator-supplied paths enter the loader. A route selects the current
// release for creation. Existing rooms are indexed by their T03 fingerprint.
function createCatalog({ file, library, singleId = midway, basePath = "" },
  { enableTestCircuit, enableHistoricalPilot, enableMidwayV07Assets, enableMidwayV07Rules = false } = {}) {
  assert.equal(typeof enableMidwayV07Rules, "boolean", "Invalid Midway rules option");
  const choose = identity => selectAdapter(identity, { enableTestCircuit, enableHistoricalPilot });
  const entries = file ? JSON.parse(fs.readFileSync(file, "utf8")) : [{ id: singleId, launchBase: "./" }];
  assert.ok(Array.isArray(entries) && entries.length, "Empty scenario catalog");
  const routes = new Map();
  const byId = new Map();
  const revisions = new Map();
  let legacy;

  function register(route, { scenario, restore, ...simulation }) {
    const format = createRoomFormat(scenario, restore);
    const fingerprint = format.metadata.definition.sha256;
    assert.ok(!revisions.has(fingerprint), "Duplicate scenario definition");
    const context = Object.freeze({ route, scenario, format, ...simulation });
    revisions.set(fingerprint, context);
    return context;
  }

  for (const { id, launchBase, libraryDir = library, previousLibraries = [] } of entries) {
    assert.ok(typeof launchBase === "string" && (launchBase === "./" || /^[a-zA-Z0-9_-]+\/$/.test(launchBase)),
      "Invalid scenario launchBase");
    const segment = launchBase === "./" ? "" : launchBase.slice(0, -1);
    assert.ok(!reserved.has(segment) && !routes.has(segment) && !byId.has(id), "Reserved or duplicate scenario route");
    if (file) assert.equal(!segment, id === midway, "Keep Midway at the account base");
    assert.ok(Array.isArray(previousLibraries), "Invalid previousLibraries");
    const route = { id, base: basePath + (segment ? "/" + segment : "") };
    routes.set(segment, route);
    byId.set(id, route);

    for (const root of [libraryDir, ...previousLibraries]) {
      const directory = file ? path.resolve(path.dirname(file), root) : root;
      const { scenario, adapter } = loadScenarioWithAdapter(directory, id, choose);
      // Old save definitions predate palettes. Only inherit this route's presentation.
      if (!scenario.colors && route.current?.scenario.colors) scenario.colors = route.current.scenario.colors;
      if (id === midway) freezeData(scenario);
      const { restore, ...simulation } = adapter.createSimulation(scenario);
      if (id === midway) {
        // The adapter derives these tables from the same data. The engine
        // itself retains its normal instrumentation hooks.
        const { TYPES, MAP, ZONES } = simulation.engine;
        for (const table of [TYPES, MAP, ZONES]) freezeData(table);
      }
      const context = register(route, { scenario, restore, ...simulation });
      if (!route.current) {
        // Keep the original root reachable by its own digest. The operator
        // selects creation once, never via a request or a saved header.
        route.current = id === midway && enableMidwayV07Rules
          ? register(route, adapter.createV07Simulation(directory, context.format.metadata.definition))
          : context;
        if (id === midway && enableMidwayV07Assets) {
          route.referenceAssets = loadReferenceAssets(name =>
            fs.readFileSync(path.join(directory, assetDirectory, name)));
        }
      }
      if (!legacy && id === midway && adapter.supportsLegacy?.(scenario)) legacy = context;
    }
    Object.freeze(route);
  }
  const main = routes.get("");
  assert.ok(main, "Missing account base");
  if (enableMidwayV07Rules) assert.equal(main.id, midway, "Midway v.07 requires the Midway root");

  function resolve(pathname) {
    const first = pathname.split("/", 2)[1];
    const route = routes.get(first) ?? main;
    return { route, path: route === main ? pathname : pathname.slice(first.length + 1) };
  }

  function recover(room, id) {
    // No implicit upgrade for partially versioned files. Even an exact
    // fingerprint must pass the complete header, state and history checks.
    const old = room && unversioned(room);
    const context = old ? legacy : revisions.get(room?.definition?.sha256);
    if (!context) {
      if (old) throw new Error("Unversioned room requires the original IC 004 Midway definition");
      throw new Error("Incompatible definition: " + JSON.stringify(room?.definition));
    }
    context.format.recover(room, id);
  }

  function context(room) {
    const candidate = revisions.get(room?.definition?.sha256);
    if (!candidate) return;
    if (Object.hasOwn(room, "organization")) {
      if (candidate.route.id !== midway || room.organization !== true ||
          !candidate.format.matches(room, organization.versions)) return;
    } else if (!candidate.format.matches(room)) return;
    return candidate;
  }

  // An inventory can check a digest without obtaining a room reader.
  function definitionInfo(sha256) {
    const revision = revisions.get(sha256);
    if (revision) return { id: revision.route.id, current: revision.route.current === revision, legacy: revision === legacy };
  }

  return { main, resolve, recover, context, definitionInfo,
    bases: Object.fromEntries([...byId].map(([id, route]) => [id, route.base])) };
}

module.exports = { createCatalog };
