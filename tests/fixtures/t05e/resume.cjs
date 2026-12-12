"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");
const { createRoomLifecycle } = require("../../../server/rooms/lifecycle.cjs");

const [file, directory] = process.argv.slice(2);
const { naval, circuit, us, luna, sol, pending } = JSON.parse(fs.readFileSync(0, "utf8"));
const catalog = createCatalog({ file }, { enableTestCircuit: true });
const rooms = createRoomLifecycle(catalog, directory);

for (const [view, current] of [
  [rooms.open(naval, us), catalog.main.current],
  [rooms.open(circuit, luna), catalog.resolve("/circuit/").route.current]
]) {
  assert.deepEqual(view.scenario, current.format.metadata.scenario);
  assert.notDeepEqual(view.definition, current.format.metadata.definition);
}
assert.equal(rooms.open(naval, us).game.time, 0.25);
const original = rooms.open(circuit, luna);
assert.deepEqual(original.game.route, ["nube", "arco"]);
assert.equal(original.game.history.length, 2);
assert.throws(() => rooms.open(circuit, us), { message: "Room unavailable" });
const waiting = rooms.open(circuit, sol);
assert.throws(() => rooms.submit(circuit, sol, { epoch: waiting.epoch, revision: 1, order: { action: "circle" } }),
  { message: "Command rejected" });
assert.throws(() => rooms.submit(circuit, luna, pending), { message: "Command rejected" });
rooms.submit(circuit, luna, { ...pending, epoch: original.epoch });

// The active Midway revision ends after one minute. The archived one must keep playing.
for (let i = 0; i < 3; i++) rooms.tick(naval);
const atOne = rooms.open(naval, us);
assert.equal(atOne.game.phase, "play");
assert.equal(atOne.game.time, 1);
const saved = path.join(directory, naval + ".bin");
const before = fs.readFileSync(saved);
const final = rooms.submit(circuit, sol, {
  epoch: waiting.epoch, revision: 1, order: { action: "advance", target: "nube" }
});
assert.equal(final.game.phase, "finished");
assert.deepEqual(fs.readFileSync(saved), before);
