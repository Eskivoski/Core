"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { library } = require("./scenario-fixture.cjs");
const { binding } = require("../scripts/a10d-replay-probe.cjs");
const { metrics } = require("../scripts/a10d-replay-study.cjs");

test("A10D binds admitted work to its recipient, room, revision and definition", () => {
  const room = {
    id: "room", version: 1, saveVersion: 1, historyVersion: 1,
    scenario: { id: "midway-1942", version: "1", ruleset: "rules", rulesVersion: "1" },
    definition: { schemaVersion: 1, sha256: "first" }, players: { us: "host", jp: "guest" },
    seats: { us: { hash: "a", revision: 1 }, jp: { hash: "b", revision: 1 } }
  };
  const expected = binding(room, "us");
  assert.notEqual(binding(room, "jp"), expected);
  for (const change of [
    r => { r.id = "other"; }, r => { r.version++; }, r => { r.historyVersion++; }, r => { r.saveVersion++; },
    r => { r.definition.sha256 = "second"; }, r => { r.scenario.version = "2"; }, r => { r.scenario.id = "new"; },
    r => { r.scenario.rulesVersion = "2"; }, r => { r.players.us = "other"; }, r => { r.seats.us.hash = "new"; },
    r => { r.seats.us.revision++; }
  ]) {
    const edited = structuredClone(room);
    change(edited);
    assert.notEqual(binding(edited, "us"), expected);
  }
});

test("A10D smoke verifies HTTP bytes, polling, cold and reused work, isolation and teardown", t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "a10d-test-"));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 }));
  const result = spawnSync(process.execPath, [require.resolve("../scripts/a10d-replay-study.cjs"),
    "--library", library, "--profile", "smoke"], {
    encoding: "utf8", timeout: 120_000, env: { ...process.env, TEMP: temp, TMP: temp, TMPDIR: temp }
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(fs.readdirSync(temp), []);
  const report = JSON.parse(result.stdout);
  const { replay, shared } = report.fixtures;
  assert.equal(report.profile, "smoke");
  assert.equal(replay.frames, 3);
  assert.equal(replay.phase, "end");
  assert.notEqual(replay.sha256, shared.sha256);
  assert.equal(Object.keys(report.originals).length, 3);
  assert.deepEqual(report.trials.map(t => t.mode), ["current", "worker"]);
  for (const trial of [...report.trials, report.validation]) {
    assert.equal(trial.warm.status, 403);
    assert.equal(trial.idle.starts, 0);
    assert.equal(trial.exitCode, 0);
    assert.equal(trial.savesUnchanged, true);
    const { release } = trial;
    assert.equal(release.listening, false);
    assert.equal(release.workers, 0);
    assert.equal(release.starts, release.exits);
    assert.equal(release.active, false);
    assert.equal(release.waiting, false);
  }
  for (const trial of report.trials) {
    for (const phase of ["first", "repeat"]) {
      const sample = trial[phase];
      const { server, client, snapshot, polls, slots, skipped } = sample;
      assert.equal(client.sha256, replay.sha256);
      assert.equal(client.bytes, replay.jsonBytes);
      assert.ok(slots <= report.maxPolls && polls.length);
      assert.equal(slots, skipped + polls.length);
      assert.ok(polls.every(p => p.status === 200 && p.complete && p.server.finish));
      assert.ok(server.delaysMs.length && snapshot.after.highWaterKiB);
      if (trial.mode === "worker") {
        assert.equal(server.worker.detached, true);
        assert.equal(server.worker.size, replay.jsonBytes);
        assert.equal(server.worker.threadId, trial.first.server.worker.threadId);
        assert.equal(server.worker.sequence, phase === "first" ? 1 : 2);
        assert.equal(Object.hasOwn(server, "launch"), phase === "first");
        assert.ok(snapshot.worker.memory.heapUsed);
      } else assert.equal(server.worker, undefined);
      for (const [name, value] of Object.entries(metrics(sample))) {
        const stats = report.summary[trial.mode][phase][name];
        if (value === null) assert.equal(stats.n, 0);
        else {
          assert.ok(Number.isFinite(value) && value >= 0, name);
          assert.equal(stats.median, value);
        }
      }
    }
  }

  const { snapshots, checks } = report.validation;
  const events = new Map(snapshots.flatMap(s => s.events).map(e => [e.id, e]));
  for (const s of snapshots) assert.ok(!s.active && !s.waiting && s.starts - s.exits === s.workers);
  for (const id of ["missing seat", "missing grant", "mismatch", "unfinished", "revoked at entry"]) {
    assert.equal(events.get(id).authorized, undefined);
  }
  for (const id of ["overflow", "cancel waiting", "revoked in queue"]) assert.equal(events.get(id).project, undefined);
  assert.ok(events.get("cancel active").cancelled && events.get("cancel waiting").cancelled);
  assert.equal(snapshots[1].workers, 0);
  assert.equal(events.get("crash").failure, "A10D injected worker failure");
  assert.ok(Number.isFinite(events.get("queued guest").queueMs));
  assert.equal(events.get("queued guest").worker.sequence, 1);
  assert.ok(events.get("revoked during work").worker.detached);
  assert.equal(events.get("changed revision").version, replay.version);
  assert.equal(events.get("new revision").version, replay.version + 1);
  assert.deepEqual(checks.filter(c => c.status === 200).map(c => {
    const e = events.get(c.id);
    return [e.room, e.side, e.worker.sequence, c.sha256];
  }), [
    [shared.id, "jp", 1, shared.sha256], [replay.id, "us", 4, replay.sha256],
    [shared.id, "us", 5, shared.sha256], [shared.id, "jp", 6, shared.sha256]
  ]);
});
