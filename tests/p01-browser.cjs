"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { before, after, test } = require("node:test");
const { chromium } = require("playwright");
const { fixture, midway, playtest } = require("./fixtures/p01/session.cjs");

const frame = page => page.frameLocator("[data-demo-frame]");
const sideName = { us: "United States", jp: "Japan" };
const email = { us: "host@example.test", jp: "one@example.test" };

async function home(page, url) {
  await page.goto(url);
  await page.locator("[data-keep-essential]").first().click();
  await page.locator("[data-pilot-login]").first().waitFor();
}

async function signIn(page, side) {
  const form = page.locator("[data-play-login] .play-login-form");
  await form.locator("input[type=email]").fill(email[side]);
  await form.locator("button[type=submit]").click();
  await form.locator("[autocomplete=one-time-code]").fill("123456");
  await form.locator("button[type=submit]").click();
  await page.locator("[data-pilot-email]").filter({ hasText: email[side] }).waitFor();
}

async function order(page, action) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/orden")),
    action()
  ]);
  assert.equal(response.status(), 200);
  return response.json();
}

async function agree(host, guest, paused, guestView = guest) {
  const verb = paused ? "pause" : "resume";
  const request = await order(host, () => frame(host).locator("#pause").filter({ hasText: "Request " + verb }).click());
  assert.equal(request.pauseVote, "us");
  assert.equal(request.paused, !paused);
  const accepted = await order(guest, () => guestView.locator("#pause").filter({ hasText: "Accept " + verb }).click());
  assert.equal(accepted.paused, paused);
  assert.equal(accepted.pauseVote, null);
  return accepted;
}

async function split(page) {
  const us = frame(page);
  await us.locator('#fleet [data-base="yorktown"] .base-toggle').click();
  await us.locator('#fleet [data-unit="yorktown-wildcat-1"]').press("Enter");
  const button = key => us.locator('#actions [data-key="' + key + '"]');
  await button("organization").press("Enter");
  await button("split").press("Enter");
  await us.locator("#order-count").fill("2");
  await button("organizationReview").press("Enter");
  const result = await order(page, () => button("organizationConfirm").press("Enter"));
  const child = Object.values(result.game.flights).find(f => f.counter?.parentId === "yorktown-wildcat-1");
  assert.equal(child.count, 2);
  return child.id;
}

async function exercise(p, pilots) {
  const errors = [];
  async function profile() {
    const context = await browser.newContext({ locale: "en-US", viewport: { width: 1440, height: 900 } });
    context.setDefaultTimeout(10000);
    context.on("weberror", event => errors.push(event.error().message));
    context.on("request", request => {
      const url = new URL(request.url());
      if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1") errors.push(url.origin);
    });
    return context.newPage();
  }
  const host = await profile(), guest = await profile();
  const us = frame(host);
  await home(host, p.home);
  await host.locator('[data-scenario-id="' + midway + '"]').press("Enter");
  await signIn(host, "us");
  await us.locator("#new-room").waitFor();
  await us.locator("#game-mode").selectOption("pvp");
  await us.locator("#lobby-side").selectOption("us");
  await us.locator("#lobby-speed").selectOption("4");
  await us.locator("#new-room button").click();
  await us.locator("#invite-url").waitFor();
  const invite = new URL(await us.locator("#invite-url").inputValue());
  assert.ok(invite.href.startsWith(p.base + "partida/"));
  assert.match(invite.hash, /^#invite=[a-f0-9]{48}$/);
  assert.equal(invite.search, "?scenarioId=" + midway);
  const id = invite.pathname.split("/").at(-1);
  const api = () => p.base + "api/partida/" + id + "/";
  const room = () => p.base + "partida/" + id + invite.search;
  const bookmark = () => "#play=" + encodeURIComponent(new URL(room()).pathname + invite.search);
  assert.equal(new URL(host.url()).hash, bookmark());
  async function denied(page, seatCookie = false) {
    const response = await page.request.get(api() + "estado");
    assert.equal(response.status(), seatCookie ? 403 : 401);
    assert.deepEqual(await response.json(), { error: seatCookie ? "access" : "seat" });
  }
  await denied(guest);
  await guest.goto(invite.href);
  await guest.locator("#account-email").fill(email.jp);
  await guest.locator("#account-submit").click();
  await guest.locator("#account-code").fill("123456");
  await guest.locator("#account-submit").click();
  await guest.locator("#game-area").waitFor();
  assert.equal(guest.url(), room());
  await us.locator("#invite-url").waitFor({ state: "hidden" });
  assert.equal(await us.locator("#side").inputValue(), "us");
  assert.equal(await guest.locator("#side").inputValue(), "jp");

  async function view(page, side) {
    const response = await page.request.get(api() + "estado");
    assert.equal(response.status(), 200);
    const state = await response.json();
    assert.equal(state.roomId, id);
    assert.equal(state.definition.sha256, p.expected);
    assert.equal(state.scenario.id, midway);
    assert.equal(state.mode, "pvp");
    assert.equal(state.joined, true);
    assert.equal(state.invite, null);
    assert.equal(state.invitationQuota?.used, side === "us" ? 1 : undefined);
    const { game } = state;
    assert.equal(game.human, side);
    assert.deepEqual(Object.keys(game.intel), [side]);
    assert.deepEqual(Object.keys(game.events), [side]);
    const flights = Object.values(game.flights);
    assert.ok(flights.length && flights.every(f => f.side === side));
    assert.equal(Boolean(game.organization), pilots);
    assert.equal(Array.isArray(game.operationalGroups), pilots);
    return state;
  }

  const part = pilots && await split(host);
  const ready = await order(host, () => us.locator("#start").press("Enter"));
  assert.equal(ready.game.phase, "setup");
  assert.deepEqual(ready.ready, { us: true, jp: false });
  await guest.locator("#room-status").filter({ hasText: "Your opponent is ready" }).waitFor();
  const started = await order(guest, () => guest.locator("#start").click());
  assert.equal(started.game.phase, "play");
  await us.locator("#clock").filter({ hasNotText: "04:30" }).waitFor();
  const paused = await agree(host, guest, true);
  assert.equal(paused.pauseReason, "agreed");
  assert.ok(paused.game.time > started.game.time);
  await us.locator("#room-status").filter({ hasText: "Game paused" }).waitFor();
  const saved = { us: await view(host, "us"), jp: await view(guest, "jp") };
  if (part) {
    assert.equal(saved.us.game.flights[part].count, 2);
    assert.ok(!saved.jp.game.flights[part]);
  }

  // Leave via Website and open My Games as the guest from the direct client.
  await host.locator('#midway-demo a[href="#scenarios-title"]').click();
  await host.locator('a[href="#my-games"]').click();
  await guest.goto(p.home);
  await guest.locator("[data-keep-essential]").first().click();
  await guest.locator('a[href="#my-games"]').click();
  async function listed(page, side) {
    const link = page.locator("[data-games-list] a");
    await link.filter({ hasText: sideName[side] }).waitFor();
    assert.equal(await link.count(), 1);
    assert.equal(await link.getAttribute("href"), bookmark());
    assert.match(await link.innerText(), /Midway .*Multiplayer .*In progress/);
    return link;
  }
  await listed(host, "us");
  await listed(guest, "jp");
  await guest.locator("[data-pilot-logout]").click();
  await guest.locator("[data-pilot-login]").first().waitFor();
  await denied(guest, true);
  assert.equal(await guest.locator("[data-games-list] a").count(), 0);
  // Keep the host cookie to exercise reauthentication even without signing out.
  await host.goto("about:blank");
  await guest.goto("about:blank");
  await p.restart();

  for (const [page, side] of [[host, "us"], [guest, "jp"]]) {
    await home(page, p.home);
    await denied(page);
    await page.locator("[data-pilot-login]").first().click();
    await signIn(page, side);
    await (await listed(page, side)).click();
    await frame(page).locator("#game-area").waitFor();
    assert.equal(new URL(page.url()).hash, bookmark());
    const restored = await view(page, side);
    assert.notEqual(restored.epoch, saved[side].epoch);
    assert.equal(restored.paused, true);
    assert.deepEqual(restored.game, saved[side].game);
    assert.equal(restored.revision, saved[side].revision);
    assert.deepEqual(restored.invitationQuota, saved[side].invitationQuota);
  }
  for (const [page, side] of [[host, "us"], [guest, "jp"]]) {
    await frame(page).locator("#pause:enabled").filter({ hasText: "Request resume" }).waitFor();
    if (output) {
      const name = (pilots ? "pilots-" : "standard-") + side + ".png";
      await page.screenshot({ path: path.join(output, name) });
    }
  }
  await agree(host, guest, false, frame(guest));

  // The host can create another room. The original invitation only
  // entitled the guest to the first one.
  await us.locator("#reset").click();
  await us.locator("#reset-confirm").click();
  await us.locator("#new-room").waitFor();
  await us.locator("#game-mode").selectOption("pvp");
  await us.locator("#new-room button").click();
  await us.locator("#invite-url").waitFor();
  const other = new URL(await us.locator("#invite-url").inputValue()).pathname.split("/").at(-1);
  assert.notEqual(other, id);
  await guest.locator('a[href="#my-games"]').click();
  await listed(guest, "jp");
  const inaccessible = await guest.request.get(p.base + "api/partida/" + other + "/estado");
  assert.equal(inaccessible.status(), 401);
  assert.deepEqual(await inaccessible.json(), { error: "seat" });
  assert.deepEqual(errors, []);
}

let browser, output;
before(async () => {
  if (process.env.P01_OUTPUT) output = fs.mkdtempSync(path.join(process.env.P01_OUTPUT, "p01-"));
  browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
});
after(() => browser?.close());

for (const pilots of [false, true]) {
  test("P01 two-profile Play, agreed pause, My Games and restart " + (pilots ? "with both pilots" : "by default"),
    { timeout: 150000 }, async t => {
      const flags = pilots ? ["--organization", "--grouping"] : [];
      const input = fixture(t);
      input.env.MIDWAY_V07_REFERENCE_ASSETS = "1";
      await playtest(t, input, flags, async p => {
        try {
          t.diagnostic("Chromium " + browser.version());
          await exercise(p, pilots);
        } finally {
          await Promise.all(browser.contexts().map(context => context.close()));
        }
      });
    });
}
