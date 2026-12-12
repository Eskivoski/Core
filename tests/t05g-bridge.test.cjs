"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { supervise } = require("./fixtures/t05f/supervisor.cjs");
const { renderer } = require("./fixtures/t05g/bridge.cjs");

test("T05G matches the recovered family, rules, formats and definition together", async t => {
  const { naval, circuit, blair, restart } = await supervise(t);
  await restart();
  for (const [room, expected, other] of [[naval, "roster", circuit], [circuit, "circuit", naval]]) {
    const view = await blair.open(room);
    assert.equal(renderer(view), expected);
    for (const scenario of [{ version: 2 }, { rulesVersion: 2 },
      { id: other.metadata.scenario.id }, { ruleset: other.metadata.scenario.ruleset }]) {
      assert.equal(renderer({ ...view, scenario: { ...view.scenario, ...scenario } }), null);
    }
    for (const definition of [{ schemaVersion: 2 }, { sha256: "0".repeat(64) }, other.metadata.definition]) {
      assert.equal(renderer({ ...view, definition: { ...view.definition, ...definition } }), null);
    }
    assert.equal(renderer({ ...view, saveVersion: 2 }), null);
    assert.equal(renderer({ ...view, historyVersion: 2 }), null);
  }
});
