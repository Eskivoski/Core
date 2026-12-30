"use strict";

// Run with the source-only L05 fixture, the Midway-only Library (including
// v07/scenario.json), Website and the E01 root definition digest. Only the
// disposable child sees the policy change. The L05 fixture controls wall
// time for logins. The real server loads, simulates and saves both editions.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { frame, prefix, scenarioId, roomId, rehearsal, create, link, clickOrder, signedHost } =
  require("./fixtures/l05/v07.cjs");

const e01 = { label: "Edition 1", version: 4, rules: 3, width: 275, height: 200,
  digest: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279" };
const v07 = { label: "v6/5", version: 6, rules: 5, width: 385, height: 280,
  digest: "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2" };
const key = k => '[data-key="' + k + '"]';
const el = (page, selector) => frame(page).locator(selector);
const fighter = { jp: "akagi-zero-1", us: "yorktown-wildcat-1" };
const other = side => side === "jp" ? "us" : "jp";
const note = (edition, side) => edition.label + " chart " + side;

async function capture(page, name) {
  const dir = process.env.M07_BOARD_OUTPUT;
  if (dir) await page.screenshot({ path: path.join(dir, "activation-" + name + ".png"), fullPage: true });
}

function exercise(organized, run) {
  let policy;
  return rehearsal(controls => run({ ...controls, async activate() {
    policy.MIDWAY_V07_RULES = "1";
    await controls.restart(false);
  } }), ({ env, root }) => {
    // L05 copies only the server, engine and interface from Core by default.
    const profiles = "scripts/validate-midway-v07-profiles.cjs";
    fs.cpSync(path.resolve(__dirname, "..", profiles), path.join(root, "Core", profiles));
    policy = env;
    delete env.MIDWAY_V07_RULES;
    if (process.env.MIDWAY_V07_PUBLIC_ASSETS === "1") {
      delete env.MIDWAY_V07_REFERENCE_ASSETS;
      env.MIDWAY_V07_PUBLIC_ASSETS = "1";
    }
    env.MIDWAY_REMOTE_ORGANIZATION = env.MIDWAY_REMOTE_GROUPING = organized ? "1" : "0";
  });
}

function check(state, edition, side, mode, organized) {
  const { scenario, definition, game, board } = state;
  assert.deepEqual([scenario.id, scenario.version, scenario.rulesVersion, definition.sha256],
    [scenarioId, edition.version, edition.rules, edition.digest]);
  const format = organized ? 2 : 1;
  assert.deepEqual([state.saveVersion, state.historyVersion], [format, format]);
  assert.deepEqual([state.mode, game.human, board.map.width, board.map.height, board.limitMinutes],
    [mode, side, edition.width, edition.height, mode === "demo" ? 360 : 420]);
  assert.deepEqual([board.capabilities.coordination, board.capabilities.organization, board.capabilities.taskForce],
    [edition === v07, organized, organized]);
  assert.deepEqual(Object.keys(game.events), [side]);
  assert.deepEqual(Object.keys(game.intel), [side]);
  assert.ok(Object.values(game.flights).every(g => g.side === side));
  assert.ok(!JSON.stringify(state).includes(note(edition, other(side))));
  assert.ok(!JSON.stringify(state).includes(note(edition === e01 ? v07 : e01, side)));
}

async function guide(page, edition) {
  await el(page, "#room-edition").filter({ hasText: edition.label }).waitFor();
  await el(page, "#toggle-aircraft-guide").click();
  await el(page, '[data-guide-type="pby"]').click();
  const facts = await el(page, "#aircraft-card-data").innerText();
  assert.match(facts, edition === v07 ? /98 knots/ : /105 knots/);
  assert.match(facts, edition === v07 ? /700 nmi/ : /360 min/);
  await el(page, "#aircraft-portrait img").evaluate(img => img.decode());
  await el(page, "#close-aircraft-card").click();
  await el(page, "#toggle-aircraft-guide").click();
}

async function select(page, ...ids) {
  await el(page, "#tab-units").click();
  if (await el(page, "#close-selection").isVisible()) await el(page, "#close-selection").click();
  for (const [i, id] of ids.entries()) {
    const row = el(page, '[data-unit="' + id + '"]');
    if (await row.isHidden()) {
      const base = await row.getAttribute("data-base");
      await el(page, '[data-base="' + base + '"] .base-toggle').click();
    }
    await row.click({ modifiers: i ? ["Shift"] : [] });
  }
}

async function plot(page, edition, x, y) {
  for (const [axis, max, value] of [["X", edition.width, x], ["Y", edition.height, y]]) {
    const field = el(page, ".order-point [name=" + axis + "]");
    assert.equal(await field.getAttribute("max"), String(max));
    await field.fill(String(value));
  }
  await el(page, ".order-point button").click();
}

async function save(page, edition, side) {
  await el(page, "#toggle-map-notes").click();
  await el(page, "#place-map-note").click();
  await el(page, "#map").click({ position: { x: 155, y: 160 } });
  await el(page, "#note-input").fill(note(edition, side));
  await el(page, "#note-editor button[type=submit]").click();
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/checkpoint")),
    el(page, "#save-game").click()
  ]);
  assert.equal(response.status(), 200);
  await el(page, "#checkpoint-status").filter({ hasText: "Saved in My Games" }).waitFor();
  await el(page, "#toggle-map-notes").click();
}

async function restore(page, edition, side, id) {
  await el(page, "#room-edition").filter({ hasText: edition.label }).waitFor();
  assert.equal(roomId(page), id);
  assert.equal(await el(page, "#side").inputValue(), side);
  await el(page, "#toggle-map-notes").click();
  await el(page, "#note-list button").click();
  assert.equal(await el(page, "#note-text").textContent(), note(edition, side));
  await el(page, "#toggle-map-notes").click();
  const reply = await page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/" + id + "/estado") && r.ok());
  const state = await reply.json();
  assert.deepEqual(state.privateChart.notes.map(n => n.text), [note(edition, side)]);
  assert.equal(state.roomId, id);
  return state;
}

async function switchTo(page, from, to, id) {
  await el(page, "#load-game").click();
  await el(page, "#switch-list button").filter({ hasText: id.slice(0, 8) }).click();
  const review = await el(page, "#switch-review").innerText();
  assert.ok(review.includes(from.label) && review.includes(to.label));
  await el(page, "#switch-confirm").click();
  await page.waitForURL(url => decodeURIComponent(url.hash).includes("/partida/" + id + "?"));
}

test("activation keeps the E01 seat and binds new solo and demo games to the 6/5 map and profiles",
  { timeout: 120000 }, () => exercise(false, async ({ player, login, activate, restart }) => {
    const first = await signedHost(player, login);
    assert.ok((await el(first, "#lobby-heading").innerText()).includes(e01.label));
    const old = await create(first, "ai", "jp");
    await guide(first, e01);
    check(await clickOrder(first, "#start"), e01, "jp", "ai", false);
    const before = await clickOrder(first, "#pause");
    assert.ok(before.paused);
    await save(first, e01, "jp");
    await first.context().close();

    await activate();
    const host = await signedHost(player, login);
    assert.ok((await el(host, "#lobby-heading").innerText()).includes(v07.label), "Expected v6/5 after activation");
    assert.match(await el(host, "#my-games-list a").innerText(), /Edition 1.*Japan/);
    const current = await create(host, "ai", "us");
    assert.notEqual(current, old);
    await guide(host, v07);
    check(await clickOrder(host, "#start"), v07, "us", "ai", false);
    assert.ok((await clickOrder(host, "#pause")).paused);
    await select(host, fighter.us);
    await el(host, key("route")).click();
    await plot(host, v07, 310, 120);
    const ordered = await clickOrder(host, key("confirm"));
    assert.deepEqual(ordered.accepted, [fighter.us]);
    assert.deepEqual(ordered.game.flights[fighter.us].order.route, [{ x: 310, y: 120 }]);
    await save(host, v07, "us");
    await capture(host, "solo-v07");
    await switchTo(host, v07, e01, old);
    const back = await restore(host, e01, "jp", old);
    check(back, e01, "jp", "ai", false);
    assert.equal(back.game.time, before.game.time);
    await guide(host, e01);
    await capture(host, "solo-e01");
    const resumed = await clickOrder(host, "#pause");
    check(resumed, e01, "jp", "ai", false);
    assert.equal(resumed.paused, false);
    await switchTo(host, e01, v07, current);
    const again = await restore(host, v07, "us", current);
    check(again, v07, "us", "ai", false);
    assert.deepEqual(again.game.flights[fighter.us].order, ordered.game.flights[fighter.us].order);
    await host.context().close();

    await restart(false);
    const last = await signedHost(player, login);
    for (const [id, edition] of [[old, e01], [current, v07]]) {
      const href = prefix + "/partida/" + id + "?scenarioId=" + scenarioId;
      assert.ok((await el(last, '#my-games-list a[href="' + href + '"]').innerText()).includes(edition.label));
    }
    await capture(last, "mixed-lobby");
    await create(last, "demo", "jp");
    await guide(last, v07);
    check(await clickOrder(last, "#start"), v07, "jp", "demo", false);
    assert.equal(await el(last, '#speed option[value="1"]').textContent(), "1× · 2 h");
    assert.ok((await clickOrder(last, "#pause")).paused);
    await select(last, "akagi-val-1", "kaga-val-1");
    await el(last, key("coordAttack")).click();
    await plot(last, v07, 95, 110);
    await el(last, key("midway")).click();
    await el(last, ".coord-plan input").first().waitFor();
    assert.doesNotMatch(await el(last, ".coord-plan").innerText(), /undefined|NaN|Infinity/);
    await capture(last, "demo-planner");
  }));

async function split(page, side) {
  const id = fighter[side];
  await select(page, id);
  await el(page, key("organization")).click();
  await el(page, key("split")).click();
  await el(page, "#order-count").fill("2");
  await el(page, key("organizationReview")).click();
  const divided = await clickOrder(page, key("organizationConfirm"));
  const child = divided.game.organization.units.find(g => g.id === id).targets.merge[0];
  assert.equal(divided.game.flights[child].count, 2);
  return child;
}

async function consent(host, guest, paused) {
  await el(host, "#pause:enabled").waitFor();
  const proposed = await clickOrder(host, "#pause");
  assert.equal(proposed.paused, !paused);
  assert.equal(proposed.pauseVote, proposed.game.human);
  await el(guest, "#decline").waitFor();
  const response = await clickOrder(guest, "#pause");
  assert.equal(response.paused, paused);
  assert.equal(response.pauseVote, null);
  return response;
}

async function review(page, side, id, format) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === prefix + "/api/partida/" + id + "/repeticion"),
    el(page, "#replay-toggle").press("Enter")
  ]);
  assert.equal(response.status(), 200);
  const viewer = frame(page).frameLocator("#battle-review iframe");
  const track = viewer.locator("#replay-position");
  const perspective = viewer.locator("#replay-view");
  await track.waitFor();
  assert.equal(await perspective.inputValue(), side);
  // The organized room also captures deployment, one split per side and
  // the host's task force. These can share a timestamp with a clock frame.
  const length = format === 2 ? 425 : 421;
  assert.equal(await track.getAttribute("max"), String(length - 1));
  const base = side === "jp" ? "akagi" : "yorktown";
  const ship = viewer.locator('[data-unit="' + base + '"]');
  assert.match(await ship.innerText(), /Aircraft aboard/);
  await perspective.selectOption(other(side));
  assert.equal(await ship.count(), 0);
  await perspective.selectOption("all");
  await viewer.locator("#replay-last").click();
  assert.equal(await viewer.locator("#replay-time").innerText(), "11:30:00");
  assert.equal(await viewer.locator("#actions button:visible").count(), 0);
  await capture(page, "replay-" + format + "-" + side);
  // The full response can exceed the DevTools cache. Check the same endpoint
  // through the seat's own authenticated context after inspecting the UI.
  const replay = await page.request.get(response.url(), { maxRedirects: 0 });
  assert.equal(replay.status(), 200);
  const payload = await replay.json();
  await replay.dispose();
  assert.equal(payload.roomId, id);
  assert.equal(payload.definition.sha256, v07.digest);
  assert.equal(payload.frames.length, length);
  const minutes = new Set(payload.frames.map(f => f.time));
  for (let minute = 0; minute <= 420; minute++) assert.ok(minutes.has(minute));
  const wire = JSON.stringify(payload);
  assert.doesNotMatch(wire, /privateChart|v6\/5 chart|visualSince|confusionAt|randomState/);
  return createHash("sha256").update(wire).digest("hex");
}

for (const organized of [false, true]) {
  const format = organized ? 2 : 1;
  test("E01 and 6/5 PvP seats recover together after activation with format " + format,
    { timeout: 300000 }, () => exercise(organized, async ({ player, login, activate, restart, origin }) => {
      async function open(edition, side, saved) {
        const account = edition === e01 ? "" : "current-";
        const ships = side === "jp" ? ["akagi", "kaga"] : ["enterprise", "hornet"];
        const host = await player(), guest = await player(true);
        await login(host, account + "host");
        await el(host, "#new-room").waitFor();
        let id;
        if (saved) {
          id = saved.id;
          await host.goto(origin + "/#my-games");
          const row = host.locator("#game-" + id);
          assert.ok((await row.innerText()).includes(edition.label));
          await row.click();
          await el(host, "#game-area").waitFor();
        } else {
          id = await create(host, "pvp", side);
        }
        const invitation = await link(host, id);
        assert.ok(invitation.includes(saved ? "&return=" : "&invite="));
        await guest.goto(invitation);
        await login(guest, account + "guest", true);
        await el(guest, "#game-area").waitFor();
        assert.equal(roomId(guest), id);
        const seats = [[host, side], [guest, other(side)]];
        for (const [page, owner] of seats) {
          await guide(page, edition);
          assert.equal(await el(page, "#side").inputValue(), owner);
        }
        if (saved) {
          for (const [page, owner] of seats) {
            const state = await restore(page, edition, owner, id);
            check(state, edition, owner, "pvp", organized);
            assert.ok(state.paused && state.waitingForResume);
            assert.notEqual(state.epoch, saved.epoch);
            assert.equal(state.game.time, saved.time);
            if (organized) {
              assert.equal(state.game.flights[saved.children[owner]].count, 2);
              assert.equal(state.game.flights[saved.children[other(owner)]], undefined);
              assert.deepEqual(state.game.taskForces.map(tf => tf.memberIds.slice().sort()), owner === side ? [ships] : []);
            }
            assert.equal(await el(page, "#actions button:enabled").count(), 0);
          }
          await capture(guest, "format-" + format + "-v" + edition.version + "-mobile");
          const resumed = await consent(guest, host, false);
          assert.equal(resumed.waitingForResume, false);
          check(resumed, edition, side, "pvp", organized);
          if (edition === v07) {
            for (const [page] of seats) await el(page, "#replay-toggle:enabled").waitFor({ timeout: 150000 });
            assert.equal(await el(host, "#result").innerText(), await el(guest, "#result").innerText());
            const digest = await review(host, side, id, format);
            assert.equal(await review(guest, other(side), id, format), digest);
          }
          await Promise.all(seats.map(([page]) => page.context().close()));
          return;
        }
        const children = {};
        if (organized) for (const [page, owner] of seats) children[owner] = await split(page, owner);
        const ready = await clickOrder(host, "#start");
        assert.equal(ready.game.phase, "setup");
        check(ready, edition, side, "pvp", organized);
        const started = await clickOrder(guest, "#start");
        assert.equal(started.game.phase, "play");
        check(started, edition, other(side), "pvp", organized);
        const paused = await consent(host, guest, true);
        if (organized) {
          await select(host, ...ships);
          await el(host, key("navalCreate")).click();
          await plot(host, edition, 132, 87);
          await plot(host, edition, 118, 100);
          const grouped = await clickOrder(host, key("confirm"));
          assert.deepEqual(grouped.game.taskForces[0].memberIds.slice().sort(), ships);
        }
        for (const [page, owner] of seats) await save(page, edition, owner);
        await Promise.all(seats.map(([page]) => page.context().close()));
        return { id, children, time: paused.game.time, epoch: paused.epoch };
      }

      const side = organized ? "jp" : "us";
      const old = await open(e01, other(side));
      await activate();
      const current = await open(v07, side);
      assert.notEqual(old.id, current.id);
      // Accelerate the simulation interval only on the last boot. Recovered
      // rooms must still wait for consent before advancing a single tick.
      await restart(true);
      await open(e01, other(side), old);
      await open(v07, side, current);
    }));
}
