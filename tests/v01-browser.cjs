"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { historicalPilot } = require("./fixtures/h06/pilot.cjs");
const { startPlayers } = require("./fixtures/h06/browser.cjs");
const { createAir } = require("./fixtures/h06/air.cjs");
const { api, frame } = require("./fixtures/t07/browser.cjs");

// Hold each real client POST until all tabs have submitted. No requests
// or responses are replaced. A missing client must fail the whole race.
async function submitTogether(p, clients) {
  await Promise.all(clients.map(([page, , selector]) => frame(page).locator(selector).click({ trial: true })));
  const release = Promise.withResolvers();
  let arrived = 0;
  try {
    return await Promise.all(clients.map(async ([page, room, selector]) => {
      const endpoint = p.origin + room.url("orden");
      await page.route(endpoint, async route => {
        if (++arrived === clients.length) release.resolve();
        await release.promise;
        await route.continue();
      }, { times: 1 });
      const [response] = await Promise.all([
        page.waitForResponse(endpoint), frame(page).locator(selector).click()
      ]);
      const request = response.request();
      assert.equal(arrived, clients.length);
      assert.equal(request.method(), "POST");
      assert.equal(request.headers()["x-midway"], "1");
      assert.ok(/^[a-f0-9]{32}$/.test(request.headers()["x-midway-view"]));
      return { input: request.postDataJSON(), status: response.status(), data: await response.json() };
    }));
  } finally {
    release.resolve();
  }
}

async function tab(profile, p, room) {
  const page = await profile.context().newPage();
  await page.goto(p.home() + room.hash);
  return page;
}

const confirm = "[data-historical-confirm]";
async function choose(page, { unitId, sectorId }) {
  const client = frame(page);
  await client.locator('[data-unit-id="' + unitId + '"]').click();
  await client.locator('[data-sector-id="' + sectorId + '"]').click();
  await client.locator(confirm).scrollIntoViewIfNeeded();
}

function winner(pair) {
  assert.deepEqual(pair.map(r => r.status).sort(), [200, 409]);
  const [a, b] = pair.map(r => r.input);
  assert.equal(a.revision, 0);
  assert.equal(a.revision, b.revision);
  assert.equal(a.epoch, b.epoch);
  for (const result of pair) if (result.status === 200) assert.equal(result.data.revision, 1);
  return pair.findIndex(r => r.status === 200);
}

test("V01 two profiles race two pairs of same-revision tabs in live Midway and Battle of Britain",
  { timeout: 180000 }, async t => {
    const start = performance.now();
    const mark = message => t.diagnostic(message + " at " + Math.round(performance.now() - start) + " ms");
    const p = await historicalPilot(t);
    const players = await startPlayers(t, p);
    mark("Sponsored game open");
    const { naval } = players;
    const [host, guest] = players.pages();
    const raf = await host.context().newPage();
    const air = await createAir(raf, p);
    mark("Historical room open");
    const [secondUS, firstLW, secondLW] = await Promise.all([
      tab(host, p, naval), tab(guest, p, air), tab(guest, p, air)
    ]);
    const tabs = [firstLW, secondLW];
    const read = page => api(page, p, air.url("estado"));
    const [us, jp] = await players.views();
    const [waiting, initial] = await Promise.all([read(raf), read(firstLW)]);
    assert.equal(waiting.seat, "raf");
    assert.equal(initial.seat, "lw");
    assert.equal(initial.game.actions.length, 2);
    assert.deepEqual(await read(secondLW), initial);
    await Promise.all(tabs.map((page, i) => choose(page, initial.game.actions[i])));
    mark("Both LW choices prepared");
    const results = await submitTogether(p, [
      [host, naval, "#start"], [secondUS, naval, "#start"], [guest, naval, "#start"],
      [firstLW, air, confirm], [secondLW, air, confirm]
    ]);
    const fleet = results.slice(0, 3), choices = results.slice(3);
    winner(fleet.slice(0, 2));
    assert.notEqual(fleet[0].input.id, fleet[1].input.id);
    assert.equal(fleet[2].status, 200);
    for (const [i, reply] of fleet.entries()) {
      const before = i === 2 ? jp : us;
      assert.deepEqual(reply.input.cmd, { kind: "ready" });
      assert.equal(reply.input.epoch, before.epoch);
      assert.equal(reply.data.game.human, before.game.human);
      assert.equal(reply.data.revision, 1);
    }
    const index = winner(choices);
    const accepted = choices[index].input.order;
    assert.deepEqual(choices.map(r => r.input.order), initial.game.actions);
    assert.notEqual(accepted.sectorId, choices[1 - index].input.order.sectorId);
    assert.deepEqual(choices[1 - index].data, { error: "rejected" });
    await frame(tabs[1 - index]).locator("#status").filter({ hasText: /game updated/i }).waitFor();
    await Promise.all(tabs.map(page => frame(page).getByRole("heading", { name: "RAF to play" }).waitFor()));
    for (const page of tabs) assert.deepEqual(await read(page), choices[index].data);
    const pending = await read(raf);
    const actions = waiting.game.units.flatMap(unit => waiting.game.sectors.map(sector =>
      ({ action: "commit", unitId: unit.id, sectorId: sector.id })));
    assert.deepEqual(pending, { ...waiting, game: { ...waiting.game, active: "raf", actions } });
    await choose(raf, actions[0]);
    mark("Five client orders released together. US and LW each returned 200/409, JP 200. RAF view redacted");

    const replies = await submitTogether(p, [
      [host, naval, "#pause"], [guest, naval, "#pause"], [raf, air, confirm]
    ]);
    assert.deepEqual(replies.map(r => r.status), [200, 200, 200]);
    for (const view of await players.views()) {
      assert.deepEqual(view.ready, { us: true, jp: true });
      assert.equal(view.revision, 2);
      assert.equal(view.game.phase, "play");
      assert.equal(view.pauseReason, "agreed");
      assert.ok(view.paused);
    }
    const history = replies[2].data.game.history;
    assert.equal(history.length, 1);
    assert.equal(history[0].lw.sectorId, accepted.sectorId);
    assert.equal(history[0].raf.sectorId, actions[0].sectorId);
    // LW is active again on the same boot. A stale revision must fail
    // even though the submitted choice is legal for the new round.
    const next = await read(firstLW);
    assert.equal(next.game.active, "lw");
    assert.equal(next.epoch, initial.epoch);
    assert.deepEqual(next.game.actions, initial.game.actions);
    assert.deepEqual(await api(firstLW, p, air.url("orden"), 409, choices[index].input), { error: "rejected" });
    for (const page of [raf, ...tabs]) {
      await frame(page).locator(".history .entry").waitFor();
      const current = await read(page);
      assert.deepEqual(current.game.history, history);
      if (page !== raf) assert.deepEqual(current, next);
    }
    mark("Both Midway seats agreed to pause as RAF resolved exactly the winning LW submission");
  });
