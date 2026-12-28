"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { service, prefix } = require("./fixtures/l05/service.cjs");

const scenarioId = "midway-1942";
const frame = page => page.frameLocator("[data-demo-frame]");
const bookmark = id => "/#play=" + encodeURIComponent(prefix + "/partida/" + id + "?scenarioId=" + scenarioId);
const roomId = page => /partida\/([a-f0-9]{24})/.exec(decodeURIComponent(page.url()))[1];

async function rehearsal(run, setup) {
  let clock;
  await service(async ({ origin, inbox, restart }) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    const errors = [];
    async function player(mobile = false) {
      const context = await browser.newContext({ locale: "en-US", ignoreHTTPSErrors: true,
        serviceWorkers: "block", viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      context.setDefaultTimeout(10000);
      context.on("weberror", error => errors.push(error.error().message));
      await context.route(url => /^https?:$/.test(url.protocol) && url.origin !== origin, route => {
        errors.push("Foreign request");
        return route.abort();
      });
      context.on("request", req => {
        if (["/game.js", "/interface.js"].some(file => new URL(req.url()).pathname === prefix + file)) {
          errors.push("Legacy board request");
        }
      });
      const page = await context.newPage();
      await page.goto(origin);
      await page.locator("[data-keep-essential]").first().click();
      return page;
    }
    async function login(page, name, invitation = false) {
      if (!invitation) await page.locator('[data-scenario-id="midway-1942"]').press("Enter");
      const form = invitation ? frame(page).locator("#account-login") :
        page.locator("[data-play-login] .play-login-form");
      const email = name + "@example.test";
      await form.locator("input[type=email]").fill(email);
      const submit = form.locator("button[type=submit]");
      await submit.click();
      const code = form.locator("[autocomplete=one-time-code]");
      await code.waitFor();
      await code.fill(inbox.get(email));
      await submit.click();
    }
    try {
      await run({ origin, player, login, restart, inbox, at(seconds) {
        const time = 1800000000 + seconds;
        fs.utimesSync(clock, time, time);
      } });
    } catch (error) {
      if (errors.length) throw new AggregateError([error], errors.join(", "));
      throw error;
    } finally { await browser.close(); }
    assert.deepEqual(errors, []);
  }, { prepareSource({ scratch, env, root }) {
    env.MIDWAY_V07_REFERENCE_ASSETS = env.MIDWAY_V07_LOCAL_BOARD = "1";
    // Only the isolated service's wall time changes. The simulation interval,
    // lease duration, identity, control checks and browser remain unmodified.
    clock = path.join(scratch, "time");
    fs.writeFileSync(clock, "");
    fs.utimesSync(clock, 1800000000, 1800000000);
    const preload = path.join(scratch, "time.cjs");
    fs.writeFileSync(preload, 'const fs = require("node:fs"); Date.now = () => fs.statSync(' +
      JSON.stringify(clock) + ').mtimeMs;\n');
    env.NODE_OPTIONS = '--require="' + preload.replaceAll("\\", "/") + '"';
    setup?.({ root, scratch, env, preload });
  } });
}

async function create(page, mode, side, speed = 4) {
  const view = frame(page);
  await view.locator("#game-mode").selectOption(mode);
  await view.locator("#lobby-side").selectOption(side);
  await view.locator("#lobby-speed").selectOption(String(speed));
  await view.locator("#new-room button").click();
  await view.locator("#start").waitFor();
  assert.equal(await view.locator("#side").inputValue(), side);
  assert.ok(await view.locator("#side").isDisabled());
  return roomId(page);
}

async function post(page, path, data, headers = {}) {
  const response = await page.request.post(new URL(page.url()).origin + prefix + "/api/" + path,
    { data, headers: { "X-Midway": "1", ...headers } });
  return { status: response.status(), body: await response.json() };
}

async function link(page, id) {
  const origin = new URL(page.url()).origin;
  const access = await page.request.get(origin + prefix + "/api/access");
  const response = await post(page, "partida/" + id + "/link", { scenarioId },
    { "X-Midway-View": access.headers()["x-midway-view"] });
  assert.equal(response.status, 200);
  return origin + bookmark(id) + "&" + response.body.kind + "=" + response.body.token;
}

async function clickOrder(page, selector, expected = 200) {
  const [response] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/orden")),
    frame(page).locator(selector).click()
  ]);
  assert.equal(response.status(), expected);
  return response.json();
}

test("installed local Website and v.07 isolate seats, consent, reconnection and control", { timeout: 90000 }, () =>
  rehearsal(async ({ origin, player, login, at }) => {
    const host = await player(), guest = await player(true);
    await login(host, "host");
    const id = await create(host, "pvp", "jp");
    const home = frame(host), away = frame(guest);
    assert.match(await home.locator("#room-edition").textContent(), /Edition 1.*Japan/);
    assert.ok(await home.locator("#speed").isDisabled());
    await home.locator("#share-games").click();
    await host.waitForURL(origin + "/#my-games");
    const card = host.locator("#game-" + id);
    assert.match(await card.innerText(), /Japan.*Edition 1/);
    const invitation = await link(host, id);
    await guest.goto(invitation);
    await login(guest, "guest", true);
    await away.locator("#start").waitFor();
    assert.equal(await away.locator("#side").inputValue(), "us");
    assert.ok(!guest.url().includes("invite="));
    // The guest's three carriers overlap at 390 px. Selection must survive
    // polling without consuming a revision or sending a deployment intent.
    const orders = [];
    const observe = request => {
      if (new URL(request.url()).pathname.endsWith("/orden")) orders.push(request);
    };
    guest.on("request", observe);
    const stack = away.locator('[data-stack-kind="naval"] .unit-stack-count');
    assert.equal(await stack.textContent(), "3");
    await stack.press("Enter");
    await away.locator('[data-unit-id="yorktown"]').click();
    await guest.waitForResponse(r => r.url().includes(id + "/estado") && r.status() === 200);
    assert.equal(await away.locator("#selection-detail").textContent(), "Yorktown");
    assert.ok(await stack.evaluate(b => b === document.activeElement));
    assert.deepEqual(orders, []);
    await card.click();
    await home.locator("#start").waitFor();
    const ready = await clickOrder(host, "#start");
    assert.equal(ready.game.phase, "setup");
    assert.ok(ready.ready.jp);
    assert.equal((await clickOrder(host, "#start")).ready.jp, false);
    await clickOrder(host, "#start");
    const [guestOrder] = await Promise.all([
      guest.waitForRequest(req => req.url().includes(id + "/orden")), clickOrder(guest, "#start")
    ]);
    guest.off("request", observe);
    // Positive control for the same observer, including the scenario query.
    assert.equal(orders.length, 1);
    assert.equal(orders[0], guestOrder);
    assert.equal(guestOrder.method(), "POST");
    assert.equal(new URL(guestOrder.url()).searchParams.get("scenarioId"), scenarioId);
    assert.equal(guestOrder.postDataJSON().cmd.kind, "ready");
    const guestControl = await guestOrder.headerValue("x-midway-control");
    const proposal = await clickOrder(host, "#pause");
    assert.equal(proposal.pauseVote, "jp");
    const state = await guest.request.get(origin + prefix + "/api/partida/" + id + "/estado",
      { headers: { "X-Midway-Control": guestControl } });
    const rival = await state.json();
    assert.equal(rival.game.phase, "play");
    // A concurrent proposal with no observed vote cannot grant consent.
    const stale = await orderAs(guest, id, rival, guestControl, { kind: "pause", paused: false, expectedVote: null });
    assert.equal(stale.status, 422);
    assert.equal(stale.body.pauseVote, "jp");
    assert.equal(stale.body.paused, false);
    await guest.waitForResponse(r => r.url().includes(id + "/estado") && r.status() === 200);
    const declined = await clickOrder(guest, "#decline");
    assert.equal(declined.pauseVote, null);
    assert.equal(declined.paused, false);
    await home.locator("#pause").filter({ hasText: "Request pause" }).waitFor();
    await clickOrder(host, "#pause");
    await away.locator("#decline").waitFor();
    assert.ok((await clickOrder(guest, "#pause")).paused);
    await home.locator("#pause").filter({ hasText: "Request resume" }).waitFor();
    await clickOrder(host, "#pause");
    await away.locator("#decline").waitFor();
    assert.equal((await clickOrder(guest, "#pause")).paused, false);
    const poll = url => url.pathname.endsWith("/" + id + "/estado");
    const offline = route => route.abort();
    await host.route(poll, offline);
    await home.locator("#room-status").filter({ hasText: /Reconnecting/ }).waitFor();
    assert.ok(await home.locator("#pause").isDisabled());
    await host.unroute(poll, offline);
    await home.locator("#pause:enabled").waitFor();
    const other = await host.context().newPage();
    await other.goto(origin + bookmark(id));
    await frame(other).locator("#view-control-transfer").click();
    await frame(other).locator("#game-area").waitFor();
    await home.locator("#view-control-title").filter({ hasText: /transferred/ }).waitFor();
    assert.equal(await home.locator("#map").count(), 0);
    assert.equal(await frame(other).locator("#side").inputValue(), "jp");
    const returning = await link(other, id);
    assert.ok(returning.includes("&return="));
    const rejoined = await guest.context().newPage();
    await guest.close();
    for (const seconds of [8, 16]) {
      at(seconds);
      await other.waitForResponse(r => poll(new URL(r.url())) && r.status() === 200);
    }
    const controller = frame(other);
    await controller.locator("#room-status").filter({ hasText: /disconnected/ }).waitFor();
    assert.ok(await controller.locator("#pause").isDisabled());
    await rejoined.goto(returning);
    await frame(rejoined).locator("#game-area").waitFor();
    assert.ok(!rejoined.url().includes("return="));
    await controller.locator("#pause:enabled").waitFor();
    await clickOrder(other, "#pause");
    await frame(rejoined).locator("#decline").waitFor();
    const resumed = await clickOrder(rejoined, "#pause");
    assert.ok(!resumed.paused && !resumed.waitingForResume);
    assert.equal(await frame(rejoined).locator("#side").inputValue(), "us");
  }));

async function signedHost(player, login) {
  const page = await player();
  await login(page, "host");
  await frame(page).locator("#new-room").waitFor();
  return page;
}

async function orderAs(page, id, state, control, cmd) {
  const access = await page.request.get(new URL(page.url()).origin + prefix + "/api/access");
  const { epoch, revision } = state;
  return post(page, "partida/" + id + "/orden", {
    id: randomUUID(), epoch, revision, scenarioId, roomId: id, side: state.game.human, cmd
  }, { "X-Midway-View": access.headers()["x-midway-view"], "X-Midway-Control": control });
}

test("AI and demo follow room speeds and time, start a separate game and never simulate chat", { timeout: 60000 }, () =>
  rehearsal(async ({ player, login }) => {
    const page = await signedHost(player, login);
    const view = frame(page);
    const ids = new Set();
    for (const [mode, side, duration] of [["ai", "us", "140 min"], ["demo", "jp", "2 h"]]) {
      const id = await create(page, mode, side);
      ids.add(id);
      // Check the real local host's module allowlist, bound 4/3 profiles and
      // image policy. The candidate's 700 nmi Catalina must not leak here.
      await view.locator("#toggle-aircraft-guide").click();
      assert.equal(await view.locator("[data-guide-type]").count(), 16);
      await view.locator('[data-guide-type="pby"]').click();
      const facts = await view.locator("#aircraft-card-data").innerText();
      assert.match(facts, /105 knots/);
      assert.match(facts, /360 min/);
      await view.locator("#aircraft-portrait img").evaluate(img => img.decode());
      await view.locator("#close-aircraft-card").click();
      await view.locator("#toggle-aircraft-guide").click();
      assert.equal(await view.locator('#speed option[value="1"]').textContent(), "1× · " + duration);
      assert.equal(await view.locator("#speed option").count(), 4);
      assert.ok(await view.locator("#map-chat").isHidden());
      const [reply] = await Promise.all([
        page.waitForResponse(r => r.url().includes(id + "/orden")), view.locator("#speed").selectOption("2")
      ]);
      assert.equal((await reply.json()).speed, 2);
      const started = await clickOrder(page, "#start");
      assert.equal(started.game.phase, "play");
      assert.equal(started.game.human, side);
      const paused = await clickOrder(page, "#pause");
      assert.ok(paused.paused);
      assert.deepEqual(paused.chat, []);
      const pause = view.locator("#pause");
      await pause.filter({ hasText: "Resume" }).waitFor();
      assert.equal((await clickOrder(page, "#pause")).paused, false);
      const offline = route => route.abort();
      const polls = url => url.pathname.endsWith("/" + id + "/estado");
      await page.route(polls, offline);
      await view.locator("#room-status").filter({ hasText: /Reconnecting/ }).waitFor();
      const clock = await view.locator("#clock").textContent();
      const next = page.waitForRequest(r => polls(new URL(r.url())));
      await next;
      assert.equal(await view.locator("#clock").textContent(), clock);
      assert.equal(await view.locator("#chat-messages li").count(), 0);
      await page.unroute(polls, offline);
      await view.locator("#reset:enabled").waitFor();
      await view.locator("#reset").click();
      await view.locator("#reset-cancel").click();
      assert.equal(roomId(page), id);
      await view.locator("#reset").click();
      await view.locator("#reset-confirm").click();
      await view.locator("#new-room").waitFor();
      assert.ok(await view.locator("#my-games-list a[href*='" + id + "']").count());
    }
    assert.equal(ids.size, 2);
  }));

test("a fresh login cannot order on an expired lease, renewal changes epoch and timeout closes it",
  { timeout: 60000 }, () => rehearsal(async ({ origin, player, login, at }) => {
    const first = await signedHost(player, login);
    const id = await create(first, "ai", "jp");
    const started = await clickOrder(first, "#start");
    assert.equal(started.playSession.expiresAt - started.playSession.now, 4200000);
    await first.context().close();
    at(4200);
    const second = await signedHost(player, login);
    const view = frame(second);
    const polling = second.waitForResponse(r => r.url().includes(id + "/estado"));
    await second.goto(origin + bookmark(id));
    const state = await polling;
    const control = await state.request().headerValue("x-midway-control");
    const expired = await state.json();
    assert.equal(expired.playSession.status, "warning");
    await view.locator("#play-session-warning").waitFor();
    assert.ok(await view.locator("#speed").isDisabled());
    const cmd = { kind: "speed", speed: 1 };
    const denied = await orderAs(second, id, expired, control, cmd);
    assert.equal(denied.status, 422);
    assert.equal(denied.body.revision, expired.revision);
    assert.equal(denied.body.speed, 4);
    const [renewal] = await Promise.all([
      second.waitForResponse(r => r.url().includes(id + "/renew-play")),
      view.locator("#play-session-renew").click()
    ]);
    const active = await renewal.json();
    assert.equal(active.playSession.status, "active");
    assert.notEqual(active.epoch, expired.epoch);
    await view.locator("#speed:enabled").waitFor();
    assert.equal((await orderAs(second, id, expired, control, cmd)).status, 409);
    await second.context().close();
    at(8700);
    const third = await signedHost(player, login);
    const closed = await orderAs(third, id, active, control, cmd);
    assert.equal(closed.status, 410);
    assert.equal(closed.body.error, "play_session_closed");
  }));

test("mixed catalog rehearsal switches between archived 3/2 Japan and current 4/3 US without granting a seat",
  { timeout: 90000 }, async () => {
    let selectCurrent;
    await rehearsal(async ({ origin, player, login, restart, inbox }) => {
      const first = await signedHost(player, login);
      const old = await create(first, "ai", "jp");
      const oldState = await clickOrder(first, "#start");
      assert.equal(oldState.scenario.version, 3);
      assert.equal(oldState.scenario.rulesVersion, 2);
      await first.context().close();
      selectCurrent();
      await restart(false);
      const host = await signedHost(player, login);
      const view = frame(host);
      assert.match(await view.locator("#my-games-list a").innerText(), /v3\/2.*Japan/);
      const current = await create(host, "ai", "us");
      const currentState = await clickOrder(host, "#start");
      assert.equal(currentState.scenario.version, 4);
      assert.equal(currentState.scenario.rulesVersion, 3);
      await view.locator("#switch-games").click();
      await view.locator("#switch-list button").filter({ hasText: /v3\/2.*Japan/ }).click();
      assert.match(await view.locator("#switch-review").innerText(), /Edition 1.*United States.*v3\/2.*Japan/);
      await view.locator("#switch-cancel").click();
      assert.equal(roomId(host), current);
      await view.locator("#switch-games").click();
      await view.locator("#switch-list button").click();
      await view.locator("#switch-confirm").click();
      await view.locator("#room-edition").filter({ hasText: /v3\/2.*Japan/ }).waitFor();
      assert.equal(roomId(host), old);
      assert.equal(await view.locator("#side").inputValue(), "jp");
      const restored = await clickOrder(host, "#pause");
      assert.deepEqual(restored.definition, oldState.definition);
      assert.equal(restored.game.human, "jp");
      const website = await host.context().newPage();
      await website.goto(origin + "/#my-games");
      const target = website.locator("#game-" + current);
      assert.match(await target.innerText(), /United States.*Edition 1/);
      assert.match(await website.locator("#game-" + old).innerText(), /Japan.*v3\/2/);
      await target.click();
      await website.locator("[data-game-switch]").waitFor();
      assert.match(await website.locator("[data-switch-source]").innerText(), /v3\/2.*Japan/);
      assert.match(await website.locator("[data-switch-destination]").innerText(), /Edition 1.*United States/);
      await website.locator("[data-switch-confirm]").click();
      const next = frame(website);
      await next.locator("#room-edition").filter({ hasText: /Edition 1.*United States/ }).waitFor();
      assert.equal(roomId(website), current);
      const resumed = await clickOrder(website, "#pause");
      assert.deepEqual(resumed.definition, currentState.definition);
      assert.equal(resumed.game.human, "us");
      await view.locator("#view-control").waitFor();
      assert.equal(await view.locator("#map").count(), 0);

      const outsider = await player();
      const email = "guest@example.test";
      await post(outsider, "access/email/send", { email });
      const loginResult = await post(outsider, "access/email/verify", { email, token: inbox.get(email) });
      assert.equal(loginResult.status, 200);
      const list = await outsider.request.get(origin + prefix + "/api/partidas");
      assert.deepEqual((await list.json()).games, []);
      for (const id of [old, current]) {
        const denied = await outsider.request.get(origin + prefix + "/api/partida/" + id + "/estado");
        assert.equal(denied.status(), 401);
        assert.equal((await denied.json()).game, undefined);
      }
    }, ({ root, scratch, preload }) => {
      // The installed package intentionally has a single catalog root. Inject
      // the M07-04 catalog fixture only into this disposable test process.
      const current = path.join(root, "Library");
      const previous = path.join(scratch, "V3");
      const archive = path.join(process.env.M07_ARCHIVES, "V3");
      const scenario = "scenarios/" + scenarioId;
      for (const dir of ["units", scenario]) {
        fs.cpSync(path.join(archive, dir), path.join(previous, dir), { recursive: true });
      }
      const media = scenario + "/v07/assets";
      fs.cpSync(path.join(current, media), path.join(previous, media), { recursive: true });
      const file = path.join(scratch, "catalog.json");
      function select(libraryDir, previousLibraries) {
        fs.writeFileSync(file, JSON.stringify([{ id: scenarioId, launchBase: "./", libraryDir, previousLibraries }]));
      }
      select(previous, []);
      selectCurrent = () => select(current, [previous]);
      fs.appendFileSync(preload, [
        'const catalog = require(' + JSON.stringify(path.join(root, "Core/server/scenario-catalog.cjs")) + ');',
        'const create = catalog.createCatalog;',
        'catalog.createCatalog = (options, flags) => create({ ...options, file: ' + JSON.stringify(file) + ' }, flags);'
      ].join("\n"));
    });
  });
