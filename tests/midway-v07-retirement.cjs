"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { boardFiles, loadBoard } = require("../server/midway-board.cjs");
const inventory = require("../scripts/midway-runtime-files.json");
const { service, prefix, definition } = require("./fixtures/l05/service.cjs");
const { frame, create, bookmark } = require("./fixtures/l05/v07.cjs");

const retired = ["mountLegacyBoard", "EskivoskiInterface", "MidwayUnitArt", "MIDWAY_V07_LOCAL_BOARD",
  "historical-inset-open", "map-contrast", "map-zoom-level", "map-zoom-label", "map-preview", "stack-picker",
  "chart-measure-clear", "chart-point-submit", "organization-action", "organization-review", "unit-parts",
  "drawHistoricalInset", "historicalInset.image", "map-center", "map-zoom-reset", "chart-point-submit-x",
  "new-game-link", "player-side", "map-measure-clear", "chart-measure-label"];
const oldPaths = ["/game.js", "/interface.js", "/unit-art.js", "/index.html", "/v07/index.html"];
const files = root => fs.readdirSync(root, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile()).map(entry => path.join(entry.parentPath, entry.name));

test("the source and optional installed runtime contain exactly one board inventory", t => {
  const checkout = path.resolve(__dirname, "..");
  const runtime = process.env.MIDWAY_RUNTIME_DIR;
  const expected = inventory.filter(file => file.startsWith("interface/web/")).sort();
  assert.deepEqual(expected.filter(file => file.startsWith("interface/web/v07/")), [...boardFiles].sort());
  for (const root of [checkout, ...(runtime ? [path.join(runtime, "Core")] : [])]) {
    const web = files(path.join(root, "interface/web"));
    assert.deepEqual(web.map(file => path.relative(root, file).split(path.sep).join("/")).sort(), expected);
    const scripts = [...web, ...files(path.join(root, "server"))].filter(file => /\.(?:html|css|c?js)$/.test(file));
    for (const file of scripts) {
      const body = fs.readFileSync(file, "utf8");
      for (const token of retired) assert.ok(!body.includes(token), path.basename(file) + " contains " + token);
    }
    t.diagnostic(web.length + " web files, " + scripts.length + " scanned files, zero retired tokens");
  }
  const { html, files: modules } = loadBoard(true, true);
  assert.deepEqual([...html.matchAll(/<script type="module" src="([^"]+)"/g)].map(m => m[1]),
    ["{{MIDWAY_BASE_PATH}}/v07/session.js"]);
  const review = modules.get("/v07/review.html").body;
  assert.doesNotMatch(review, /session\.js|room-transport|configuration|engine\.js/);
  assert.equal((review.match(/<script /g) ?? []).length, 1);
  assert.ok(review.includes('src="review.js"'));
  for (const [name, { body }] of modules) {
    for (const [, file] of body.matchAll(/(?:from|@import) "(?:\.\/)?([^"]+)"/g)) {
      assert.ok(modules.has("/v07/" + file), name + " requires " + file);
    }
  }
});

test("installed E01 reopens the same private checkpoint with one live module and one action per click",
  { timeout: 150000 }, async t => service(async ({ origin, inbox, restart }) => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-US" });
    const violations = [], requests = [], writes = [];
    await page.route(url => url.origin !== origin, route => {
      violations.push("foreign request");
      return route.abort();
    });
    page.on("pageerror", () => violations.push("browser error"));
    page.on("request", req => {
      const url = new URL(req.url());
      if (!url.pathname.startsWith(prefix + "/")) return;
      const file = url.pathname.slice(prefix.length);
      if (oldPaths.some(p => file.endsWith(p)) || retired.some(token => file.includes(token))) {
        violations.push("retired request");
      }
      if (/^\/v07\/[^/]+\.(css|js)$/.test(file)) requests.push(file);
      if (req.method() === "POST") writes.push(file.split("/").at(-1));
    });
    for (const file of oldPaths) assert.equal((await page.request.get(origin + prefix + file)).status(), 404);
    const view = frame(page);
    async function signIn(checkLoading = false) {
      await page.goto(origin);
      const consent = page.locator("[data-keep-essential]").first();
      if (await consent.isVisible()) await consent.click();
      await page.locator('[data-scenario-id="midway-1942"]').press("Enter");
      const form = page.locator("[data-play-login] .play-login-form");
      const email = "host@example.test";
      await form.locator("input[type=email]").fill(email);
      const submit = form.locator("button[type=submit]");
      await submit.click();
      await form.locator("[autocomplete=one-time-code]").waitFor();
      await form.locator("[autocomplete=one-time-code]").fill(inbox.get(email));
      // Session CSS can arrive before the board CSS and the module handlers.
      const gate = Promise.withResolvers();
      if (checkLoading) await page.route(origin + prefix + "/v07/board.css", async route => {
        await gate.promise;
        await route.continue();
      }, { times: 1 });
      try {
        await submit.click();
        if (checkLoading) {
          await page.waitForFunction(() => {
            const doc = document.querySelector("[data-demo-frame]")?.contentDocument;
            return doc?.querySelector("#new-room") && !!doc.querySelector('link[href$="/session.css"]')?.sheet;
          });
          assert.equal(await view.locator("body[hidden] #new-room[hidden]").count(), 1);
          assert.equal(await view.locator("#new-room, #account-login, #pilot-login").evaluateAll(forms =>
            forms.some(form => form.getClientRects().length > 0)), false, "No interactive forms before admission");
        }
      } finally { gate.resolve(); }
      // Wait for admission, not transient visibility while the lobby styles load.
      await view.locator("#new-room:not([hidden]):visible").waitFor();
      checkRequests();
      requests.length = 0;
    }
    function checkRequests() {
      assert.equal(requests.filter(file => file === "/v07/session.js").length, 1);
      assert.equal(requests.filter(file => file === "/v07/board.js").length, 1);
      assert.equal(new Set(requests).size, requests.length);
      assert.deepEqual([...requests].sort(), boardFiles.filter(file => /\.(css|js)$/.test(file) &&
        !file.includes("/review.")).map(file => file.slice("interface/web".length)).sort());
    }
    async function check() {
      await view.locator("#start").waitFor();
      assert.equal(await view.locator("#map").count(), 1);
      assert.equal(await view.locator("#room-edition").count(), 1);
      assert.match(await view.locator("#room-edition").textContent(), /Edition 1.*Japan/);
      assert.equal(await view.locator("[data-unit=yorktown]").count(), 0);
      assert.equal(await view.locator(retired.map(token => "#" + token).join(",")).count(), 0);
      const config = await view.locator("body").evaluate(() => JSON.stringify(MidwayUnitConfiguration));
      assert.doesNotMatch(config, /historicalInset|data:image/);
      for (const token of retired) assert.ok(!config.includes(token), "retired configuration entry " + token);
      checkRequests();
      const live = page.frames().find(f => f.url().includes("/partida/"));
      const session = await page.context().newCDPSession(page);
      try {
        const { root } = await session.send("DOM.getDocument", { depth: -1, pierce: true });
        const { nodeId } = await session.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-demo-frame]" });
        const { node } = await session.send("DOM.describeNode", { nodeId });
        const doc = node.contentDocument.nodeId;
        for (const [selector, event] of [["#start", "click"], ["#pause", "click"], ["#save-game", "click"],
          ["#language", "change"], ["#speed", "change"], ["#zoom-in", "click"], ["#open-help", "click"],
          ["#actions > .controls", "click"], ["#chat-form", "submit"]]) {
          const { nodeId } = await session.send("DOM.querySelector", { nodeId: doc, selector });
          const { object } = await session.send("DOM.resolveNode", { nodeId });
          const { listeners } = await session.send("DOMDebugger.getEventListeners", { objectId: object.objectId, depth: 0 });
          assert.equal(listeners.filter(item => item.type === event).length, 1, selector + " " + event);
        }
      } finally { await session.detach(); }
      assert.equal(await live.evaluate(() => MidwayIdentity.definition.sha256), definition);
      t.diagnostic(requests.length + " unique module/style requests, one session and board, nine single handlers");
    }
    await signIn(true);
    const id = await create(page, "ai", "jp");
    await check();
    const api = prefix + "/api/partida/" + id;
    assert.equal((await page.request.get(origin + api + "/unit-art.js")).status(), 404);
    async function action(button, endpoint) {
      writes.length = 0;
      const [r] = await Promise.all([page.waitForResponse(r => new URL(r.url()).pathname === api + "/" + endpoint),
        view.locator(button).click()]);
      assert.equal(r.status(), 200);
      await page.waitForResponse(r => r.ok() && new URL(r.url()).pathname === api + "/estado");
      assert.deepEqual(writes, [endpoint]);
      return r.json();
    }
    const saved = await action("#save-game", "checkpoint");
    await page.goto("about:blank");
    requests.length = 0;
    await restart();
    await page.context().clearCookies();
    await signIn();
    const [r] = await Promise.all([page.waitForResponse(r => r.ok() && new URL(r.url()).pathname === api + "/estado"),
      page.goto(origin + bookmark(id))]);
    const state = await r.json();
    assert.equal(state.roomId, id);
    assert.equal(state.game.human, "jp");
    assert.equal(state.game.time, saved.time);
    assert.equal(state.chartRevision, saved.chartRevision);
    assert.ok(state.chartRevision > 0);
    assert.equal(state.scenario.version, 4);
    assert.equal(state.scenario.rulesVersion, 3);
    await check();
    const started = await action("#start", "orden");
    assert.equal(started.game.phase, "play");
    assert.equal(started.revision, state.revision + 1);
    assert.deepEqual(violations, []);
    t.diagnostic("One checkpoint, one ready command, zero retired or foreign requests");
  }));
