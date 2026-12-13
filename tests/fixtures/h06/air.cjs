"use strict";

const assert = require("node:assert/strict");
const { library } = require("../../scenario-fixture.cjs");
const { loadScenario } = require("../../../server/scenario-content.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");
const { api, frame, submit } = require("../t07/browser.cjs");
const { air } = require("./pilot.cjs");
const { capture } = require("./browser.cjs");

const query = "?scenarioId=" + air;
const bookmark = path => "#play=" + encodeURIComponent(path);
const seats = ["raf", "lw"];

async function createAir(page, p) {
  const base = p.basePath + "/britain";
  await page.goto(p.home());
  const card = page.locator('[data-scenario-id="' + air + '"]');
  await card.scrollIntoViewIfNeeded();
  await capture(page, "03-play");
  const [access] = await Promise.all([
    page.waitForResponse(r => r.url() === p.origin + base + "/api/access" + query && r.frame() === page.mainFrame()),
    card.click()
  ]);
  assert.equal(access.status(), 200);
  const options = await access.json();
  assert.equal(options.scenarioId, air);
  assert.equal(options.accountSession, true);
  assert.deepEqual(options.modes, ["local"]);
  await page.waitForURL(p.home() + bookmark(base + "/" + query));
  const { input, result } = await submit(page, base + "/api/partidas", frame(page).locator("[data-historical-create]"), 201);
  assert.deepEqual(input, { scenarioId: air, mode: "local" });
  assert.equal(result.scenario.id, air);
  const { id } = result;
  assert.match(id, /^[a-f0-9]{24}$/);
  const target = base + "/partida/" + id + query;
  const url = operation => base + "/api/partida/" + id + "/" + operation + query;
  const hash = bookmark(target);
  await page.waitForURL(p.home() + hash);
  return { id, scenario: air, target, hash, url };
}

// Look up the deployed instance in Library independently of the server projection.
function resolvedChoice(aircraft, side, { unitId, sectorId }) {
  const instance = aircraft.find(group => group.id === unitId && group.side === side);
  assert.ok(instance, "Missing deployed group for " + side);
  const { designation } = instance.historical;
  assert.match(designation, /\S/);
  assert.notEqual(designation, unitId);
  return { unitId, sectorId, designation };
}

// Derive the public data from the selected Library release. Independently
// score only the choices confirmed through the two real clients.
function airGame(t, p, players, room) {
  const content = require("../../../server/adapters/historical-air/content.cjs");
  const scenario = loadScenario(library, air, content);
  const { bases, sectors, units } = content.validateDefinition(scenario);
  const { rounds } = scenario.objectives;
  const { pointsPerRound } = scenario.balance;
  const definition = definitionFor(scenario);
  const scores = { raf: 0, lw: 0 };
  const history = [];
  let pending;
  t.diagnostic("Air definition " + definition.sha256 + ", rounds " + rounds + ", points " + pointsPerRound);

  function check(view, side) {
    const finished = history.length === rounds;
    const active = finished ? null : pending ? "raf" : "lw";
    const own = units.filter(unit => unit.side === side);
    const actions = active === side ? own.flatMap(unit => sectors.map(sector =>
      ({ action: "commit", unitId: unit.id, sectorId: sector.id }))) : [];
    const winner = scores.raf === scores.lw ? "draw" : scores.raf > scores.lw ? "raf" : "lw";
    assert.match(view.epoch, /^[a-f0-9]{24}$/);
    // Compare the entire envelope, including nested fields. A pending
    // choice, an opponent's group or an unexpected private field must fail.
    assert.deepEqual(view, {
      roomId: room.id, seat: side, mode: "local", epoch: view.epoch,
      revision: history.length + Number(side === "lw" && !!pending),
      scenario: { id: air, version: scenario.manifest.version, ruleset: "air.sector", rulesVersion: 1 },
      definition, saveVersion: 1, historyVersion: 1,
      game: { scenarioId: air, phase: finished ? "finished" : "play",
        round: Math.min(history.length + 1, rounds), rounds, active, scores,
        winner: finished ? winner : null, sectors, units: own, bases: bases.filter(base => base.side === side),
        actions, history }
    });
    return view;
  }

  async function views() {
    const pair = await Promise.all(players.pages().map(async (page, index) =>
      check(await api(page, p, room.url("estado")), seats[index])));
    assert.notEqual(pair[0].epoch, pair[1].epoch);
    return pair;
  }

  async function commit(side, sector) {
    const index = seats.indexOf(side);
    const page = players.pages()[index];
    const client = frame(page);
    const before = (await views())[index];
    const order = before.game.actions.find(action => action.sectorId === sector.id);
    assert.ok(order, "Expected an available " + side + " order");
    const { unitId, sectorId } = order;
    const unit = client.locator('[data-unit-id="' + unitId + '"]');
    const target = client.locator('[data-sector-id="' + sectorId + '"]');
    const confirm = client.locator("[data-historical-confirm]");
    const press = button => side === "lw" ? button.tap() : button.click();
    await press(unit);
    await press(target);
    await confirm.scrollIntoViewIfNeeded();
    if (!history.length) await capture(page, "04-choice-" + side);
    const { input, result } = await submit(page, room.url("orden"), confirm);
    assert.deepEqual(input, { epoch: before.epoch, revision: before.revision, order });
    assert.equal(result.epoch, before.epoch);
    if (side === "lw") pending = { unitId, sectorId };
    else {
      const winner = pending.sectorId === sectorId ? "raf" : "lw";
      scores[winner] += pointsPerRound;
      const { aircraft } = scenario.deployment;
      history.push({ round: history.length + 1, raf: resolvedChoice(aircraft, "raf", order),
        lw: resolvedChoice(aircraft, "lw", pending), winner });
      pending = null;
      t.diagnostic("Resolved " + JSON.stringify(history.at(-1)) + ", scores " + JSON.stringify(scores));
    }
    check(result, side);
    return views();
  }

  return { views, commit, rounds, sectors };
}

module.exports = { createAir, airGame };
