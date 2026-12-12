"use strict";

// One process per checkpoint. Only the test supervisor sees both projections.
const fs = require("node:fs");
const { openPaperRoom } = require("./room.cjs");

const { directory, id, create, step } = JSON.parse(fs.readFileSync(0, "utf8"));
const room = openPaperRoom(directory, id, { create });
function snapshot() {
  const read = player => ({ current: room.current(player), frames: room.replay(player) });
  return { ada: read("ada"), bea: read("bea") };
}

const before = snapshot();
if (step) {
  if (step.order) room.order(step.time, step.player, step.order);
  else room.confirmAssignment(step.time, step.from, step.assignmentId);
}
if (create || step) room.save();
process.stdout.write(JSON.stringify({ before, after: snapshot() }));
