"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { digest } = require("../server/authorization/policy.cjs");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { midway, synthetic, bases, fixture } = require("./scenario-fixture.cjs");

const website = path.resolve(process.env.WEBSITE_DIR || path.join(__dirname, "../../Website"));
const scenarios = [
  { id: midway, launchBase: "./", title: "Midway", summary: "Midway", demoId: "midway-demo" },
  { id: synthetic, launchBase: "test/", title: "Synthetic only", summary: "Fixture" }
];
const hash = target => "#play=" + encodeURIComponent(target);

async function websiteTest(t) {
  const p = await fixture(t, { website, payments: true });
  p.overrides.MIDWAY_V07_REFERENCE_ASSETS = "1";
  await p.start();
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.diagnostic("Chromium " + browser.version());
  const errors = [];
  const home = p.origin + "/pilot/web/";
  t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });

  async function profile() {
    const context = await browser.newContext({ serviceWorkers: "block" });
    context.setDefaultTimeout(7500);
    context.on("weberror", event => errors.push(event.error().message));
    // Only switch on Website's existing pilot flag and test catalog in memory.
    // The full UI and all session, room, list and asset requests hit Core.
    await context.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin !== p.origin) return route.abort();
      const js = body => route.fulfill({ contentType: "text/javascript", body });
      if (url.pathname === "/pilot/web/pilot-settings.js") {
        return js("export const midwayPilot=true, scenarioPlay=true, publicMidwayOrigin=null;");
      }
      if (url.pathname === "/pilot/web/scenarios.js") return js("export const scenarios=" + JSON.stringify(scenarios));
      return route.continue();
    });
    return context;
  }

  async function open(context, suffix = "") {
    const page = await context.newPage();
    await page.goto(home + suffix);
    const consent = page.locator("[data-keep-essential]").first();
    if (await consent.isVisible()) await consent.click();
    return page;
  }
  return { p, profile, open };
}

const frame = page => page.frameLocator("[data-demo-frame]");

test("Website #22 and Core share Play, OTP, invites, listing, re-entry and logout on loopback", async t => {
  const { p, profile, open } = await websiteTest(t);
  const host = await profile();
  const first = await open(host);
  await first.locator('[data-scenario-id="' + synthetic + '"]').click();
  const modal = first.locator("[data-play-login]");
  await modal.locator("input[type=email]").fill("host@example.test");
  await modal.locator(".play-login-form button[type=submit]").click();
  await modal.locator("input[autocomplete=one-time-code]").fill("123456");
  await modal.locator(".play-login-form button[type=submit]").click();
  await frame(first).locator("#new-room").waitFor();
  const second = await open(host);
  await second.locator('[data-scenario-id="' + midway + '"]').click();

  async function create(page, id) {
    const query = "?scenarioId=" + id;
    const game = frame(page);
    await game.locator("#new-room").waitFor();
    assert.equal(new URL(page.url()).hash, hash(bases[id] + "/" + query));
    await game.locator("#game-mode").selectOption("pvp");
    await game.locator("#new-room button").click();
    await game.locator("#invite-url").waitFor();
    const invitation = new URL(await game.locator("#invite-url").inputValue());
    assert.match(invitation.hash, /^#invite=[a-f0-9]{48}$/);
    assert.ok(invitation.pathname.startsWith(bases[id] + "/partida/"));
    assert.equal(invitation.search, query);
    assert.equal(new URL(page.url()).hash, hash(invitation.pathname + invitation.search));
    return invitation;
  }
  const invites = await Promise.all([create(first, synthetic), create(second, midway)]);
  const target = url => url.pathname + url.search;
  const listed = (page, url) => page.locator('[data-games-list] a[href="' + hash(target(url)) + '"]');
  async function check(page, url) {
    await frame(page).locator("#game-area").waitFor();
    assert.equal(await frame(page).locator("body").evaluate(node => node.ownerDocument.location.href),
      p.origin + target(url));
  }
  await Promise.all([first.reload(), second.reload()]);
  await Promise.all([check(first, invites[0]), check(second, invites[1])]);
  async function accept(name, url) {
    const guest = await profile();
    const invitePage = await guest.newPage();
    await invitePage.goto(url.href);
    await invitePage.locator("#account-email").fill(name + "@example.test");
    await invitePage.locator("#account-submit").click();
    await invitePage.locator("#account-code").fill("123456");
    await invitePage.locator("#account-submit").click();
    await invitePage.locator("#game-area").waitFor();
    assert.equal(invitePage.url(), p.origin + target(url));
    const page = await open(guest, "#my-games");
    await listed(page, url).click();
    assert.equal(await page.locator("[data-games-list] a").count(), 1);
    await check(page, url);
    await page.reload();
    await check(page, url);
    return page;
  }
  const guests = await Promise.all([accept("one", invites[0]), accept("two", invites[1])]);
  // A sponsored guest can return to Demo but cannot open the paid lobby.
  await frame(guests[1]).locator("#reset").click();
  await frame(guests[1]).locator("#reset-confirm").click();
  await frame(guests[1]).locator("#new-room").waitFor();
  assert.equal(new URL(guests[1].url()).hash, hash(bases[midway] + "/demo?scenarioId=" + midway));
  const guestModes = frame(guests[1]).locator("#new-room:visible #game-mode");
  assert.equal(await guestModes.inputValue(), "demo");
  assert.deepEqual(await guestModes.locator("option:enabled").evaluateAll(nodes => nodes.map(n => n.value)), ["demo"]);
  await frame(guests[1]).locator("#my-games-list a").click();
  await check(guests[1], invites[1]);
  const games = await open(host, "#my-games");
  for (const url of invites) await listed(games, url).waitFor();
  assert.equal(await games.locator("[data-games-list] a").count(), 2);
  await listed(games, invites[0]).click();
  await check(games, invites[0]);
  const pack = await open(host, "#welcome-pack");
  await pack.locator('[data-pack-scenario="' + synthetic + '"] button').click();
  const mode = frame(pack).locator("#game-mode");
  await mode.waitFor();
  assert.equal(await mode.inputValue(), "demo");
  assert.equal(await mode.locator("option:enabled").count(), 1);
  p.host.subscriptions[synthetic] = { status: "revoked" };
  p.saveStore();
  await guests[0].reload();
  await guests[0].getByText(/unavailable for your account/).waitFor();
  assert.equal(await guests[0].locator("[data-demo-frame]").getAttribute("src"), null);
  await guests[1].reload();
  await check(guests[1], invites[1]);
  await games.locator("[data-pilot-logout]").click();
  await games.locator("[data-pilot-login]").first().waitFor();
  for (const base of Object.values(bases)) {
    assert.equal((await host.request.get(p.origin + base + "/api/partidas")).status(), 401);
  }
});

async function startPlaying(t) {
  const { p, profile, open } = await websiteTest(t);
  const host = await profile();
  const post = (url, data) => host.request.post(p.origin + url, {
    headers: { "X-Midway": "1" }, data
  });
  const base = bases[synthetic];
  const session = await post(base + "/api/access/email/verify", { email: "host@example.test", token: "123456" });
  assert.equal(session.status(), 200);
  const room = await post(base + "/api/partidas", { scenarioId: synthetic, mode: "pvp", speed: 1, side: "us" });
  assert.equal(room.status(), 201);
  const { id } = await room.json();
  const query = "?scenarioId=" + synthetic;
  const bookmark = hash(base + "/partida/" + id + query);
  const page = await open(host, bookmark);
  await frame(page).locator("#invite-url").waitFor();
  return { p, page, bookmark, lobby: hash(base + "/" + query), post };
}

test("New game updates the Website bookmark and lets the host reopen the very same room", async t => {
  const { page, lobby, bookmark } = await startPlaying(t);
  await frame(page).locator("#reset").click();
  await frame(page).locator("#reset-confirm").click();
  await frame(page).locator("#new-room").waitFor();
  assert.equal(new URL(page.url()).hash, lobby);
  await page.reload();
  await frame(page).locator("#my-games-list a").click();
  await frame(page).locator("#game-area").waitFor();
  assert.equal(new URL(page.url()).hash, bookmark);
});

test("signing in inside the original Midway demo also refreshes Website", async t => {
  const { profile, open } = await websiteTest(t);
  const page = await open(await profile(), "#midway-demo");
  const demo = frame(page);
  await demo.locator("#account-email").fill("host@example.test");
  await demo.locator("#account-submit").click();
  await demo.locator("#account-code").fill("123456");
  await demo.locator("#account-submit").click();
  await demo.locator("#new-room").waitFor();
  await page.locator("[data-pilot-logout]").waitFor({ timeout: 3000 });
  assert.equal(new URL(page.url()).hash, "#midway-demo");
  assert.equal(await demo.locator("#game-mode").inputValue(), "demo");
});

for (const view of ["Play", "legacy Midway"]) {
  test("signing out inside the " + view + " lobby clears the Website account and bookmark", async t => {
    const { page } = await startPlaying(t);
    if (view === "Play") {
      await frame(page).locator("#reset").click();
      await frame(page).locator("#reset-confirm").click();
    } else await page.goto(new URL("#midway-demo", page.url()).href);
    await frame(page).locator("#my-games-list a").waitFor();
    await page.locator("[data-pilot-logout]").waitFor();
    await frame(page).locator("#account-logout").click();
    await page.waitForURL("**/#scenarios-title", { timeout: 3000 });
    await page.locator("[data-pilot-login]").first().waitFor();
    assert.equal(await page.locator("[data-games-list] a").count(), 0);
    assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
  });
}

test("a dropped poll retries the same room and a denied poll closes it without JSON", async t => {
  const { page, bookmark } = await startPlaying(t);
  const invitation = frame(page).locator("#invite-url");
  const original = await invitation.inputValue();
  const state = "**/estado?scenarioId=" + synthetic;
  const failed = page.waitForEvent("requestfailed", req => req.url().includes("/estado?"));
  await page.route(state, route => route.abort(), { times: 1 });
  await failed;
  const recovered = await page.waitForResponse(r => r.url().includes("/estado?") && r.ok());
  assert.equal((await recovered.json()).scenario.id, synthetic);
  assert.equal(new URL(page.url()).hash, bookmark);
  assert.equal(await invitation.inputValue(), original);
  const reload = page.waitForEvent("framenavigated", frame => frame === page.mainFrame());
  await page.route(state, route => route.fulfill({ status: 403, body: "Forbidden" }), { times: 1 });
  await reload;
  await invitation.waitFor();
  assert.equal(await invitation.inputValue(), original);
});

test("a stale lobby cannot create a game as the next signed-in account", async t => {
  const { page, post, p } = await startPlaying(t);
  const game = frame(page);
  await game.locator("#reset").click();
  await game.locator("#reset-confirm").click();
  await game.locator("#my-games-list a").waitFor();
  await game.locator("#game-mode").selectOption("demo");
  assert.equal((await post("/pilot/api/access/email/logout", {})).status(), 200);
  assert.equal((await post("/pilot/api/access/email/verify", {
    email: "other@example.test", token: "123456"
  })).status(), 200);
  const response = page.waitForResponse(r => r.url().includes("/api/partidas?") && r.request().method() === "POST");
  await game.locator("#new-room button").click();
  assert.equal((await response).status(), 401);
  await page.getByText(/unavailable for your account/).waitFor();
  assert.equal(await page.locator("[data-pilot-email]").textContent(), "other@example.test");
  const games = await page.context().request.get(p.origin + "/pilot/api/partidas");
  assert.deepEqual(await games.json(), { games: [] });
});

for (const reason of ["logout", "revocation"]) {
  test("returning to an open lobby drops the private game list after " + reason, async t => {
    const { p, page, post } = await startPlaying(t);
    await frame(page).locator("#reset").click();
    await frame(page).locator("#reset-confirm").click();
    await frame(page).locator("#my-games-list a").waitFor();
    if (reason === "logout") {
      assert.equal((await post("/pilot/api/access/email/logout", {})).status(), 200);
    } else {
      p.host.subscriptions[synthetic] = { status: "revoked" };
      p.saveStore();
    }
    await frame(page).locator("body").evaluate(node =>
      node.ownerDocument.dispatchEvent(new Event("visibilitychange")));
    if (reason === "logout") await page.locator("[data-play-login]").waitFor({ timeout: 3000 });
    else await page.getByText(/unavailable for your account/).waitFor({ timeout: 3000 });
    assert.equal(await page.locator("[data-games-list] a").count(), 0);
    assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
  });
}

test("the lobby retries a dropped session check without fetching the game list again", async t => {
  const { page, lobby } = await startPlaying(t);
  const game = frame(page);
  await game.locator("#reset").click();
  await game.locator("#reset-confirm").click();
  await game.locator("#my-games-list a").waitFor();
  let listRequests = 0;
  page.on("request", req => {
    if (new URL(req.url()).pathname.endsWith("/api/partidas")) listRequests++;
  });
  const isCheck = req => new URL(req.url()).pathname.endsWith("/api/access/view");
  const dropped = page.waitForEvent("requestfailed", isCheck);
  await page.route("**/api/access/view?*", route => route.abort(), { times: 1 });
  await dropped;
  const next = await page.waitForResponse(r => isCheck(r.request()) && r.ok());
  assert.deepEqual(await next.json(), {});
  assert.equal(listRequests, 0);
  assert.equal(new URL(page.url()).hash, lobby);
  assert.ok(await game.locator("#my-games-list a").isVisible());
});

test("a visible lobby clears its list after logout in another Website tab without a focus event", async t => {
  const { p, page } = await startPlaying(t);
  const lobby = frame(page);
  await lobby.locator("#reset").click();
  await lobby.locator("#reset-confirm").click();
  await lobby.locator("#my-games-list a").waitFor();

  const other = await page.context().newPage();
  await other.goto(p.origin + "/pilot/web/#my-games");
  await other.locator("[data-pilot-logout]").waitFor();
  // Keep the lobby in front. Signing out in the other tab must not depend
  // on the lobby subsequently receiving a visibilitychange or focus event.
  await page.bringToFront();
  await other.locator("[data-pilot-logout]").evaluate(button => button.click());
  await other.locator("[data-pilot-login]").first().waitFor();
  await page.locator("[data-play-login]").waitFor({ timeout: 5000 });
  assert.equal(await page.locator("[data-games-list] a").count(), 0);
  assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
  await page.locator("[data-pilot-logout]").waitFor({ state: "hidden" });
});

test("a direct room keeps its URL for reauthentication when the session ends", async t => {
  const { p, page, post, bookmark } = await startPlaying(t);
  const room = p.origin + decodeURIComponent(bookmark.slice("#play=".length));
  await page.goto(room);
  await page.locator("#invite-url").waitFor();
  assert.equal((await post("/pilot/api/access/email/logout", {})).status(), 200);
  await page.locator("#account-email").waitFor({ timeout: 3000 });
  assert.equal(page.url(), room);
  await page.locator("#account-email").fill("host@example.test");
  await page.locator("#account-submit").click();
  await page.locator("#account-code").fill("123456");
  await page.locator("#account-submit").click();
  await page.locator("#invite-url").waitFor();
  assert.equal(page.url(), room);
});

test("a revoked direct room link returns to a usable lobby", async t => {
  const { p, page, bookmark } = await startPlaying(t);
  await page.goto(p.origin + decodeURIComponent(bookmark.slice("#play=".length)));
  await page.locator("#invite-url").waitFor();
  p.host.subscriptions[synthetic] = { status: "revoked" };
  p.saveStore();
  await page.locator("#new-room").waitFor({ timeout: 3000 });
  assert.equal(await page.locator("#game-mode").inputValue(), "demo");
  assert.equal(await page.locator("#my-games-list a").count(), 0);
});

for (const reason of ["logout", "revocation"]) {
  test("an open Play tab drops its private view on " + reason, async t => {
    const { p, page, post } = await startPlaying(t);
    const denied = page.waitForResponse(response => response.url().includes("/estado?") &&
      [401, 403].includes(response.status()));
    if (reason === "logout") {
      assert.equal((await post("/pilot/api/access/email/logout", {})).status(), 200);
    } else {
      p.host.subscriptions[synthetic] = { status: "revoked" };
      p.saveStore();
    }
    await denied;
    await frame(page).locator("#game-area").waitFor({ state: "hidden", timeout: 3000 });
    if (reason === "logout") await page.locator("[data-play-login]").waitFor();
    else await page.getByText(/unavailable for your account/).waitFor();
    assert.equal(await page.locator("[data-demo-frame]").getAttribute("src"), null);
  });
}

for (const pilot of [true, false]) {
  test("IC 004 migrates a path-limited browser seat with " + (pilot ? "a reference" : "email sign-in"),
  { skip: !process.env.MIDWAY_LEGACY_SERVER }, async t => {
    const p = await fixture(t, { pilot, legacy: true });
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const player = await browser.newContext();
    player.setDefaultTimeout(7500);
    const headers = { "Content-Type": "application/json", "X-Midway": "1" };
    const created = await player.request.post(p.origin + "/old/api/partidas", {
      headers, data: { mode: "demo", side: "us", speed: 1 }
    });
    assert.equal(created.status(), 201);
    const { id } = await created.json();
    const reference = randomBytes(32).toString("hex");
    p.store.references[digest(reference)] = { accountId: p.hostId, expiresAt: Date.now() + 3600000 };
    p.store.legacyRooms = { [id]: { us: p.hostId } };
    p.saveStore();
    p.overrides.MIDWAY_V07_REFERENCE_ASSETS = "1";
    await p.start();
    const api = p.origin + "/pilot/api/partida/" + id;
    if (!pilot) {
      // The old path sees the seat cookie, while the verified account is
      // visible only at the new base. Require both before issuing a seat.
      const wrong = await player.request.post(p.origin + "/pilot/api/access/email/verify", {
        headers, data: { email: "other@example.test", token: "123456" }
      });
      assert.equal(wrong.status(), 200);
      const pending = await player.request.post(p.origin + "/old/api/partida/" + id + "/migrar", {
        headers, data: { prepare: true }
      });
      assert.equal(pending.status(), 202);
      assert.deepEqual(await pending.json(), { migrated: false });
      const cookies = await player.cookies();
      const temporary = cookies.find(item => item.name === "midway_migration");
      assert.equal(temporary.path, "/pilot/api/partida/" + id + "/migrar");
      assert.equal(temporary.httpOnly, true);
      assert.equal(temporary.sameSite, "Strict");
      assert.ok(temporary.value !== cookies.find(item => item.name === "midway_seat").value,
        "the temporary cookie must not contain the permanent seat");
      assert.equal((await player.request.get(api + "/estado")).status(), 401);
      const denied = await player.request.post(api + "/migrar", { headers, data: {} });
      assert.equal(denied.status(), 403);
      assert.ok(!(await player.cookies()).some(item => item.name === "midway_migration"));
      assert.equal((await player.request.get(api + "/estado")).status(), 401);
      // Restoring a saved browser cookie must not restore a consumed handoff.
      await player.addCookies([temporary]);
      assert.equal((await player.request.post(api + "/migrar", { headers, data: {} })).status(), 401);
      await player.request.post(p.origin + "/pilot/api/access/email/logout", { headers, data: {} });
    }
    const page = await player.newPage();
    await page.goto(p.origin + "/old/partida/" + id);
    if (pilot) {
      const wrongRoute = await player.request.post(p.origin + "/pilot/api/access/session", {
        headers, data: { reference, scenarioId: synthetic }
      });
      assert.equal(wrongRoute.status(), 404);
      await page.locator("#pilot-reference").fill(reference);
      await page.locator("#pilot-login button").click();
    } else {
      await page.locator("#account-email").fill("host@example.test");
      await page.locator("#account-submit").click();
      await page.locator("#account-code").fill("123456");
      await page.locator("#account-submit").click();
    }
    await page.locator("#game-area").waitFor();
    assert.equal(page.url(), p.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    assert.ok(!(await player.cookies()).some(item => item.name === "midway_migration"));
    const asset = await player.request.get(api + "/midway-configuration.js");
    assert.equal(asset.status(), 200);
    assert.ok((await asset.text()).includes('MidwayRoomId = "' + id + '"'));
    await page.reload();
    await page.locator("#game-area").waitFor();
    const other = await browser.newContext();
    const login = await other.request.post(p.origin + "/pilot/api/access/" + (pilot ? "session" : "email/verify"), {
      headers, data: pilot ? { reference } : { email: "host@example.test", token: "123456" }
    });
    assert.equal(login.status(), 200);
    assert.equal((await other.request.get(api + "/estado")).status(), 401);
    if (!pilot) assert.equal((await other.request.post(api + "/migrar", { headers, data: {} })).status(), 401);
  });
}
