"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { midway, circuit, m04 } = require("./pilot.cjs");

const frame = page => page.frameLocator("[data-demo-frame]");
const bookmark = target => "#play=" + encodeURIComponent(target);
const query = id => "?scenarioId=" + id;
const launch = (p, scenario) => p.basePath + (scenario === circuit ? "/circuit" : "");

async function capture(page, name) {
  if (!process.env.T07_OUTPUT) return;
  fs.mkdirSync(process.env.T07_OUTPUT, { recursive: true });
  await page.screenshot({ path: path.join(process.env.T07_OUTPUT, name + ".png") });
}

async function browserTest(t, p) {
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.diagnostic("Chromium " + browser.version());
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught browser errors");
  });
  return async function profile() {
    const context = await browser.newContext({ serviceWorkers: "block", locale: "en-US",
      viewport: { width: 1600, height: 1000 } });
    context.setDefaultTimeout(12000);
    context.on("weberror", event => errors.push(event.error().message));
    // No synthetic responses, including settings and the public catalog.
    await context.route("**/*", route => new URL(route.request().url()).origin === p.origin
      ? route.continue() : route.abort());
    return context.newPage();
  };
}

async function visit(page, p, hash = "") {
  await page.goto(p.home() + hash);
  const consent = page.locator("[data-keep-essential]").first();
  if (await consent.isVisible()) await consent.click();
}

async function signIn(page, name) {
  const form = page.locator("[data-play-login] .play-login-form");
  const submit = form.locator("button[type=submit]");
  await form.locator("input[type=email]").fill(name + "@example.test");
  await submit.click();
  await form.locator("input[autocomplete=one-time-code]").fill("123456");
  await submit.click();
  await page.locator("[data-pilot-logout]").waitFor();
}

async function play(page, p, scenario, name) {
  await visit(page, p);
  const card = page.locator('[data-scenario-id="' + scenario + '"]');
  await card.waitFor();
  if (scenario === midway && name) {
    await card.scrollIntoViewIfNeeded();
    await capture(page, "01-play");
  }
  const [access] = await Promise.all([
    page.waitForResponse(r => r.url() === p.origin + launch(p, scenario) + "/api/access" + query(scenario)),
    card.click()
  ]);
  assert.equal(access.status(), 200, "Play could not query " + scenario);
  if (scenario === circuit) {
    const options = await access.json();
    assert.equal(options.scenarioId, circuit);
    assert.ok(options.accountSession && options.modes.includes("local"), "T05H must authorize local play for Luna");
  }
  if (name) await signIn(page, name);
  await page.waitForURL(p.home() + bookmark(launch(p, scenario) + "/" + query(scenario)));
}

function room(p, scenario, id) {
  assert.match(id, /^[a-f0-9]{24}$/);
  const base = launch(p, scenario);
  const target = base + "/partida/" + id + query(scenario);
  const url = operation => base + "/api/partida/" + id + "/" + operation + query(scenario);
  return { id, scenario, target, url, hash: bookmark(target) };
}

async function view(page, p, game) {
  await page.waitForURL(p.home() + game.hash);
  await page.waitForFunction(target => document.querySelector("[data-demo-frame]")?.contentWindow.location.href === target,
    p.origin + game.target);
  if (game.scenario === midway) await frame(page).locator("#game-area").waitFor();
}

async function openProfile(page, p, login) {
  await visit(page, p, "#my-games");
  if (login) {
    // Sign in on the destination so no second hash change starts a competing refresh.
    await page.locator("[data-pilot-login]").first().click();
    await signIn(page, login);
  }
}

async function myGames(page, p, games, login) {
  // A hash change can expose the previous list before showAccount clears it.
  // Observe the new top-level request, never a lobby read or a separate probe.
  const endpoint = p.origin + p.basePath + "/api/partidas";
  const [request] = await Promise.all([
    page.waitForRequest(r => r.url() === endpoint && r.method() === "GET" && r.frame() === page.mainFrame()),
    openProfile(page, p, login)
  ]);
  const response = await request.response();
  assert.equal(response?.status(), 200, "Website could not load My Games");
  const { games: rows } = await response.json();
  assert.deepEqual(rows.map(row => [row.id, row.scenario.id]).sort(), games.map(g => [g.id, g.scenario]).sort());
  assert.doesNotMatch(JSON.stringify(rows), /supabase:|@example\.test|seatKey|invite|epoch|secret/i);

  // Website sets the loading status before fetching and clears it only
  // after replacing all entries for a successful, non-empty list.
  await page.locator("[data-profile-games]").waitFor();
  await page.locator("[data-games-status]:empty").waitFor({ state: "attached" });
  const links = page.locator("[data-games-list] a");
  assert.deepEqual((await links.evaluateAll(nodes => nodes.map(n => n.getAttribute("href")))).sort(),
    games.map(game => game.hash).sort());
  for (const game of games) await links.and(page.locator('[href="' + game.hash + '"]')).waitFor();
}

async function reopen(page, p, game) {
  await page.locator('[data-games-list] a[href="' + game.hash + '"]').click();
  await view(page, p, game);
}

// Observe the actual form submission, including the view precondition.
async function submit(page, endpoint, button, status = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.request().method() === "POST" && new URL(r.url()).pathname === endpoint.split("?")[0]),
    button.click()
  ]);
  assert.equal(response.status(), status, endpoint + " returned " + response.status());
  const request = response.request();
  assert.equal(request.headers()["x-midway"], "1");
  assert.match(request.headers()["x-midway-view"], /^[a-f0-9]{32}$/);
  return { input: request.postDataJSON(), result: await response.json() };
}

async function create(page, p, scenario, button) {
  const { input, result } = await submit(page, launch(p, scenario) + "/api/partidas", button, 201);
  assert.equal(input.scenarioId, scenario);
  assert.equal(input.mode, scenario === circuit ? "local" : "pvp");
  assert.equal(result.scenario.id, scenario);
  const game = room(p, scenario, result.id);
  await view(page, p, game);
  return game;
}

async function api(page, p, url, status = 200, data) {
  const response = await page.request.fetch(p.origin + url, {
    method: data ? "POST" : "GET", data, headers: { "X-Midway": "1" }, maxRedirects: 0
  });
  assert.equal(response.status(), status, url + " returned " + response.status());
  const result = await response.json();
  if (status >= 400) {
    assert.ok(Object.keys(result).every(key => ["error", "message"].includes(key)), "Unexpected data in denial");
    assert.doesNotMatch(JSON.stringify(result), /supabase:|@example\.test|seatKey|yorktown|akagi|luna|nube/i);
  }
  return result;
}

async function state(page, p, game) {
  const result = await api(page, p, game.url("estado"));
  assert.equal(result.scenario.id, game.scenario);
  assert.equal(result.roomId, game.id);
  assert.match(result.epoch, /^[a-f0-9]{24}$/);
  assert.doesNotMatch(JSON.stringify(result), /supabase:|@example\.test|"players":|"seats":|seatKey|"secret":/i);
  if (game.scenario === midway) {
    assert.equal(result.definition.sha256, m04);
    assert.ok(Object.values(result.game.flights).every(f => f.side === result.game.human));
    assert.equal(result.game.aircraft, undefined);
  } else {
    assert.equal(result.game.flights, undefined);
    assert.equal(result.game.bases, undefined);
    assert.equal(result.game.organization, undefined);
    assert.equal(result.invitationQuota, undefined);
  }
  return result;
}

async function invite(host, p) {
  const lobby = frame(host);
  await lobby.locator("#new-room:visible").waitFor();
  await lobby.locator("#game-mode").selectOption("pvp");
  await lobby.locator("#lobby-side").selectOption("us");
  const game = await create(host, p, midway, lobby.locator("#new-room button"));
  const link = lobby.locator("#invite-url");
  await link.waitFor();
  const url = new URL(await link.inputValue());
  assert.match(url.hash, /^#invite=[a-f0-9]{48}$/);
  assert.equal(url.origin + url.pathname + url.search, p.origin + game.target);
  return { game, url };
}

async function sponsoredGame(host, guest, p) {
  await play(host, p, midway, "host");
  const { game, url } = await invite(host, p);
  const before = await state(host, p, game);
  assert.equal(before.invitationQuota.used, 0);
  assert.equal(before.invitationQuota.limit, 3);
  assert.equal(before.invitationQuota.scenarioUsed, false);
  await guest.goto(url.href);
  await guest.locator("#account-email").fill("one@example.test");
  await guest.locator("#account-submit").click();
  await guest.locator("#account-code").fill("123456");
  await guest.locator("#account-submit").click();
  await guest.locator("#game-area").waitFor();
  assert.equal(guest.url(), p.origin + game.target);
  const jp = await state(guest, p, game);
  const us = await state(host, p, game);
  assert.equal(jp.game.human, "jp");
  assert.equal(jp.game.bases.yorktown, undefined);
  assert.equal(jp.invitationQuota, undefined);
  assert.equal(us.game.human, "us");
  assert.equal(us.game.bases.akagi, undefined);
  assert.notEqual(us.epoch, jp.epoch);
  assert.equal(us.invite, null);
  assert.deepEqual(us.invitationQuota, { ...before.invitationQuota, used: 1, scenarioUsed: true });
  await frame(host).locator("#invite-url").waitFor({ state: "hidden" });
  await frame(host).locator("#invitation-quota").filter({ hasText: "1/3" }).waitFor();
  await capture(host, "02-sponsored");
  await myGames(guest, p, [game]);
  await reopen(guest, p, game);
  await capture(guest, "03-guest");
  assert.deepEqual((await state(host, p, game)).invitationQuota, us.invitationQuota);
  return game;
}

async function secondInvitation(host, guest, p) {
  await play(host, p, midway);
  const { game, url } = await invite(host, p);
  const [denied] = await Promise.all([
    guest.waitForResponse(r => r.request().method() === "POST" && r.url() === p.origin + game.url("entrar")),
    guest.goto(url.href)
  ]);
  assert.equal(denied.status(), 409);
  assert.equal((await denied.json()).error, "invitation_scenario");
  const after = await state(host, p, game);
  assert.equal(after.joined, false);
  assert.equal(after.invitationQuota.used, 1);
}

module.exports = { frame, capture, browserTest, play, myGames, reopen, submit, create,
  api, state, sponsoredGame, secondInvitation };
