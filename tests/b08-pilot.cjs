"use strict";

// Explicit combined run with T06H and Library M04. Do not stub requests.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { fixture, library, midway } = require("./scenario-fixture.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const output = process.env.B08_OUTPUT;
const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2";

test("B08 sends all four orders from the shipping UI to the T06H pilot", async t => {
  const pilot = require("../server/rooms/midway-organization.cjs");
  const p = await fixture(t);
  const coreServer = path.join(p.root, "pilot.cjs");
  fs.writeFileSync(coreServer, 'process.env.MIDWAY_PILOT_ORGANIZATION = "1";\nrequire(' +
    JSON.stringify(require.resolve("../server/server.cjs")) + ');\n');
  await p.start({ coreServer });
  const host = await p.login("host"), guest = await p.login("one");
  const { data: { id } } = await p.request("/pilot/api/partidas", host,
    { mode: "pvp", scenarioId: midway, side: "us", speed: 4 }, 201);
  const api = "/pilot/api/partida/" + id;
  const { data: { invite } } = await p.request(api + "/estado", host);
  const { data: opponent } = await p.request(api + "/entrar", guest, { invite });
  const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: "block" });
  context.setDefaultTimeout(10000);
  const errors = [];
  context.on("weberror", event => errors.push(event.error().message));
  await context.route("**/*", route => new URL(route.request().url()).origin === p.origin ?
    route.continue() : route.abort());
  const page = await context.newPage();
  const el = key => page.locator("#" + key);
  const row = key => page.locator('#fleet .flight-button[data-key="' + key + '"]');
  const open = page.locator('#actions [data-key="organization"]');
  async function visit() {
    const [name, value] = host.split("=");
    await context.addCookies([{ name, value, url: p.origin }]);
    await page.goto(p.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await el("game-area").waitFor();
  }
  async function select(key) {
    await row(key).press("Enter");
    await page.locator('#fleet [aria-pressed=true][data-key="' + key + '"]').waitFor();
  }
  async function capture(label) {
    assert.deepEqual(errors, []);
    if (!output) return;
    fs.mkdirSync(output, { recursive: true });
    await page.screenshot({ path: path.join(output, "pilot-" + label + ".png") });
  }
  async function order(from, action, fields) {
    await select(from);
    await open.press("Enter");
    await el("organization-action").selectOption(action);
    if (fields.count) await el("organization-count").fill(String(fields.count));
    if (fields.to || fields.assignmentId) await el("organization-target").selectOption(fields.to || fields.assignmentId);
    await el("organization-submit").press("Enter");
    await el("organization-review").waitFor();
    await capture(action + (action === "reassign" && from === first ? "-parent" : "") + "-review");
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === api + "/orden"),
      el("organization-submit").press("Enter")
    ]);
    const input = response.request().postDataJSON();
    assert.deepEqual(input.cmd, { kind: "organization", action, from, ...fields });
    assert.equal(response.status(), 200);
    const result = await response.json();
    assert.equal(result.revision, input.revision + 1);
    await el("feedback").filter({ hasText: /accepted/ }).waitFor();
    return result.game.flights;
  }

  // Match T06H's stopped-server fast forward. Only the engine advances
  // the saved room. The next visit goes through normal recovery and login.
  async function advance(until) {
    await page.goto("about:blank");
    await p.stop();
    const catalog = createCatalog({ library });
    const ctx = catalog.main.current;
    const { engine } = ctx;
    const ops = serverOperations();
    const captureFrame = ops.capture(catalog.context);
    const room = v8.deserialize(fs.readFileSync(path.join(p.saves, id + ".bin")));
    pilot.recover(ctx, room, id, true);
    let steps = 0;
    while (!until(room.state)) {
      assert.equal(room.state.phase, "play");
      engine.tick(room.state);
      room.version++;
      if (room.state.phase === "end" || room.state.time % 1 === 0 || pilot.changedHome(room)) captureFrame(room);
      assert.ok(++steps <= engine.LIMIT * 4);
    }
    ops.persist(room, p.saves, fs, v8, path);
    await p.start({ coreServer });
    await visit();
  }

  async function center() {
    await el("zoom-reset").press("Enter");
    for (let i = 0; i < 6; i++) await el("zoom-in").press("Enter");
    await el("map-center").press("Enter");
  }

  await visit();
  await select(first);
  await center();
  const divided = await order(first, "split", { count: 6 });
  const child = Object.values(divided).find(g => g.counter?.parentId === first).id;
  await page.locator('#fleet [aria-pressed=true][data-key="' + child + '"]').waitFor();
  assert.equal(await row(child).locator(".counter-part").innerText(), "2/2");
  assert.equal(await row(second).locator(".counter-part").count(), 0);
  await capture("split");
  await page.reload();
  await page.locator('#fleet [aria-pressed=true][data-key="' + child + '"]').waitFor();
  const moved = await order(first, "reorganize", { count: 1, to: child });
  assert.deepEqual([moved[first].count, moved[child].count], [6, 7]);
  await capture("redistributed");
  await el("start").press("Enter");
  await page.locator("#start:enabled").waitFor();
  await p.request(api + "/orden", guest, { id: crypto.randomUUID(), epoch: opponent.epoch,
    revision: opponent.revision, cmd: { kind: "ready" } });
  await el("setup").waitFor({ state: "hidden" });
  const pending = await order(child, "reassign", { assignmentId: "midway" });
  assert.equal(pending[child].counter.assignmentId, "yorktown");
  assert.equal(pending[child].transferDestination, "midway");
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "Yorktown");
  assert.equal(await open.count(), 0);
  await capture("pending");
  const arrived = key => s => s.flights[key].home === "midway" && s.flights[key].state === "ready";
  await advance(arrived(child));
  await select(child);
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "Midway");
  assert.equal(await row(first).locator(".counter-assignment").innerText(), "Yorktown");
  assert.match(await el("selection-detail").innerText(), /Origin: Yorktown/);
  await center();
  await capture("arrived");
  await order(first, "reassign", { assignmentId: "midway" });
  await advance(arrived(first));
  const reunited = await order(first, "merge", { to: child });
  assert.equal(reunited[child].count, 13);
  assert.equal(reunited[child].counter.part, undefined);
  assert.equal(await row(first).count(), 0);
  assert.equal(await row(child).locator(".counter-part").count(), 0);
  assert.equal(await row(child).getAttribute("aria-pressed"), "true");
  await center();
  await capture("reunited");
  await advance(s => s.phase === "end");
  await el("replay-toggle").click();
  await el("replay-position").waitFor();
  await el("replay-position").press("ArrowRight");
  await select(child);
  assert.equal(await row(child).locator(".counter-part").innerText(), "2/2");
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "Yorktown");
  assert.equal(await open.count(), 0);
  await center();
  await capture("replay");
});
