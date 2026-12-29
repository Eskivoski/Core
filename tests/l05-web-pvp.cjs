"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { service, definition, prefix } = require("./fixtures/l05/service.cjs");

const fast = process.env.L05_FAST === "1";
const v17 = process.env.L05_V17 === "1";
const organization = process.env.MIDWAY_REMOTE_ORGANIZATION === "1";
const grouping = process.env.MIDWAY_REMOTE_GROUPING === "1";
// Organization records deployment before the regular minute-zero frame.
const lastIndex = organization ? 421 : 420;
const desktop = { width: 1440, height: 900 };
const mobile = { width: 390, height: 844 };
const frame = page => page.frameLocator("[data-demo-frame]");
const sideName = { us: "United States", jp: "Japan" };
const scenario = "midway-1942";
const kate = "kaga-kate-1";
const zero = "kaga-zero-1";
const wildcat = "yorktown-wildcat-1";
const catalina = "midway-pby-1";
const orderButton = (scope, key) => scope.locator('#actions button[data-key="' + key + '"]');

async function selectFlight(scope, base, id) {
  await scope.locator("#tab-units").click();
  const row = scope.locator('#fleet button[data-unit="' + id + '"]');
  if (!await row.isVisible()) await scope.locator('#fleet [data-base="' + base + '"] .base-toggle').click();
  if (await row.getAttribute("aria-pressed") === "true") await scope.locator("#close-selection").click();
  await row.press("Enter");
  assert.equal(await row.getAttribute("aria-pressed"), "true");
}

async function profile(browser, origin, issues) {
  const context = await browser.newContext({ locale: "en-US", viewport: desktop,
    ignoreHTTPSErrors: true, serviceWorkers: "block" });
  context.setDefaultTimeout(15000);
  context.on("weberror", () => issues.add("browser error"));
  // Only deny foreign requests. No handler for any same-origin response.
  await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => {
    issues.add("foreign request");
    return route.abort();
  });
  context.on("request", req => {
    if (new URL(req.url()).pathname.endsWith("/access/session")) issues.add("pilot login");
  });
  context.on("response", res => {
    if (res.status() >= 500) issues.add("service failure");
    if (res.status() >= 400 && !["xhr", "fetch"].includes(res.request().resourceType())) issues.add("broken asset");
  });
  return context.newPage();
}

async function home(page, origin, firstVisit = true) {
  const response = await page.goto(origin);
  assert.equal(response.status(), 200);
  if (firstVisit) await page.locator("[data-keep-essential]").first().click();
}

async function websiteGames(page) {
  const header = page.getByRole("button", { name: "Website header" });
  if (await header.isVisible() && await header.getAttribute("aria-expanded") === "false") {
    await header.press("Enter");
  }
  const link = page.locator('a[href="#my-games"]');
  await link.waitFor();
  await link.press("Enter");
  await page.waitForURL(url => url.hash === "#my-games");
}

async function signIn(page, inbox, role, room = null) {
  const email = role + "@example.test";
  const form = room ? room.locator("#account-login:not([hidden])") : page.locator("[data-play-login] .play-login-form");
  const submit = form.locator("button[type=submit]");
  const code = form.locator("[autocomplete=one-time-code]");
  await form.locator("input[type=email]").fill(email);
  await responseTo(page, "send", () => submit.click());
  await code.waitFor();
  await form.locator("[autocomplete=one-time-code]:focus").waitFor();
  assert.ok(inbox.has(email));
  if (room && role === "guest") {
    // The failed attempt must leave the same invitation and form usable.
    const url = page.url();
    await code.fill(String(Number(inbox.get(email)) - 1).padStart(6, "0"));
    await responseTo(page, "verify", () => submit.click(), 400);
    await room.locator("#lobby-status").filter({ hasText: /could not be verified/ }).waitFor();
    assert.ok(page.url() === url && inbox.has(email));
    assert.equal(await room.locator("#game-area").isVisible(), false);
  }
  await code.fill(inbox.get(email));
  await responseTo(page, "verify", () => submit.click());
}

async function invitationForm(scope, viewport) {
  await scope.locator("#account-email").waitFor();
  for (const [locale, invitation] of [["es", "invitación"], ["de", "Einladung"], ["pt-BR", "convite"],
    ["zh-CN", "邀请"], ["en", "invitation"]]) {
    await scope.locator("#lobby-language").selectOption(locale);
    const status = scope.locator("#lobby-status");
    const prompt = await status.innerText();
    assert.ok(prompt.includes(invitation) && prompt.includes(await scope.locator("#account-submit").innerText()));
    assert.ok(await status.evaluate(node => {
      const bounds = node.getBoundingClientRect();
      return bounds.left >= 0 && bounds.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth &&
        parseFloat(getComputedStyle(node).fontSize) >= 16;
    }));
  }
  await scope.locator("#lobby-language").press("Tab");
  await scope.locator("#open-review:focus-visible").press("Tab");
  await scope.locator("#account-email:focus-visible").waitFor();
  if (viewport === mobile) {
    for (const id of ["account-email", "account-submit"]) {
      assert.ok((await scope.locator("#" + id).boundingBox()).height >= 44);
    }
  }
}

async function responseTo(page, endpoint, action, expected = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/" + endpoint) &&
      r.request().method() === "POST"), action()
  ]).catch(error => {
    // Only the fixed operation name is safe to include in a failure report.
    error.operation = endpoint;
    throw error;
  });
  assert.equal(response.status(), expected);
  return response.json();
}

async function get(page, url, status = 200) {
  const pathname = new URL(url).pathname;
  const headers = {};
  if (status === 200 && pathname.endsWith("/estado")) {
    // A reentry, return link or restart can replace the frame and its controller.
    const poll = await page.waitForResponse(response => response.ok() && new URL(response.url()).pathname === pathname);
    const control = await poll.request().headerValue("x-midway-control");
    assert.ok(control);
    headers["X-Midway-Control"] = control;
  }
  const response = await page.request.get(url, { maxRedirects: 0, headers });
  assert.equal(response.status(), status);
  const data = await response.json();
  await response.dispose();
  return data;
}

async function agree(host, guest, jp, paused) {
  const verb = paused ? "pause" : "resume";
  const request = await responseTo(host, "orden", () =>
    frame(host).locator("#pause").filter({ hasText: "Request " + verb }).click());
  assert.equal(request.pauseVote, "us");
  assert.equal(request.paused, !paused);
  const result = await responseTo(guest, "orden", () =>
    jp.locator("#pause").filter({ hasText: "Accept " + verb }).click());
  assert.equal(result.pauseVote, null);
  assert.equal(result.paused, paused);
  return result;
}

async function course(page, view, key, fraction) {
  await view.locator('#fleet [data-unit="' + key + '"]').press("Enter");
  await view.locator('#actions [data-key="route"]').press("Enter");
  const map = view.locator("#map");
  const { width, height } = await map.boundingBox();
  await map.click({ position: { x: Math.floor(width * fraction), y: Math.floor(height * 0.4) } });
  const result = await responseTo(page, "orden", () => view.locator('#actions [data-key="confirm"]').click());
  assert.equal(result.game.bases[key].route.length, 1);
}

async function airMissions(host, guest, us, jp, step) {
  const order = (page, action) => responseTo(page, "orden", action);
  const command = async (page, scope, key) => {
    step("Submit flight order " + key);
    const button = orderButton(scope, key);
    await button.waitFor();
    assert.ok(await button.isEnabled(), key);
    return order(page, () => button.press("Enter"));
  };
  await selectFlight(jp, "kaga", kate);
  assert.deepEqual((await command(guest, jp, "flightLevel:1")).accepted, [kate]);
  assert.deepEqual((await command(guest, jp, "flightSpeed:maximum")).accepted, [kate]);
  const val = "kaga-val-1";
  await jp.locator('#fleet button[data-unit="' + val + '"]').click({ modifiers: ["Shift"] });
  await orderButton(jp, "attack").press("Enter");
  await orderButton(jp, "midway").click();
  const strike = await command(guest, jp, "confirm");
  assert.deepEqual(strike.accepted, [kate, val]);
  assert.ok(strike.game.flights[kate].package != null);
  await selectFlight(jp, "kaga", kate);
  const priority = await command(guest, jp, "launchPriority");
  assert.equal(priority.game.flights[kate].launchPriority, true);
  await jp.locator(".order-forecast").filter({ hasText: "Launch prioritized" }).waitFor();

  await selectFlight(jp, "kaga", zero);
  await orderButton(jp, "escort").press("Enter");
  await jp.locator('#fleet button[data-unit="' + kate + '"]').press("Enter");
  const escort = await command(guest, jp, "confirm");
  assert.deepEqual(escort.accepted, [zero]);
  assert.equal(escort.game.flights[zero].order.escortPackage, strike.game.flights[kate].package);

  await selectFlight(us, "yorktown", wildcat);
  await orderButton(us, "flightLevel:0").waitFor();
  const patrol = await command(host, us, "patrol");
  assert.deepEqual(patrol.accepted, [wildcat]);
  assert.equal(patrol.game.flights[wildcat].order.kind, "patrol");
  assert.ok(!patrol.game.flights[kate] && !priority.game.flights[wildcat]);

  await selectFlight(us, "midway", catalina);
  await orderButton(us, "route").press("Enter");
  for (const [x, y] of [[5, 5], [270, 195], [5, 195]]) {
    await us.locator(".order-point [name=X]").fill(String(x));
    await us.locator(".order-point [name=Y]").fill(String(y));
    await us.locator(".order-point button").click();
  }
  await us.locator("#actions").filter({ hasText: /fuel.*return/i }).waitFor();
  assert.deepEqual((await command(host, us, "confirm")).accepted, [catalina]);
}

async function roster(view, side) {
  const factions = await view.locator("#fleet[data-faction]").evaluateAll(nodes =>
    [...new Set(nodes.map(node => node.dataset.faction))]);
  assert.deepEqual(factions, [side]);
}

async function review(page, side, id) {
  const view = frame(page);
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === prefix + "/api/partida/" + id + "/repeticion"),
    view.locator("#replay-toggle").press("Enter")
  ]);
  assert.equal(response.status(), 200);
  const viewer = view.frameLocator("#battle-review iframe");
  const track = viewer.locator("#replay-position");
  const selector = viewer.locator("#replay-view");
  await track.waitFor();
  assert.equal(await selector.inputValue(), side);
  assert.equal(await track.getAttribute("max"), String(lastIndex));
  assert.equal(await track.inputValue(), "0");
  await roster(viewer, side);
  await track.press("ArrowRight");
  assert.equal(await track.inputValue(), "1");
  await selector.selectOption(side === "us" ? "jp" : "us");
  await roster(viewer, side === "us" ? "jp" : "us");
  await track.press("End");
  assert.equal(await track.inputValue(), String(lastIndex));
  assert.equal(await viewer.locator("#replay-time").innerText(), "11:30:00");
  // Large replays can exceed Chromium's DevTools response buffer. Read the
  // same endpoint with this context's session after exercising the controls.
  const replay = await get(page, response.url());
  assert.equal(replay.roomId, id);
  assert.equal(replay.definition.sha256, definition);
  assert.equal(replay.frames.length, lastIndex + 1);
  assert.equal(replay.frames[0].time, 0);
  assert.ok(replay.frames.slice(-421).every((f, index) => f.time === index));
  if (v17) {
    const strike = replay.frames.flatMap(f => f.flights)
      .find(g => g.id === kate && g.payload === "bombs" && g.maxSpeed && g.state === "air");
    assert.ok(strike);
    assert.ok(replay.reports.some(report => report.side === "jp" &&
      ["evStrike", "evStrikeDestroyedBase"].includes(report.key) &&
      report.args[0]?.title === strike.name.title && report.args[0]?.number === strike.name.number));
    assert.ok(replay.frames.some(f => f.flights.some(g => g.id === zero && g.airborne.some(e => e.kind === "escort"))));
    assert.ok(replay.frames.some(f => f.flights.some(g => g.id === wildcat && g.flightLevel === 2 &&
      g.airborne.some(e => e.kind === "patrol" && e.ammo === 10 && e.levelChangeAt > f.time))));
  }
  await view.locator("#close-review").click();
  return createHash("sha256").update(JSON.stringify(replay)).digest("hex");
}

async function exercise(browser, { origin, entry, inbox, restart }, step) {
  const base = origin + prefix + "/";
  const issues = new Set();
  const host = await profile(browser, origin, issues);
  const currentHost = await profile(browser, origin, issues);
  // Keep the copied value in the test process, off the system clipboard.
  let copied;
  for (const page of [host, currentHost]) {
    await page.exposeFunction("captureCopy", value => { copied = value; });
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: window.captureCopy } });
    });
  }
  const guest = await profile(browser, origin, issues);
  const us = frame(host);
  const jp = frame(guest);
  async function createRoom(page, role, side = "us") {
    await home(page, origin);
    await page.locator('[data-scenario-id="midway-1942"]').press("Enter");
    await signIn(page, inbox, role);
    assert.ok((await get(page, base + "api/access")).modes.includes("pvp"));
    const us = frame(page);
    await us.locator("#new-room:not([hidden])").waitFor();
    await us.locator("#game-mode").selectOption({ label: "Two players" });
    const sides = us.locator("#lobby-side");
    assert.deepEqual(await sides.locator("option").evaluateAll(options =>
      options.map(option => [option.value, option.textContent])), [["us", "United States"], ["jp", "Japan"]]);
    await sides.selectOption(side);
    await us.locator("#lobby-speed").selectOption("4");
    const { id } = await responseTo(page, "partidas", () => us.locator("#new-room button").click(), 201);
    const room = base + "partida/" + id + "?scenarioId=" + scenario;
    const bookmark = "#play=" + encodeURIComponent(room.slice(origin.length));
    assert.equal((await get(page, base + "api/partidas")).games.find(row => row.id === id).mode, "pvp");
    await us.locator("#share-games").waitFor();
    assert.equal(await us.locator("#invite-url:visible, #copy-invite:visible").count(), 0);
    assert.equal(new URL(page.url()).hash, bookmark);
    await responseTo(page, "release-control", () => us.locator("#share-games").click());
    return { id, room, bookmark };
  }
  async function copyLink(kind, target, page = host) {
    const name = kind === "invite" ? "Copy invitation" : "Copy return link";
    copied = null;
    const response = await responseTo(page, "link", () => page.getByRole("button", { name }).click());
    await page.locator("[data-games-list] [role=status]").filter({ hasText: "Link copied" }).waitFor();
    assert.ok(response.kind === kind && /^[a-f0-9]{64}$/.test(response.token));
    assert.ok(copied === origin + "/" + target + "&" + kind + "=" + response.token);
    assert.ok(new URL(page.url()).hash === "#my-games" && !(await page.content()).includes(response.token));
    return copied;
  }
  const historical = (room, link) => room + "#" + new URL(link).hash.split("&")[1];

  async function sharedRoom(page, bookmark, side, returning = false) {
    const scope = frame(page);
    // Unloading a previous document can race its keepalive release. A live
    // lease must still require the account holder to approve the transfer.
    if (returning) {
      const transfer = scope.locator("#view-control-transfer");
      await transfer.or(scope.locator("#game-area")).filter({ visible: true }).waitFor();
      if (await transfer.isVisible()) await responseTo(page, "entrar", () => transfer.click());
    }
    await scope.locator("#game-area").waitFor();
    assert.ok(page.url() === origin + "/" + bookmark);
    assert.equal(await page.locator("[data-demo-frame]").count(), 1);
    assert.equal(await page.locator("#game-area").count(), 0);
    assert.equal(await scope.locator("#side").inputValue(), side);
    assert.ok((await scope.locator("#room-edition").innerText()).includes(sideName[side]));
  }

  step("Current invitation, two seats in Website and host-only deletion on " + entry);
  const current = await createRoom(currentHost, "current-host", "jp");
  const currentInvite = await copyLink("invite", current.bookmark, currentHost);
  await currentHost.locator("[data-games-list] a").click();
  const currentGuest = await profile(browser, origin, issues);
  await home(currentGuest, origin);
  await currentGuest.goto(currentInvite);
  await signIn(currentGuest, inbox, "current-guest", frame(currentGuest));
  await sharedRoom(currentGuest, current.bookmark, "us");
  await sharedRoom(currentHost, current.bookmark, "jp");
  const guestView = (await currentGuest.request.get(base + "api/access")).headers()["x-midway-view"];
  const rejected = await currentGuest.request.post(base + "api/partida/" + current.id + "/delete", {
    headers: { "X-Midway": "1", "X-Midway-View": guestView }, data: { scenarioId: scenario, confirm: true }
  });
  assert.equal(rejected.status(), 403);
  step("Cancel and confirm a saved game switch through Website");
  const sourceBoard = frame(currentHost);
  const accountView = (await currentHost.request.get(base + "api/access")).headers()["x-midway-view"];
  const requestHeaders = { "X-Midway": "1", "X-Midway-View": accountView };
  const draft = await currentHost.request.post(base + "api/partidas", {
    headers: requestHeaders, data: { scenarioId: scenario, mode: "ai", side: "us", speed: 1 }
  });
  assert.equal(draft.status(), 201);
  const { id: draftId } = await draft.json();
  const draftBookmark = "#play=" + encodeURIComponent(prefix + "/partida/" + draftId + "?scenarioId=" + scenario);
  async function reviewSwitch() {
    await sourceBoard.locator("#switch-games").click();
    await sourceBoard.locator("#switch-list button").click();
    await sourceBoard.locator("#switch-review").waitFor();
  }
  await reviewSwitch();
  await sourceBoard.locator("#switch-cancel").click();
  assert.equal(new URL(currentHost.url()).hash, current.bookmark);
  await reviewSwitch();
  await responseTo(currentHost, "switch-room", () => sourceBoard.locator("#switch-confirm").click());
  await currentHost.waitForURL(origin + "/" + draftBookmark);
  await currentHost.waitForFunction(id => document.querySelector("[data-demo-frame]")?.contentWindow?.location.pathname.endsWith("/" + id), draftId);
  await sharedRoom(currentHost, draftBookmark, "us");
  await frame(currentGuest).locator("#room-status").filter({ hasText: "Your opponent has left." }).waitFor();
  const oldRoomTab = await currentHost.context().newPage();
  await oldRoomTab.goto(origin + "/" + current.bookmark);
  const oldBoard = frame(oldRoomTab);
  await oldBoard.locator("#view-control-title").filter({ hasText: "You have another active game." }).waitFor();
  assert.equal(await oldBoard.locator("#view-control-transfer").isVisible(), false);
  assert.equal(await oldBoard.locator("#game-area").isVisible(), false);
  await oldRoomTab.close();
  await reviewSwitch();
  await responseTo(currentHost, "switch-room", () => sourceBoard.locator("#switch-confirm").click());
  await currentHost.waitForURL(origin + "/" + current.bookmark);
  await currentHost.waitForFunction(id => document.querySelector("[data-demo-frame]")?.contentWindow?.location.pathname.endsWith("/" + id), current.id);
  await sharedRoom(currentHost, current.bookmark, "jp");
  const discarded = await currentHost.request.post(base + "api/partida/" + draftId + "/delete", {
    headers: requestHeaders, data: { scenarioId: scenario, confirm: true }
  });
  assert.equal(discarded.status(), 200);
  await currentGuest.context().close();
  await websiteGames(currentHost);
  await currentHost.getByRole("button", { name: "Delete game", exact: true }).click();
  const deleted = await responseTo(currentHost, "delete", () => currentHost.locator("[data-delete]").click());
  assert.equal(deleted.deleted, true);
  await currentHost.getByText(/^Game deleted\./).waitFor();
  await currentHost.context().close();

  step("Copy and reuse an invitation from My Games");
  const { id, room, bookmark } = await createRoom(host, "host");
  const api = base + "api/partida/" + id + "/";
  const invite = await copyLink("invite", bookmark);
  assert.ok(await copyLink("invite", bookmark) === invite);
  await (await listed(host, "us", "Waiting for opponent")).click();
  await sharedRoom(host, bookmark, "us");
  assert.equal((await get(host, api + "estado", 400)).error, "control_view");
  assert.equal((await get(host, api + "estado")).invitationQuota.used, 0);

  step("Historical invitation and signed-out guest");
  assert.equal((await get(guest, base + "api/access")).signedIn, false);
  assert.equal((await get(guest, api + "estado", 401)).error, "seat");
  await home(guest, origin);
  await guest.setViewportSize(mobile);
  await guest.goto(historical(room, invite));
  await invitationForm(jp, mobile);
  assert.ok(guest.url() === origin + "/" + bookmark);
  const admitted = await responseTo(guest, "entrar", () => signIn(guest, inbox, "guest", jp));
  assert.equal(admitted.game.human, "jp");
  await sharedRoom(guest, bookmark, "jp");
  await sharedRoom(host, bookmark, "us");
  await guest.setViewportSize(desktop);
  await us.locator("#share-games").waitFor({ state: "hidden" });
  assert.match(await us.locator("#invitation-quota").innerText(), /1\/3/);
  assert.equal(await us.locator("#side").inputValue(), "us");
  assert.equal(await jp.locator("#side").inputValue(), "jp");
  assert.deepEqual((await get(guest, base + "api/access")).modes, ["demo"]);

  async function view(page, side) {
    const state = await get(page, api + "estado");
    assert.equal(state.roomId, id);
    assert.equal(state.definition.sha256, definition);
    assert.equal(state.scenario.id, scenario);
    assert.equal(state.mode, "pvp");
    assert.equal(state.speed, 4);
    assert.equal(state.joined, true);
    assert.equal(state.invite, null);
    assert.equal(state.invitationQuota?.used, side === "us" ? 1 : undefined);
    const { game } = state;
    assert.equal(game.human, side);
    assert.deepEqual(Object.keys(game.intel), [side]);
    assert.deepEqual(Object.keys(game.events), [side]);
    const flights = Object.values(game.flights);
    assert.ok(flights.length && flights.every(f => f.side === side));
    assert.ok(Object.values(game.bases).every(b => b.side === side || b.id === "midway"));
    assert.equal(Boolean(game.organization), organization);
    assert.equal(Array.isArray(game.operationalGroups), grouping);
    return state;
  }

  step("Spent invitation in a third profile");
  const third = await profile(browser, origin, issues);
  const thirdRoom = frame(third);
  await home(third, origin);
  await third.goto(invite);
  await invitationForm(thirdRoom, desktop);
  const denied = await responseTo(third, "entrar", () => signIn(third, inbox, "third", thirdRoom), 403);
  assert.equal(denied.error, "invite");
  await thirdRoom.locator("#lobby-status").filter({ hasText: /used or is invalid/ }).waitFor();
  assert.equal(await thirdRoom.locator("#game-area").isVisible(), false);
  assert.deepEqual((await get(third, base + "api/partidas")).games, []);
  assert.equal((await get(third, api + "estado", 401)).error, "seat");
  assert.equal(inbox.size, 0);

  step("Malformed fragments and tokenless direct room access");
  await third.goto(room + "#invite=invalid");
  await third.locator("#lobby-status").filter({ hasText: /valid invitation/ }).waitFor();
  assert.equal(third.url(), room);
  assert.equal(await third.locator("#game-area").isVisible(), false);
  // Reload the direct path from a different document after Core removes the malformed fragment.
  await home(third, origin, false);
  await third.goto(room);
  await third.getByText("This game is unavailable for your account.", { exact: true }).waitFor();
  assert.equal(new URL(third.url()).hash, bookmark);
  step("Direct room navigation and reopening through My Games");
  await guest.goto(room);
  await sharedRoom(guest, bookmark, "jp", true);
  await websiteGames(guest);
  await guest.locator("#game-" + id).click();
  await sharedRoom(guest, bookmark, "jp", true);

  step("Private deployment and both ready votes");
  for (const [page, side, scope] of [[host, "us", us], [guest, "jp", jp]]) {
    assert.equal((await view(page, side)).game.phase, "setup");
    await roster(scope, side);
    assert.equal((await get(page, api + "repeticion", 403)).error, "unfinished");
  }
  const ready = await responseTo(host, "orden", () => us.locator("#start").press("Enter"));
  assert.equal(ready.game.phase, "setup");
  assert.deepEqual(ready.ready, { us: true, jp: false });
  await jp.locator("#room-status").filter({ hasText: "Your opponent is ready" }).waitFor();
  assert.equal((await view(guest, "jp")).game.time, 0);
  const started = await responseTo(guest, "orden", () => jp.locator("#start").click());
  assert.equal(started.game.phase, "play");
  for (const scope of [us, jp]) await scope.locator("#clock").filter({ hasNotText: "04:30" }).waitFor();

  step("Agreed pause and one course per side");
  const paused = await agree(host, guest, jp, true);
  assert.equal(paused.pauseReason, "agreed");
  assert.ok(paused.game.time > 0);
  await us.locator("#room-status").filter({ hasText: "Game paused" }).waitFor();
  await course(host, us, "yorktown", 0.65);
  await course(guest, jp, "akagi", 0.35);
  assert.equal((await view(host, "us")).game.time, paused.game.time);
  assert.equal((await view(guest, "jp")).game.time, paused.game.time);
  if (v17) {
    step("Browser flight orders for both seats and an advisory search fuel warning");
    await airMissions(host, guest, us, jp, step);
  }
  await agree(host, guest, jp, false);

  async function listed(page, side, phase = "Paused") {
    const link = page.locator("[data-games-list] a");
    await link.filter({ hasText: sideName[side] }).filter({ hasText: phase }).waitFor();
    assert.equal(await link.count(), 1);
    assert.equal(await link.getAttribute("href"), bookmark);
    assert.match(await link.innerText(), /Midway[\s\S]*Multiplayer/);
    const actions = page.locator("[data-games-list]");
    if (side === "jp") assert.equal(await actions.locator("button").count(), 0);
    if (phase === "Finished") assert.equal(await actions.getByRole("button", { name: /copy/i }).count(), 0);
    return link;
  }

  if (v17) {
    step("Private payload, ammunition and an in-flight altitude change");
    await selectFlight(jp, "kaga", kate);
    await jp.locator("#actions").filter({ hasText: /bombs/i }).waitFor({ timeout: 90000 });
    await selectFlight(us, "yorktown", wildcat);
    await us.locator("#actions").filter({ hasText: /low/i }).waitFor();
    const change = await responseTo(host, "orden", () => orderButton(us, "flightLevel:2").press("Enter"));
    assert.deepEqual(change.accepted, [wildcat]);
    const flight = change.game.flights[wildcat].elements[0];
    assert.equal(flight.ammo, 10);
    assert.equal(flight.levelTarget, 2);
    assert.ok(flight.levelChangeAt > change.game.time);
  }
  step("Guest disconnect, automatic pause and My Games");
  await guest.goto("about:blank");
  await us.locator("#room-status").filter({ hasText: "Opponent disconnected" }).waitFor({ timeout: 25000 });
  const disconnected = await view(host, "us");
  assert.equal(disconnected.paused, true);
  assert.equal(disconnected.pauseReason, "disconnect");
  assert.equal(disconnected.rivalConnected, false);
  assert.ok(disconnected.game.time > paused.game.time);
  await home(guest, origin, false);
  await websiteGames(guest);
  await (await listed(guest, "jp")).click();
  await jp.locator("#pause:enabled").waitFor();
  const saved = { us: await view(host, "us"), jp: await view(guest, "jp") };
  assert.equal(saved.jp.game.time, disconnected.game.time);
  assert.equal(saved.jp.paused, true);
  if (v17) {
    const flight = saved.us.game.flights[wildcat];
    assert.equal(flight.flightLevel, 2);
    assert.equal(flight.elements[0].ammo, 10);
    assert.ok(flight.elements[0].levelChangeAt > saved.us.game.time);
    assert.equal(saved.jp.game.flights[kate].payload, "bombs");
    assert.ok(!saved.jp.game.flights[wildcat] && !saved.us.game.flights[kate]);
  }
  await websiteGames(host);
  await listed(host, "us");
  step("Return link for the assigned guest only");
  const back = await copyLink("return", bookmark);
  await third.goto(historical(room, back));
  await thirdRoom.locator("#lobby-status").filter({ hasText: "Check your account" }).waitFor();
  assert.ok(third.url() === origin + "/" + bookmark && !await thirdRoom.locator("#game-area").isVisible());
  await guest.goto(historical(room, back));
  await sharedRoom(guest, bookmark, "jp");
  assert.equal((await view(guest, "jp")).game.time, disconnected.game.time);

  step("Service restart, host reauthentication and recovery");
  await Promise.all([host.goto("about:blank"), guest.goto("about:blank")]);
  await restart(fast);
  assert.equal((await get(host, api + "estado", 403)).error, "access");
  assert.deepEqual((await get(host, base + "api/partidas")).games, []);
  await home(guest, origin, false);
  await websiteGames(guest);
  await (await listed(guest, "jp")).click();
  await jp.locator("#game-area").waitFor();
  const waiting = await view(guest, "jp");
  assert.equal(waiting.game.time, disconnected.game.time);
  assert.equal(waiting.waitingForResume, true);
  assert.equal(waiting.rivalConnected, false);
  assert.ok(await jp.locator("#pause").isDisabled());
  await jp.locator("#zoom-in").click();
  await jp.locator("#map").press("ArrowRight");
  const ownShip = Object.values(waiting.game.bases).find(unit => unit.side === "jp");
  await jp.locator("#tab-units").click();
  await jp.locator('#fleet button[data-unit="' + ownShip.id + '"]').click();
  assert.ok((await jp.locator("#selection-detail").textContent()).includes(ownShip.name));
  assert.equal(await jp.locator("#actions button:enabled").count(), 0);
  await home(host, origin, false);
  await host.locator("[data-pilot-logout]").click();
  await host.locator("[data-pilot-login]").first().click();
  await signIn(host, inbox, "host");
  await listed(host, "us");
  step("Return after a new verification");
  const renewed = await copyLink("return", bookmark);
  assert.ok(renewed !== back);
  await guest.context().clearCookies({ name: "eskivoski_player" });
  await guest.goto(renewed);
  await jp.locator("#lobby-status").filter({ hasText: "account you used" }).waitFor();
  await signIn(guest, inbox, "guest", jp);
  await sharedRoom(guest, bookmark, "jp", true);
  assert.equal((await view(guest, "jp")).game.time, disconnected.game.time);

  await home(guest, origin, false);
  await websiteGames(guest);
  for (const [page, side] of [[host, "us"], [guest, "jp"]]) {
    await (await listed(page, side)).click();
    await frame(page).locator("#game-area").waitFor();
    assert.equal(new URL(page.url()).hash, bookmark);
    const state = await view(page, side);
    assert.notEqual(state.epoch, saved[side].epoch);
    assert.equal(state.paused, true);
    assert.equal(state.pauseReason, "disconnect");
    assert.deepEqual(state.game, saved[side].game);
    assert.equal(state.revision, saved[side].revision);
    assert.deepEqual(state.invitationQuota, saved[side].invitationQuota);
  }

  if (v17) {
    step("Recovered flight observations, recall and resume controls");
    await selectFlight(us, "yorktown", wildcat);
    const flight = saved.us.game.flights[wildcat].elements[0];
    const delay = Math.ceil(flight.levelChangeAt - saved.us.game.time);
    assert.ok(delay > 0);
    await us.locator("#selection-detail").filter({ hasText: "→ High · Next level in " + delay + " min" }).waitFor();
    assert.equal(await us.locator("#actions button:enabled").count(), 0);
    await selectFlight(jp, "kaga", kate);
    await jp.locator("#selection-detail").filter({ hasText: "Bombs" }).waitFor();
    assert.equal(await jp.locator("#actions button:enabled").count(), 0);
  }
  step("Resume to minute 420 with " + (fast ? "assisted scheduling" : "normal scheduling"));
  await agree(host, guest, jp, false);
  if (v17) {
    const recall = await responseTo(host, "orden", () => orderButton(us, "return").press("Enter"));
    assert.deepEqual(recall.accepted, [wildcat]);
  }
  if (!fast) {
    for (const hour of ["05", "06", "07", "08", "09", "10", "11"]) {
      for (const scope of [us, jp]) {
        await scope.locator("#clock").filter({ hasText: hour + ":" }).waitFor({ timeout: 360000 });
      }
      step("Both clocks reached " + hour + ":00");
    }
  }
  for (const scope of [us, jp]) {
    await scope.locator("#replay-toggle:enabled").waitFor({ timeout: fast ? 150000 : 240000 });
  }
  const ended = await view(host, "us");
  assert.equal(ended.game.time, 420);
  assert.equal(ended.game.phase, "end");
  const viewTag = (await host.request.get(base + "api/access")).headers()["x-midway-view"];
  const closed = await host.request.post(api + "link", {
    headers: { "X-Midway": "1", "X-Midway-View": viewTag }, data: { scenarioId: scenario }
  });
  assert.equal(closed.status(), 403);
  assert.ok(ended.game.results);
  assert.deepEqual((await view(guest, "jp")).game.results, ended.game.results);
  assert.equal((await get(third, api + "repeticion", 401)).error, "seat");

  step("Host replay");
  const digest = await review(host, "us", id);
  step("Guest replay and comparison of " + (lastIndex + 1) + " frames");
  assert.equal(await review(guest, "jp", id), digest);
  step("Finished listings and browser checks");
  for (const [page, side] of [[host, "us"], [guest, "jp"]]) {
    await websiteGames(page);
    await listed(page, side, "Finished");
  }
  assert.deepEqual([...issues], []);
}

test("Midway HTTPS Play to two-sided replay", { timeout: fast ? 300000 : 2700000 }, async t => {
  let stage = "setup";
  function step(label) {
    stage = label;
    console.log(label);
  }
  try {
    await service(async session => {
      const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
      try {
        t.diagnostic("Chromium " + browser.version());
        await exercise(browser, session, step);
      } finally {
        await browser.close();
      }
    });
  } catch (error) {
    // Playwright call logs and assertion diffs can contain URLs, codes or private state.
    const location = error.stack?.match(/(?:l05-web-pvp|service)\.cjs:\d+:\d+/)?.[0];
    const operation = error.operation ? " POST " + error.operation : "";
    throw new Error(stage + operation + " failed at " + (location || "startup") + " (" + error.name + ")");
  }
});
