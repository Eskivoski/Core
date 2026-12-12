"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { deserialize, serialize } = require("node:v8");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");

const [file, saves, midwayId, circuitId] = process.argv.slice(2);
const catalog = createCatalog({ file, basePath: "/pilot" }, { enableTestCircuit: true });
const filename = id => path.join(saves, id + ".bin");
function resume(id) {
  const room = deserialize(fs.readFileSync(filename(id)));
  catalog.recover(room, id);
  return room;
}

const demo = resume(midwayId);
const circuit = resume(circuitId);
const midway = catalog.context(demo);
const flight = catalog.context(circuit);
assert.equal(midway, catalog.main.current);
assert.equal(flight.route, catalog.resolve("/circuit/").route);
assert.notEqual(flight, flight.route.current);
assert.deepEqual(flight.format.metadata.scenario, flight.route.current.format.metadata.scenario);
assert.notDeepEqual(flight.format.metadata.definition, flight.route.current.format.metadata.definition);
const active = flight.route.current.engine;
assert.deepEqual(active.project(active.create(), "luna").route, ["arco", "nube"]);
assert.deepEqual(flight.engine.project(circuit, "luna").route, ["nube", "arco"]);
const time = demo.state.time;
const frames = structuredClone(demo.history);
assert.ok(frames[0].ships.length);
flight.engine.act(circuit, "luna", { action: "advance", target: "arco" });
midway.engine.tick(demo.state);
flight.engine.act(circuit, "sol", { action: "advance", target: "nube" });
assert.ok(demo.state.time > time);
assert.deepEqual(demo.history, frames);
fs.writeFileSync(filename(circuitId), serialize(circuit));
