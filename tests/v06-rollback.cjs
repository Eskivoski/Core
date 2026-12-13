"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { isDeepStrictEqual: same } = require("node:util");
const { deserialize } = require("node:v8");
const { copy, digest, holdAir, release, reunite, verify } = require("./v06-copies.cjs");
const { stage, alternate, start, create, midway, circuit, air, state, turn, play, advanceMidway, revokeSol,
  bytes, stop, reopen } = require("./v06-pilot.cjs");

const advance = target => ({ action: "advance", target });
const split = from => ({ kind: "organization", action: "split", from, count: 2 });

// Keep the original entry point pinned. V12 supplies its own verified pair.
if (require.main === module) {
  test("V06 preserves both generations through an interrupted pilot and a restricted rollback", async t => {
    const six = release("V06_PREVIOUS");
    const seven = release("V06_CANDIDATE");
    await rehearse(t, six, seven);
    assert.deepEqual(release("V06_PREVIOUS"), six);
    assert.deepEqual(release("V06_CANDIDATE"), seven);
  });
}

async function rehearse(t, base, next, { inPlay = false } = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v06-"));
  const at = name => path.join(scratch, name);
  let server;
  t.after(async () => {
    // A failed assertion may leave the writer holding a database in scratch.
    await server?.stop();
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
  });
  t.diagnostic("Source manifests " + base.manifest + " -> " + next.manifest);
  const previous = stage(base, scratch, false);
  const candidate = stage(next, scratch, true);

  const initial = await start(t, previous);
  server = initial.server;
  const naval = await create(initial, midway, inPlay ? 4 : 1);
  const race = await create(initial, circuit);
  const fleet = await play(initial, naval, "host", split("yorktown-wildcat-1"));
  assert.equal(fleet.historyVersion, 2);
  assert.equal(fleet.saveVersion, 2);
  const started = inPlay && await advanceMidway(initial, naval);
  await play(initial, race, "host", advance("nube"));
  const baseline = await stop(initial, [naval, race]);
  const original = deserialize(bytes(baseline, naval)).history;
  if (inPlay) assert.ok(original.at(-1).time >= 1);
  else assert.equal(original.length, 2);
  t.diagnostic("Previous stopped: sponsored Midway with organization and one circuit turn. SHA-256 " + digest(baseline.files));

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
  assert.equal(frames.length, original.length + 1);
  assert.ok(same(frames.slice(0, original.length), original));
  if (inPlay) assert.equal(frames.at(-1).time, started);
  t.diagnostic("Candidate interrupted during RAF POST: two Midway splits, two circuit turns, " +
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
    const guard = { overrides: {}, start: () => assert.fail("Boot attempted on damaged copy"), stop() {} };
    await assert.rejects(reopen(guard, previous, damaged), /Copy does not match stopped inventory/);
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
  let advanced;
  if (inPlay) {
    advanced = await advanceMidway(rollback, naval);
    assert.ok(advanced > started);
    t.diagnostic("Midway in play: agreed pauses at " + started + " and " + advanced + " after restricted return");
  } else {
    await play(rollback, naval, "host", { kind: "ready" });
  }
  await play(rollback, race, "host", advance("arco"));
  const finalRace = await play(rollback, race, "two", advance("nube"));
  assert.equal(finalRace.game.result.winner, "luna");
  assert.equal(finalRace.game.history.length, 4);
  revokeSol(rollback);
  const latest = await stop(rollback, [naval, { ...race, revoked: "two" }]);
  const latestFrames = deserialize(bytes(latest, naval)).history;
  assert.ok(same(latestFrames.slice(0, frames.length), frames));
  if (inPlay) assert.ok(latestFrames.at(-1).time > started);
  else assert.equal(latestFrames.length, frames.length);
  assert.deepEqual(finalRace.game.history.slice(0, 2), deserialize(bytes(held, race)).history);
  assert.ok(latest.files["access.json"] !== held.files["access.json"]);
  t.diagnostic("Restricted return: host ready, circuit finished and Sol grant revoked. SHA-256 " + digest(latest.files));

  assert.throws(() => reunite(held, held, at("collision")), /Conflicting room/);
  const damaged = copy(held, at("damaged-hold"));
  const altered = bytes(damaged, battle);
  altered[altered.length - 1] ^= 1;
  fs.writeFileSync(path.join(damaged.root, battle.file), altered);
  assert.throws(() => reunite(latest, damaged, at("unsafe")), /Copy does not match stopped inventory/);
  assert.ok(!fs.existsSync(at("unsafe")));
  t.diagnostic("Rejected a same-size change to the held air save before combining checkpoints");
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
  assert.ok(same(deserialize(bytes(final, naval)).history, latestFrames));
  assert.ok(bytes(final, race).equals(bytes(latest, race)));
  const history = deserialize(bytes(final, battle)).history;
  assert.equal(history.length, 8);
  assert.deepEqual(history.slice(0, 3), deserialize(protectedAir).history);
  const cold = await reopen(server, candidate, copy(final, at("cold")));
  if (inPlay) {
    const view = await state(cold, naval, "host");
    assert.ok(view.game.phase === "play" && view.paused && view.pauseReason === "agreed");
    assert.equal(view.game.time, advanced);
    t.diagnostic("Cold restart retained Midway at " + advanced + " minutes with " + latestFrames.length + " replay frames");
  }
  await stop(cold, final.rooms);
  for (const snapshot of [baseline, stopped, held, latest, final]) verify(snapshot);
  t.diagnostic("Candidate recovered and restarted: stale order rejected, eight air orders, RAF 3-1. SHA-256 " + digest(final.files));
}

module.exports = { rehearse };
