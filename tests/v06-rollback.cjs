"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { isDeepStrictEqual: same } = require("node:util");
const { deserialize } = require("node:v8");
const { copy, digest, holdAir, release, reunite, verify } = require("./v06-copies.cjs");
const { stage, alternate, start, create, midway, circuit, air, state, turn, play, revokeSol,
  bytes, stop, reopen } = require("./v06-pilot.cjs");

const advance = target => ({ action: "advance", target });
const split = from => ({ kind: "organization", action: "split", from, count: 2 });

test("V06 preserves both generations through an interrupted pilot and a restricted rollback", async t => {
  const six = release("V06_PREVIOUS");
  const seven = release("V06_CANDIDATE");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v06-"));
  const at = name => path.join(scratch, name);
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));
  const previous = stage(six, scratch, false);
  const candidate = stage(seven, scratch, true);
  t.diagnostic("Source manifests " + six.manifest + " -> " + seven.manifest);

  const initial = await start(t, previous);
  const { server } = initial;
  const naval = await create(initial, midway);
  const race = await create(initial, circuit);
  const fleet = await play(initial, naval, "host", split("yorktown-wildcat-1"));
  assert.equal(fleet.historyVersion, 2);
  assert.equal(fleet.saveVersion, 2);
  await play(initial, race, "host", advance("nube"));
  const baseline = await stop(initial, [naval, race]);
  t.diagnostic("6 stopped: sponsored Midway with organization and one circuit turn. SHA-256 " + digest(baseline.files));

  const upgraded = await reopen(server, candidate, copy(baseline, at("upgrade")));
  await play(upgraded, naval, "one", split("akagi-zero-1"));
  await play(upgraded, race, "two", { action: "circle" });
  const battle = await create(upgraded, air);
  await play(upgraded, battle, "one");
  const resolved = await play(upgraded, battle, "host");
  const pending = (await state(upgraded, battle, "one")).game.actions[1];
  await play(upgraded, battle, "one", pending);
  const waiting = await state(upgraded, battle, "host");
  // A pending choice changes only whose turn it is and the RAF options.
  const actions = waiting.game.units.flatMap(unit => waiting.game.sectors.map(sector =>
    ({ action: "commit", unitId: unit.id, sectorId: sector.id })));
  assert.ok(same(waiting, { ...resolved, game: { ...resolved.game, active: "raf", actions } }),
    "Unexpected disclosure in the pending air view");
  assert.equal(waiting.game.history.length, 1);
  const delayed = turn(waiting, waiting.game.actions[0]);
  const stopped = await stop(upgraded, [naval, race, battle], { room: battle, name: "host", input: delayed });
  const held = copy(stopped, at("preserved"));
  const protectedAir = bytes(held, battle);
  assert.equal(deserialize(protectedAir).history.length, 3);
  const frames = deserialize(bytes(held, naval)).history;
  assert.equal(frames.length, 3);
  assert.ok(same(frames.slice(0, 2), deserialize(bytes(baseline, naval)).history));
  t.diagnostic("7 interrupted during RAF POST: two Midway splits, two circuit turns, " +
    "one resolved and one pending air round. SHA-256 " + digest(held.files));

  for (const [label, file, damage] of [
    ["lost-room", battle.file, fs.unlinkSync],
    ["truncated", race.file, file => fs.truncateSync(file, 8)],
    ["lost-quota", "saves/profiles-and-invitations.sqlite", fs.unlinkSync],
    ["lost-key", "auth.key", fs.unlinkSync],
    ["stale", race.file, file => fs.copyFileSync(path.join(baseline.root, race.file), file)],
    ["unfinished", naval.file, file => fs.copyFileSync(file, file + ".tmp")]
  ]) {
    const damaged = copy(held, at(label));
    damage(path.join(damaged.root, file));
    await assert.rejects(reopen(server, previous, damaged), /Copy does not match stopped inventory/);
  }
  t.diagnostic("Blocked before boot: missing room, truncation, missing SQLite, missing key, " +
    "stale save and stray temporary file");

  const incompatible = copy(held, at("full-return-probe"));
  const airSeats = air + "/raf, " + air + "/lw";
  await assert.rejects(reopen(server, previous, incompatible), { message: "Unavailable: " + airSeats });
  assert.ok(bytes(incompatible, battle).equals(protectedAir));
  t.diagnostic("Full rollback blocked: both air participants lost the route (GET/POST 404), bytes preserved");

  const changed = copy(held, at("missing-revisions"));
  await assert.rejects(reopen(server, alternate(candidate, scratch, false), changed),
    { message: "Unavailable: " + circuit + "/luna, " + circuit + "/sol, " + airSeats });
  for (const room of [race, battle]) assert.ok(bytes(changed, room).equals(bytes(held, room)));
  const restored = await reopen(server, alternate(candidate, scratch, true), copy(held, at("restored-revisions")));
  await stop(restored, held.rooms);
  t.diagnostic("Same versions with different fingerprints blocked. Both original definitions reopened via previousLibraries");

  // Only the verified compatible subset may accept new writes. Leave the
  // complete checkpoint offline and retain newer access decisions on return.
  const subset = holdAir(held, at("restricted"));
  const standard = copy(subset, at("standard-only"));
  await assert.rejects(reopen(server, { ...previous, disableOrganization: true }, standard),
    { message: "Unavailable: " + midway + "/us, " + midway + "/jp" });
  assert.ok(bytes(standard, naval).equals(bytes(held, naval)));
  t.diagnostic("Standard Midway blocked: both seats require organization v2 (GET/POST 409), bytes preserved");

  const rollback = await reopen(server, previous, subset);
  await play(rollback, naval, "host", { kind: "ready" });
  await play(rollback, race, "host", advance("arco"));
  const finalRace = await play(rollback, race, "two", advance("nube"));
  assert.equal(finalRace.game.result.winner, "luna");
  assert.equal(finalRace.game.history.length, 4);
  revokeSol(rollback);
  const latest = await stop(rollback, [naval, { ...race, revoked: "two" }]);
  assert.ok(same(deserialize(bytes(latest, naval)).history, frames));
  assert.deepEqual(finalRace.game.history.slice(0, 2), deserialize(bytes(held, race)).history);
  assert.ok(latest.files["access.json"] !== held.files["access.json"]);
  t.diagnostic("Restricted 6: host ready, circuit finished and Sol grant revoked. SHA-256 " + digest(latest.files));

  assert.throws(() => reunite(held, held, at("collision")), /Conflicting room/);
  const combined = reunite(latest, held, at("forward"));
  const forward = await reopen(server, candidate, combined);
  assert.ok((await state(forward, naval, "host")).ready.us);
  assert.deepEqual((await state(forward, race, "host")).game, finalRace.game);
  await forward.request("host", battle.url("orden"), delayed, 409);
  assert.ok(bytes(forward, battle).equals(protectedAir));
  const resumed = await play(forward, battle, "host", delayed.order);
  assert.equal(resumed.game.history.length, 2);
  const second = resumed.game.history[1];
  assert.equal(second.lw.sectorId, pending.sectorId);
  assert.equal(second.lw.unitId, pending.unitId);
  assert.equal(second.winner, "lw");
  for (let round = 3; round <= 4; round++) {
    await play(forward, battle, "one");
    await play(forward, battle, "host");
  }
  const result = await state(forward, battle, "host");
  assert.equal(result.game.phase, "finished");
  assert.deepEqual(result.game.scores, { raf: 3, lw: 1 });
  assert.equal(result.game.winner, "raf");
  assert.equal(result.game.history.length, 4);
  const final = await stop(forward, combined.rooms);
  assert.ok(same(deserialize(bytes(final, naval)).history, frames));
  assert.ok(bytes(final, race).equals(bytes(latest, race)));
  const history = deserialize(bytes(final, battle)).history;
  assert.equal(history.length, 8);
  assert.deepEqual(history.slice(0, 3), deserialize(protectedAir).history);
  const cold = await reopen(server, candidate, copy(final, at("cold")));
  await stop(cold, final.rooms);
  for (const snapshot of [baseline, stopped, held, latest, final]) verify(snapshot);
  assert.deepEqual(release("V06_PREVIOUS"), six);
  assert.deepEqual(release("V06_CANDIDATE"), seven);
  t.diagnostic("7 recovered and restarted: stale order rejected, eight air orders, RAF 3-1. SHA-256 " + digest(final.files));
});
