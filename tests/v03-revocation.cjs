"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const { chromium } = require("playwright");
const { localServer, library, midway } = require("./scenario-fixture.cjs");

const scenario = "battle-of-britain-1940";
test("Revoking access removes the private view and returns lost focus to the notice", { timeout: 45000 }, async t => {
  assert.ok(process.env.CHROME_BIN && process.env.LIBRARY_DIR, "Set CHROME_BIN and LIBRARY_DIR");
  const pilot = await localServer(t, { prepare({ root, users, host, store }) {
    host.subscriptions[scenario] = host.subscriptions[midway];
    const players = { raf: "supabase:" + users["host@example.test"], lw: "supabase:" + users["one@example.test"] };
    store.accounts[players.lw] = { enabled: true, subscriptions: { [scenario]: host.subscriptions[midway] } };
    const catalogFile = path.join(root, "catalog.json");
    const playerFile = path.join(root, "players.json");
    fs.writeFileSync(playerFile, JSON.stringify(players));
    fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: library },
      { id: scenario, launchBase: "britain/", libraryDir: library }]));
    return { catalogFile, settings: { HISTORICAL_PILOT_PLAYERS_FILE: playerFile } };
  } });
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en" });
  const page = await context.newPage();
  const [name, value] = (await pilot.login("host")).split("=");
  await page.context().addCookies([{ name, value, url: pilot.origin }]);
  await page.goto(pilot.origin + "/pilot/britain/?scenarioId=" + scenario);
  await page.locator("[data-historical-create]").click();
  await page.locator(".viewport").waitFor();
  await page.locator(".viewport").focus();
  assert.equal(await page.evaluate(() => document.activeElement.dataset.focus), "chart");
  const other = await page.context().newPage();
  await other.goto(page.url());
  await other.locator(".viewport").waitFor();
  await other.locator("#contrast").focus();
  if (process.env.V03_OUTPUT) await page.screenshot({ path: path.join(process.env.V03_OUTPUT, "before-revocation.png") });
  delete pilot.host.subscriptions[scenario];
  pilot.saveStore();
  await page.locator("#view:empty").waitFor({ state: "attached" });
  assert.equal(await page.locator("#announcement").textContent(), "");
  if (process.env.V03_OUTPUT) await page.screenshot({ path: path.join(process.env.V03_OUTPUT, "denied-focus.png") });
  assert.equal(await page.evaluate(() => document.activeElement.id), "status");
  assert.ok(await page.locator("#status").isVisible());
  await other.locator("#view:empty").waitFor({ state: "attached" });
  assert.equal(await other.evaluate(() => document.activeElement.id), "contrast");
  if (process.env.V03_OUTPUT) await page.screenshot({ path: path.join(process.env.V03_OUTPUT, "after-revocation.png") });
});


