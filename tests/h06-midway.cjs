"use strict";

const { test } = require("node:test");
const { midwayOnly } = require("./fixtures/h06/pilot.cjs");
const { startPlayers, recovered } = require("./fixtures/h06/browser.cjs");

test("H06 baseline only: Midway from Play through restart, final score and re-entry", { timeout: 120000 }, async t => {
  const p = await midwayOnly(t);
  const players = await startPlayers(t, p);
  const games = [players.naval];
  await players.readyHost();
  const setup = await players.views();
  await players.restart(games);
  (await players.openMidway()).forEach((view, i) => recovered(setup[i], view));
  await players.readyGuest();
  const results = await players.restart(games, true);
  const final = await players.showResult(results);
  await players.restart(games);
  (await players.showResult(results)).forEach((view, i) => recovered(final[i], view));
  t.diagnostic("Both Midway views recovered in setup and at the end. No historical air pilot exercised");
});
