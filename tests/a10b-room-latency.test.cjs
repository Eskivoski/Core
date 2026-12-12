"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { summarize } = require("../scripts/measure-midway-rooms.cjs");
const { library } = require("./scenario-fixture.cjs");

test("A10B exercises all local workloads and verifies recovery without a latency target", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "a10b-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 }));
  const result = spawnSync(process.execPath, [require.resolve("../scripts/measure-midway-latency.cjs"),
    "--library", library, "--profile", "smoke"], {
    encoding: "utf8", timeout: 45_000, env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir }
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(dir), []);
  const report = JSON.parse(result.stdout);
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.profile, "smoke");
  assert.deepEqual(report.trials.map(trial => trial.name), ["baseline", "saves", "replay", "combined"]);
  const expectedRooms = report.fixtures.rooms.map(room => room.id);
  assert.equal(expectedRooms.length, 3);
  assert.match(report.fixtures.replay.sha256, /^[a-f0-9]{64}$/);
  assert.ok(report.fixtures.replay.frames > report.fixtures.rooms[0].frames);
  for (const trial of report.trials) {
    const summary = report.comparison[trial.name];
    const hasSave = ["saves", "combined"].includes(trial.name);
    const hasReplay = ["replay", "combined"].includes(trial.name);
    assert.deepEqual(trial.startup.map(room => room.roomId), expectedRooms);
    assert.deepEqual(trial.restart.rooms.map(room => room.roomId), expectedRooms);
    assert.equal(trial.restart.rooms[0].revision, trial.probeRevision);
    assert.equal(trial.restart.sha256, report.fixtures.replay.sha256);
    assert.equal(trial.periodic.length, Number(hasSave));
    if (hasSave) {
      assert.equal(trial.periodic[0].roomId, expectedRooms[1]);
      assert.ok(trial.periodic[0].bytes > 0);
    }
    assert.equal(trial.saveDuringReplay.length, Number(hasSave && hasReplay));
    for (const overlap of trial.saveDuringReplay) {
      assert.equal(overlap.roomId, expectedRooms[1]);
      assert.ok([overlap.waitingForServerMs, overlap.serverWorkMs, overlap.afterServerWorkMs]
        .every(value => Number.isFinite(value) && value >= 0));
    }
    for (const kind of ["state", "order", "replay"]) {
      const probes = trial.probes.filter(probe => probe.kind === kind);
      if (kind === "replay" && !hasReplay) {
        assert.deepEqual(summary[kind].latencyMs, { n: 0 });
        continue;
      }
      assert.ok(probes.length);
      const latencies = probes.map(probe => probe.end - probe.start);
      assert.ok(latencies.every(value => Number.isFinite(value) && value >= 0));
      assert.deepEqual(summary[kind].latencyMs, { ...summarize(latencies), max: Math.max(...latencies) });
      if (kind === "order") assert.equal(trial.orderSaves.length, probes.length);
      if (kind === "replay") {
        assert.equal(probes.length, 1);
        assert.equal(probes[0].sha256, report.fixtures.replay.sha256);
        assert.equal(probes[0].bytes, report.fixtures.replay.jsonBytes);
      }
    }
    assert.ok(trial.heartbeats.length);
    assert.equal(summary.eventLoopDelayMs.n, trial.heartbeats.length);
  }
});
