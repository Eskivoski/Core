"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { library } = require("./scenario-fixture.cjs");
const { createSlot, limitBytes } = require("../scripts/a10c-replay-probe.cjs");
const { metrics } = require("../scripts/a10c-replay-study.cjs");

function fixture() {
  return {
    id: "room", version: 1, saveVersion: 1, historyVersion: 1,
    scenario: { id: "midway-1942", version: "1", ruleset: "rules", rulesVersion: "1" },
    definition: { schemaVersion: 1, sha256: "first" },
    players: { us: "host", jp: "guest" }, seats: { us: { hash: "a" }, jp: { hash: "b" } }
  };
}

test("A10C isolates recovered objects, room revisions, content, formats and recipients", () => {
  for (const change of [
    r => { r.id = "other"; }, r => { r.version++; }, r => { r.historyVersion++; }, r => { r.saveVersion++; },
    r => { r.definition.sha256 = "second"; }, r => { r.scenario.version = "2"; }, r => { r.scenario.id = "new"; },
    r => { r.scenario.rulesVersion = "2"; }, r => { r.players.us = "other"; }, r => { r.seats.us.hash = "new"; }
  ]) {
    const room = fixture();
    const slot = createSlot();
    slot.lookup(room, "us").store("original");
    assert.equal(slot.lookup(room, "us").body.toString(), "original");
    change(room);
    assert.equal(slot.lookup(room, "us").body, undefined);
    assert.equal(slot.bytes, 0);
  }
  const room = fixture();
  const slot = createSlot();
  slot.lookup(room, "us").store("original");
  assert.equal(slot.lookup(structuredClone(room), "us").body, undefined);
  slot.lookup(room, "us").store("host");
  slot.lookup(room, "jp").store("guest");
  assert.equal(slot.lookup(room, "jp").body.toString(), "guest");
  assert.equal(slot.lookup(room, "us").body, undefined);
});

test("A10C bounds one retained body by UTF-8 bytes and bypasses larger bodies", () => {
  assert.equal(limitBytes, 24 * 1024 ** 2);
  const slot = createSlot(4);
  const room = fixture();
  const body = slot.lookup(room, "us").store("éé");
  assert.deepEqual(body, Buffer.from("éé"));
  assert.equal(body.buffer.byteLength, 4);
  assert.equal(slot.bytes, 4);
  assert.equal(slot.lookup(room, "jp").store("ééa"), undefined);
  assert.equal(slot.bytes, 0);
  assert.equal(slot.lookup(room, "jp").body, undefined);
  slot.lookup(room, "jp").store("one");
  slot.clear();
  assert.equal(slot.bytes, 0);
  assert.equal(slot.lookup(room, "jp").body, undefined);
});

test("A10C smoke checks complete responses, live authorization, measurements and cleanup", t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "a10c-test-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));
  const result = spawnSync(process.execPath, [require.resolve("../scripts/a10c-replay-study.cjs"),
    "--library", library, "--profile", "smoke"], {
    encoding: "utf8", timeout: 90_000, env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(temp), []);
  const report = JSON.parse(result.stdout);
  const { replay, shared } = report.fixtures;
  assert.equal(report.profile, "smoke");
  assert.equal(Object.keys(report.originals).length, 3);
  assert.notEqual(replay.sha256, shared.sha256);
  assert.equal(replay.frames, 421);
  assert.equal(replay.phase, "end");
  assert.deepEqual(report.trials.map(t => t.mode), ["current", "slot"]);
  for (const trial of [...report.trials, report.validation]) {
    const cached = trial.mode === "slot";
    assert.equal(trial.warm.client.status, 403);
    assert.equal(trial.warm.server.result, "bypass");
    assert.equal(trial.warm.server.authorized, undefined);
    assert.equal(trial.warm.server.projectionStart, undefined);
    assert.equal(trial.warm.server.retainedBytes, 0);
    for (const phase of ["first", "repeat"]) {
      const { server, client } = trial[phase];
      assert.equal(server.result, cached ? (phase === "first" ? "miss" : "hit") : "current");
      assert.ok(server.start <= server.authorized && server.authorized <= server.projectionStart);
      assert.ok(server.projectionStart <= server.projectionEnd && server.projectionEnd <= server.jsonStart);
      assert.equal(client.sha256, replay.sha256);
      assert.equal(client.bytes, replay.jsonBytes);
      assert.equal(server.retainedBytes, cached ? client.bytes : 0);
      assert.ok(server.delaysMs.length);
      assert.ok(server.after.arrayBuffers >= server.retainedBytes);
      assert.ok(server.after.highWaterKiB > 0);
      for (const [name, value] of Object.entries(metrics(trial[phase]))) {
        assert.ok(Number.isFinite(value) && value >= 0, name);
        if (trial !== report.validation) {
          const stats = report.summary[trial.mode][phase][name];
          assert.equal(stats.n, 1);
          assert.equal(stats.median, value);
        }
      }
    }
    assert.equal(trial.exitCode, 0);
    assert.equal(trial.release.listening, false);
    assert.equal(trial.release.retainedBytes, 0);
    if (cached) assert.ok(trial.release.released.arrayBuffers < trial.repeat.server.after.arrayBuffers);
  }
  assert.deepEqual(report.validation.checks.map(c => [c.status, c.result]), [
    [401, "bypass"], [403, "bypass"], [403, "bypass"], [403, "bypass"], [403, "bypass"],
    [200, "hit"], [200, "miss"], [200, "miss"], [200, "hit"], [200, "miss"]
  ]);
  assert.deepEqual(report.validation.checks.slice(5).map(c => c.sha256),
    [replay.sha256, shared.sha256, shared.sha256, shared.sha256, replay.sha256]);
});
