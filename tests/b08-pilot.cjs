"use strict";

// Explicit combined run with T06H and Library M04. Do not stub requests.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { fixture, library, midway } = require("./scenario-fixture.cjs");
const { resumeRecoveredPlay } = require("./fixtures/midway-view.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const output = process.env.B08_OUTPUT;
const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2";

test("B08 and R01 review and send all four orders from the shipping UI to the T06H pilot", async t => {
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
  const errors = [], sent = [];
  const state = async () => (await p.request(api + "/estado", host)).data;
  const refuse = view => p.request(api + "/orden", host, {
    id: crypto.randomUUID(), epoch: view.epoch, revision: view.revision,
    cmd: { kind: "organization", action: "split", from: first, count: view.game.flights[first].count }
  }, 422);
  let race, lostReply;
  context.on("weberror", event => errors.push(event.error().message));
  await context.route("**/*", async route => {
    const request = route.request(), url = new URL(request.url());
    if (url.origin !== p.origin) return route.abort();
    if (url.pathname === api + "/orden") {
      sent.push(request.postDataJSON());
      if (race) {
        race = false;
        await refuse(await state());
      }
      if (lostReply) {
        lostReply = false;
        const reply = await route.fetch();
        assert.equal(reply.status(), 200);
        return route.abort();
      }
    }
    return route.continue();
  });
  const page = await context.newPage();
  const el = key => page.locator("#" + key);
  const row = key => page.locator('#fleet .flight-button[data-key="' + key + '"]');
  const open = page.locator('#actions [data-key="organization"]');
  const result = el("organization-result");
  const review = el("organization-review");
  const submit = el("organization-submit");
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
  async function inspect(from, action, fields, expected) {
    const before = await state();
    const attempts = sent.length;
    await select(from);
    await open.press("Enter");
    assert.equal((await el("organization-source").locator(".unit-counter").boundingBox()).width, 46);
    await el("organization-action").selectOption(action);
    if (fields.count) await el("organization-count").fill(String(fields.count));
    if (fields.to || fields.assignmentId) await el("organization-target").selectOption(fields.to || fields.assignmentId);
    await submit.press("Enter");
    await review.waitFor();
    for (const face of await result.locator(".unit-counter").all()) assert.equal((await face.boundingBox()).width, 46);
    assert.ok(await review.evaluate(n => n === document.activeElement));
    const cells = result.locator(action === "reassign" ? "dt,dd" : "td");
    assert.deepEqual(await cells.allTextContents(), expected);
    if (action === "split") {
      assert.equal(await result.locator("tbody tr").nth(1).locator(".unit-counter").count(), 0);
    }
    if (fields.to) {
      const options = await el("organization-target").locator("option").evaluateAll(nodes => nodes.map(n => n.value));
      assert.ok(!options.includes(second));
    }
    const after = await state();
    assert.equal(after.revision, before.revision);
    assert.equal(sent.length, attempts);
    for (const id of [from, fields.to, second].filter(Boolean)) {
      assert.equal(after.game.flights[id].count, before.game.flights[id].count);
      assert.deepEqual(after.game.flights[id].counter, before.game.flights[id].counter);
      assert.equal(after.game.flights[id].transferDestination, before.game.flights[id].transferDestination);
    }
    return before;
  }
  async function order(from, action, fields, expected, label = action) {
    await inspect(from, action, fields, expected);
    await capture(label + "-review");
    const [response] = await Promise.all([
      page.waitForResponse(r => new URL(r.url()).pathname === api + "/orden" && r.ok()),
      submit.press("Enter")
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
    await resumeRecoveredPlay(p, api, host, guest);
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
  const splitReview = ["13", "7", "—", "6", "13", "13"];
  const untouched = await inspect(first, "split", { count: 6 }, splitReview);
  await el("organization-cancel").click();
  await review.waitFor({ state: "hidden" });
  assert.ok(await open.evaluate(n => n === document.activeElement));
  assert.equal((await state()).revision, untouched.revision);
  await inspect(first, "split", { count: 6 }, splitReview);
  await refuse(await state());
  await review.waitFor({ state: "hidden" });
  await el("feedback").filter({ hasText: /game state changed/i }).waitFor();
  assert.equal(sent.length, 0);
  await inspect(first, "split", { count: 6 }, splitReview);
  race = true;
  const [rejected] = await Promise.all([
    page.waitForResponse(r => new URL(r.url()).pathname === api + "/orden"),
    submit.press("Enter")
  ]);
  assert.equal(rejected.status(), 409);
  await el("feedback").filter({ hasText: /game state changed/i }).waitFor();
  assert.equal(sent.length, 1);
  assert.deepEqual((await state()).game.flights, untouched.game.flights);

  lostReply = true;
  const divided = await order(first, "split", { count: 6 }, splitReview);
  assert.equal(sent.length, 3);
  assert.deepEqual(sent[2], sent[1]);
  assert.notEqual(sent[0].id, sent[1].id);
  assert.equal(Object.keys(divided).length, Object.keys(untouched.game.flights).length + 1);
  const child = Object.values(divided).find(g => g.counter?.parentId === first).id;
  await page.locator('#fleet [aria-pressed=true][data-key="' + child + '"]').waitFor();
  assert.equal(await row(child).locator(".counter-part").innerText(), "2/2");
  assert.equal(await row(second).locator(".counter-part").count(), 0);
  await capture("split");
  await page.reload();
  await page.locator('#fleet [aria-pressed=true][data-key="' + child + '"]').waitFor();
  const tripled = await order(child, "split", { count: 5 }, ["6", "1", "—", "5", "7", "7", "13", "13"],
    "split-third");
  const third = Object.values(tripled).find(g => g.counter?.parentId === child).id;
  assert.equal(tripled[third].count, 5);
  assert.equal(tripled[third].counter.part.total, 3);
  const redistributed = await order(first, "reorganize", { count: 1, to: child },
    ["7", "6", "1", "2", "5", "5", "13", "13"]);
  assert.deepEqual([redistributed[first].count, redistributed[child].count, redistributed[third].count], [6, 2, 5]);
  const moved = await order(third, "merge", { to: child }, ["5", "0Removed", "2", "7", "6", "6", "13", "13"],
    "merge-with-third");
  assert.deepEqual([moved[first].count, moved[child].count], [6, 7]);
  assert.equal(moved[third], undefined);
  assert.equal(moved[second].count, 12);
  await capture("redistributed");
  await el("start").press("Enter");
  await page.locator("#start:enabled").waitFor();
  await p.request(api + "/orden", guest, { id: crypto.randomUUID(), epoch: opponent.epoch,
    revision: opponent.revision, cmd: { kind: "ready" } });
  await el("setup").waitFor({ state: "hidden" });
  const transferReview = ["Historical origin", "Yorktown", "Effective base", "Yorktown", "Requested destination", "Midway"];
  const pending = await order(child, "reassign", { assignmentId: "midway" }, transferReview);
  assert.equal(pending[child].counter.assignmentId, "yorktown");
  assert.equal(pending[child].transferDestination, "midway");
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "CV-5");
  assert.equal(await row(child).locator(".counter-assignment").getAttribute("title"), "Yorktown");
  assert.equal(await open.count(), 0);
  await capture("pending");
  const arrived = key => s => s.flights[key].home === "midway" && s.flights[key].state === "ready";
  await advance(arrived(child));
  await select(child);
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "Midway");
  assert.equal(await row(first).locator(".counter-assignment").innerText(), "CV-5");
  assert.match(await el("selection-detail").innerText(), /Origin: Yorktown/);
  await inspect(child, "reassign", { assignmentId: "hornet" },
    ["Historical origin", "Yorktown", "Effective base", "Midway", "Requested destination", "Hornet"]);
  await capture("reassign-three-bases");
  await page.keyboard.press("Escape");
  await review.waitFor({ state: "hidden" });
  await center();
  await capture("arrived");
  await order(first, "reassign", { assignmentId: "midway" }, transferReview, "reassign-parent");
  await advance(arrived(first));
  const reunited = await order(first, "merge", { to: child }, ["7", "0Removed", "6", "13", "13", "13"]);
  assert.equal(reunited[first].count, 13);
  assert.equal(reunited[first].counter.part, undefined);
  assert.equal(await row(child).count(), 0);
  assert.equal(await row(first).locator(".counter-part").count(), 0);
  assert.equal(await row(first).getAttribute("aria-pressed"), "true");
  await center();
  await capture("reunited");
  await advance(s => s.phase === "end");
  await el("replay-toggle").click();
  await el("replay-position").waitFor();
  await el("replay-position").press("ArrowRight");
  await select(child);
  assert.equal(await row(child).locator(".counter-part").innerText(), "2/2");
  assert.equal(await row(child).locator(".counter-assignment").innerText(), "CV-5");
  assert.equal(await open.count(), 0);
  await center();
  await capture("replay");
  await el("replay-toggle").click();
  await el("replay-controls").waitFor({ state: "hidden" });
  assert.equal(await open.count(), 0);
  assert.equal(await review.isVisible(), false);
  await select(first);
  assert.equal(await row(first).locator(".counter-assignment").innerText(), "Midway");
  assert.equal(await row(first).locator(".counter-part").count(), 0);
  assert.equal(await row(child).count(), 0);
  assert.equal(await open.count(), 0);
  assert.deepEqual(errors, []);
});
