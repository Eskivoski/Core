"use strict";

// Explicit comparison with the audited Coordination object. Never serve the
// prototype or depend on a working tree's HTML and line-ending settings.
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { runInNewContext } = require("node:vm");

const blob = "5a5550ce98019eaea69ff3766c5f40f0a3d224cb";
const bytes = execFileSync("git", ["cat-file", "blob", blob], {
  cwd: process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"),
  windowsHide: true, maxBuffer: 2_000_000
});
assert.equal(createHash("sha256").update(bytes).digest("hex"),
  "b90825ee459c4700ff94dc88df5039971958e470b73d593941449aed515b9fb9");
const source = bytes.toString("utf8").split("<script>")[3].split("</script>")[0];
// Expose the prototype's own unmodified calculations in the isolated test only.
const flight = source.replace("return { FIGHTER_AMMO,",
  "return { element, waveAA, flightPlan, distanceTrip, attackTrip, interceptTrip, FIGHTER_AMMO,");
module.exports = runInNewContext(flight + "\nMidway", { structuredClone, INTERNAL_REPLAY: true });
