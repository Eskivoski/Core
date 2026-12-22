"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openRoom, attack, engine } = require("./fixtures/g01/midway.cjs");

const kate = "kaga-kate-1";
const wildcat = "yorktown-wildcat-1";
const catalina = "midway-pby-1";
const profile = (ids, settings) => ({ kind: "flightProfile", ids, ...settings });
const prioritize = id => ({ kind: "launchPriority", id });

test("Flight controls validate settings and expose observations only to the commanding seat", {
  skip: !engine.draftMissions
}, async t => {
  const { act, jp, us, view, read, advance, resume, server, restart } = await openRoom(t);

  await act(us, profile([kate], { level: 2 }), 422);
  await act(jp, profile([wildcat], { maxSpeed: true }), 422);
  await act(us, prioritize(kate), 422);
  await act(jp, prioritize(wildcat), 422);
  await act(jp, prioritize(kate), 422);
  await act(jp, { kind: "order", ids: [kate], order: { kind: "attack", target: "yorktown" } }, 422);
  await act(us, { kind: "order", ids: [wildcat], order: { kind: "escort", target: kate } }, 422);
  for (const settings of [{}, { level: 3 }, { level: "2" }, { maxSpeed: 1 }, { level: 2, maxSpeed: true }]) {
    await act(us, profile([catalina], settings), 422);
  }
  assert.equal((await view(us)).game.flights[catalina].flightLevel, 0);

  const changed = await act(us, profile([kate, catalina, catalina], { level: 2 }));
  assert.deepEqual(changed.accepted, [catalina]);
  assert.equal(changed.game.flights[catalina].flightLevel, 2);
  assert.ok(changed.game.flights[catalina].elements.every(e => e.level === 0 && e.levelTarget === 2));
  assert.equal((await view(jp)).game.flights[kate].flightLevel, 0);
  assert.deepEqual((await act(jp, profile([kate], { maxSpeed: true }))).accepted, [kate]);
  assert.deepEqual((await act(jp, attack([kate]))).accepted, [kate]);
  assert.deepEqual((await act(us, { kind: "order", ids: [wildcat], order: { kind: "patrol" } })).accepted, [wildcat]);
  assert.equal((await act(jp, prioritize(kate))).game.flights[kate].launchPriority, true);
  assert.ok(!Object.hasOwn((await view(us)).game.flights, kate));
  assert.ok(!Object.hasOwn((await view(jp)).game.flights, catalina));
  assert.equal(read().state.flights[kate].launchPriority, true);

  await advance(12);
  const before = { jp: (await view(jp)).game, us: (await view(us)).game };
  assert.equal(before.jp.flights[kate].payload, "bombs");
  assert.equal(before.us.flights[wildcat].elements[0].ammo, engine.fighterAmmo);
  for (const side of ["us", "jp"]) {
    assert.deepEqual(Object.keys(before[side].intel), [side]);
    assert.deepEqual(Object.keys(before[side].events), [side]);
    assert.ok(Object.values(before[side].flights).every(unit => unit.side === side));
    for (const contact of Object.values(before[side].intel[side])) {
      for (const field of ["flightLevel", "levelTarget", "levelChangeAt", "payload", "ammo", "serviceRemaining", "launchPriority"]) {
        assert.ok(!Object.hasOwn(contact, field), field);
      }
    }
  }
  await resume();
  await server.stop();
  await restart();
  assert.deepEqual((await view(jp)).game, before.jp);
  assert.deepEqual((await view(us)).game, before.us);

  await advance(32);
  const observed = Object.values((await view(us)).game.intel.us).filter(contact => contact.kind === "air");
  assert.ok(observed.length, "US observers should acquire the approaching strike");
  for (const contact of observed) {
    assert.match(contact.id, /^c-/);
    for (const field of ["flightLevel", "levelTarget", "levelChangeAt", "payload", "ammo", "serviceRemaining", "launchPriority"]) {
      assert.ok(!Object.hasOwn(contact, field), field);
    }
  }
});
