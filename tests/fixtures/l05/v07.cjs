"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { chromium } = require("playwright");
const { service, prefix } = require("./service.cjs");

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

module.exports = { prefix, scenarioId, frame, bookmark, roomId, rehearsal, create, post, link, clickOrder, signedHost, orderAs };
