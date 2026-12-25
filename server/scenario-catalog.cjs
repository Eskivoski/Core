"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { loadScenarioWithAdapter } = require("./scenario-content.cjs");
const { selectAdapter } = require("./scenario-adapters.cjs");
const { createRoomFormat, unversioned } = require("./room-format.cjs");

const midway = "midway-1942";
const reserved = new Set(["api", "partida", "demo", "login", "web"]);

// Only operator-supplied paths enter the loader. A route selects the current
// release for creation. Existing rooms are indexed by their T03 fingerprint.
function createCatalog({ file, library, singleId = midway, basePath = "", pairedEdition },
  { enableTestCircuit, enableHistoricalPilot } = {}) {
  const choose = identity => selectAdapter(identity, { enableTestCircuit, enableHistoricalPilot });
  const entry = { id: singleId, launchBase: "./" };
  if (pairedEdition !== undefined) {
    assert.ok(!file && singleId === midway && ["E01", "E02"].includes(pairedEdition), "Invalid paired catalog");
    const other = pairedEdition === "E01" ? "E02" : "E01";
    entry.previousLibraries = [path.resolve(library, "../../" + other + "/Library")];
  }
  const entries = file ? JSON.parse(fs.readFileSync(file, "utf8")) : [entry];
  assert.ok(Array.isArray(entries) && entries.length, "Empty scenario catalog");
  const routes = new Map();
  const byId = new Map();
  const revisions = new Map();
  let legacy;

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
      const { restore, ...simulation } = adapter.createSimulation(scenario);
      const format = createRoomFormat(scenario, restore);
      const fingerprint = format.metadata.definition.sha256;
      assert.ok(!revisions.has(fingerprint), "Duplicate scenario definition");
      const context = { route, scenario, format, ...simulation };
      revisions.set(fingerprint, context);
      route.current ??= context;
      if (!legacy && id === midway && adapter.supportsLegacy?.(scenario)) legacy = context;
    }
  }
  const main = routes.get("");
  assert.ok(main, "Missing account base");
  if (pairedEdition !== undefined) {
    const expected = {
      E01: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
      E02: "05b47d1c5059c42a3fa93cc8c4bf6150ed12390839a848dab39a89937f9d6dbd"
    };
    assert.ok(Object.values(expected).every(key => revisions.has(key)) &&
      main.current === revisions.get(expected[pairedEdition]), "Unexpected paired definitions");
  }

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

  return { main, resolve, recover, context: room => revisions.get(room.definition.sha256),
    bases: Object.fromEntries([...byId].map(([id, route]) => [id, route.base])) };
}

module.exports = { createCatalog };
