"use strict";

const assert = require("node:assert/strict");

function withoutReadTime(view) {
  // Historical Core versions do not expose a play session.
  if (!Object.hasOwn(view, "playSession")) return view;
  const { now, ...playSession } = view.playSession;
  assert.ok(Number.isFinite(now), "Expected a finite play session read time");
  return { ...view, playSession };
}

module.exports = { withoutReadTime };
