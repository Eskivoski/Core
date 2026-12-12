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
  await frame(guests[1]).locator(".new-game-link").click();
  await frame(guests[1]).locator("#new-room").waitFor();
  assert.equal(new URL(guests[1].url()).hash, hash(bases[midway] + "/demo?scenarioId=" + midway));
  assert.equal(await frame(guests[1]).locator("#game-mode").inputValue(), "demo");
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
  await frame(page).locator(".new-game-link").click();
  await frame(page).locator("#new-room").waitFor();
  assert.equal(new URL(page.url()).hash, lobby);
  await page.reload();
  await frame(page).locator("#my-games-list a").click();
  await frame(page).locator("#game-area").waitFor();
  assert.equal(new URL(page.url()).hash, bookmark);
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
      assert.equal((await player.request.get(api + "/estado")).status(), 401);
      const denied = await player.request.post(api + "/migrar", { headers, data: {} });
      assert.equal(denied.status(), 403);
      assert.ok(!(await player.cookies()).some(item => item.name === "midway_migration"));
      assert.equal((await player.request.get(api + "/estado")).status(), 401);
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
