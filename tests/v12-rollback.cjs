"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { verifiedExport } = require("./v06-copies.cjs");
const { air } = require("./v06-pilot.cjs");
const { rehearse } = require("./v06-rollback.cjs");

function select(t, key, historical) {
  const source = verifiedExport(key);
  assert.equal(Object.hasOwn(source.scenarios, air), historical, key + " has the wrong pilot role");
  const commits = ["Core", "Website", "Library"].map(name => name + " " + source.repositories[name].commit);
  t.diagnostic(key + " verified " + source.fileCount + " files: " + commits.join(", "));
  return source;
}

function recheck(t, key, source) {
  assert.deepEqual(verifiedExport(key), source);
  t.diagnostic(key + " verified again: " + source.manifest);
}

test("V12 recovers an active Midway game, circuit and pending air choice across verified exports", async t => {
  const previous = select(t, "V12_PREVIOUS", false);
  const candidate = select(t, "V12_CANDIDATE", true);
  try {
    await rehearse(t, previous, candidate, { inPlay: true });
  } finally {
    // Check both even on failure. A failed after hook would skip later cleanup.
    try {
      recheck(t, "V12_PREVIOUS", previous);
    } finally {
      recheck(t, "V12_CANDIDATE", candidate);
    }
  }
});
