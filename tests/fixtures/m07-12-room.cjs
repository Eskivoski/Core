"use strict";

// Only the disposable loopback test process receives a 6/5 context.
// Reuse the production command, clock, projection and persistence paths.
const assert = require("node:assert/strict");
const { mock } = require("node:test");
const { createMapPreview } = require("../../server/adapters/midway-1942/simulation.cjs");
const { createRecovery } = require("../../server/adapters/midway-1942/recovery.cjs");
const { createRoomFormat } = require("../../server/room-format.cjs");
const { versions } = require("../../server/rooms/midway-organization.cjs");
const catalog = require("../../server/scenario-catalog.cjs");

assert.equal(process.env.HOST, "127.0.0.1");
const preview = createMapPreview(process.env.LIBRARY_DIR);
const { scenario, engine } = preview;
const format = createRoomFormat(scenario, createRecovery(scenario, engine));
const main = { id: scenario.manifest.id, base: "/pilot" };
if (process.env.MIDWAY_V07_REFERENCE_ASSETS === "1") {
  const { assetDirectory, loadReferenceAssets } = require("../../server/midway-v07-assets.cjs");
  const fs = require("node:fs"), path = require("node:path");
  main.referenceAssets = loadReferenceAssets(name =>
    fs.readFileSync(path.join(process.env.LIBRARY_DIR, assetDirectory, name)));
}
main.current = { ...preview, format, route: main };
mock.method(catalog, "createCatalog", () => ({
  main, bases: { [main.id]: main.base }, resolve: path => ({ route: main, path }),
  // Match the second header only for the isolated organized recovery rehearsal.
  context: room => format.matches(room, room.organization === true ? versions : undefined) && main.current,
  recover: format.recover
}));
const create = engine.create;
mock.method(engine, "create", options => {
  const s = create(options);
  s.randomState = 1642;
  // A radar contact for the US seat, independent of AI contact timing.
  if (!s.computerSide) s.bases.hiryu.pos = { x: 158, y: 140 };
  if (process.env.M07_RUNWAY === "1") Object.assign(s.bases.midway, { runways: [100, 0, 0], runwayRepairAt: 100 });
  return s;
});
process.env.M07_SERVER = require.resolve("../../server/server.cjs");
require(process.env.M07_TEST_CLOCK);
