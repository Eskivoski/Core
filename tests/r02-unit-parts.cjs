"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { fixture, library, midway } = require("./scenario-fixture.cjs");
const { resumeRecoveredPlay } = require("./fixtures/midway-view.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const pilot = require("../server/rooms/midway-organization.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");

const first = "yorktown-wildcat-1", second = "yorktown-wildcat-2";
const output = process.env.R02_OUTPUT;
const members = flights => Object.values(flights).filter(g => g.counter.entryId === first);

test("R02 shows only the selected deployment in each live and replay view", async t => {
  const p = await fixture(t);
  const host = await p.login("host"), guest = await p.login("one");
  const create = async () => (await p.request("/pilot/api/partidas", host,
    { mode: "pvp", scenarioId: midway, side: "us", speed: 4 }, 201)).data.id;
  const ordinary = await create();
  const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const errors = [], orders = [];
  if (output) fs.mkdirSync(output, { recursive: true });

  async function client(width, height) {
    const touch = width < 600;
    const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      locale: "en-US", serviceWorkers: "block" });
    context.setDefaultTimeout(15000);
    const page = await context.newPage();
    page.on("pageerror", e => errors.push(e.message));
    page.on("request", r => {
      if (new URL(r.url()).pathname.endsWith("/orden")) orders.push(r.method());
    });
    const panel = page.locator("#unit-parts");
    const summary = panel.locator("summary");
    const row = key => page.locator('#fleet .flight-button[data-key="' + key + '"]');
    async function visit(id, cookie = host) {
      const [name, value] = cookie.split("=");
      await context.addCookies([{ name, value, url: p.origin }]);
      await page.goto(p.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
      await page.locator("#game-area").waitFor();
    }
    async function select(key) {
      if (touch) await row(key).tap();
      else await row(key).press("Enter");
      await page.locator('#fleet [aria-pressed=true][data-key="' + key + '"]').waitFor();
    }
    async function empty() {
      await panel.waitFor({ state: "hidden" });
      assert.equal((await panel.textContent()).trim(), "");
    }
    async function inspect(view, key) {
      const parts = members(view.game.flights);
      const total = field => parts.reduce((sum, g) => sum + g[field], 0);
      await summary.waitFor();
      if (!await panel.evaluate(n => n.open)) {
        if (touch) await summary.tap();
        else await summary.press("Enter");
      }
      await panel.locator("ul").waitFor();
      assert.equal(await summary.innerText(), "Unit parts · " + total("count") + "/" + total("initial") + " aircraft");
      const expected = parts.map(g => {
        const c = g.counter;
        const base = id => view.game.bases[id].name;
        return ["Part " + c.part.index + (c.part.sparse ? "" : " of " + c.part.total) + (g.id === key ? " · Selected" : ""),
          g.count + "/" + g.initial + " aircraft" + (g.state === "lost" ? " · Lost" : ""),
          "Origin: " + base(c.originId), "Effective base: " + base(c.assignmentId),
          g.transferDestination && "Requested destination: " + base(g.transferDestination)].filter(Boolean);
      });
      const items = panel.getByRole("listitem");
      assert.deepEqual(await items.evaluateAll(nodes => nodes.map(n => Array.from(n.children, e => e.textContent))), expected);
      assert.equal(await items.locator("strong").count(), parts.length);
      assert.equal(await panel.locator('[aria-current=true] strong').textContent(), expected[parts.findIndex(g => g.id === key)][0]);
    }
    async function capture(label) {
      const guide = page.locator(".aircraft-guide");
      await panel.locator("li").last().scrollIntoViewIfNeeded();
      assert.ok(await guide.evaluate(n => n.scrollWidth <= n.clientWidth + 1));
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      if (output) await guide.screenshot({ path: path.join(output, width + "-" + label + ".png") });
    }
    return { page, context, visit, select, row, empty, inspect, capture, summary, panel };
  }

  const ui = await client(1440, 900);
  const { page, visit, select, row, empty, inspect, capture, panel, summary } = ui;
  await visit(ordinary);
  await select(first);
  await empty();
  await page.goto("about:blank");
  p.overrides.MIDWAY_PILOT_ORGANIZATION = "1";
  await p.start();
  const id = await create();
  const api = "/pilot/api/partida/" + id;
  const state = async (cookie = host) => (await p.request(api + "/estado", cookie)).data;
  const { invite } = await state();
  await p.request(api + "/entrar", guest, { invite });
  async function send(cmd, cookie = host) {
    const { epoch, revision } = await state(cookie);
    return (await p.request(api + "/orden", cookie, { epoch, revision, cmd, id: crypto.randomUUID() })).data;
  }
  const act = (action, from, fields) => send({ kind: "organization", action, from, ...fields });

  // As in T06H, stop the listener and use the real engine and capture path
  // on the disposable binary. The browser always reads the recovered room.
  const catalog = createCatalog({ library });
  const ctx = catalog.main.current;
  const ops = serverOperations();
  const record = ops.capture(catalog.context);
  async function advance(until, beforeTick = () => {}) {
    await page.goto("about:blank");
    await p.stop();
    const room = v8.deserialize(fs.readFileSync(path.join(p.saves, id + ".bin")));
    pilot.recover(ctx, room, id, true);
    for (let tick = 0; !until(room.state); tick++) {
      assert.ok(tick < ctx.engine.LIMIT * 4 && room.state.phase === "play");
      beforeTick(room.state);
      ctx.engine.tick(room.state);
      room.version++;
      if (room.state.phase === "end" || room.state.time % 1 === 0 || pilot.changedHome(room) || until(room.state)) record(room);
    }
    ops.persist(room, p.saves, fs, v8, path);
    await p.start();
    await resumeRecoveredPlay(p, api, host, guest);
    await visit(id);
    return state();
  }

  await visit(id);
  await select(first);
  await empty();
  const split = await act("split", first, { count: 6 });
  const child = members(split.game.flights)[1].id;
  await inspect(split, first);
  assert.ok(await summary.evaluate(n => n === document.activeElement && n.matches(":focus-visible")));
  await summary.press("Space");
  await panel.locator("ul").waitFor({ state: "hidden" });
  await summary.click();
  await select(second);
  await empty();
  await select(child);
  await inspect(split, child);
  const updated = await act("reorganize", first, { to: child, count: 1 });
  await panel.locator("li").last().filter({ hasText: "7/7 aircraft" }).waitFor();
  await inspect(updated, child);
  await page.reload();
  await page.locator('#fleet [aria-pressed=true][data-key="' + child + '"]').waitFor();
  await inspect(updated, child);
  await send({ kind: "ready" });
  await send({ kind: "ready" }, guest);
  const pending = await act("reassign", child, { assignmentId: "midway" });
  await panel.getByText("Requested destination: Midway").waitFor();
  await inspect(pending, child);
  assert.match(await page.locator("#selection-detail").innerText(), /Effective base: Yorktown · Requested destination: Midway/);
  await select(first);
  await inspect(pending, first);
  await capture("pending");
  if (output) {
    await page.evaluate(require("axe-core").source);
    const result = await page.evaluate(() => axe.run("#unit-parts"));
    fs.writeFileSync(path.join(output, "axe.json"), JSON.stringify(result, null, 2));
    assert.deepEqual(result.violations.map(v => v.id), []);
  }
  const other = await client(390, 844);
  await other.visit(id, guest);
  await other.empty();
  assert.equal(await other.row(child).count(), 0);
  assert.doesNotMatch(await other.page.locator("#fleet").innerText(), /VF-3/);
  await other.context.close();
  await p.request(api + "/repeticion", guest, undefined, 403);

  const ready = key => s => s.flights[key].home === "midway" && s.flights[key].state === "ready";
  const arrived = await advance(ready(child));
  await select(child);
  await inspect(arrived, child);
  await select(first);
  await inspect(arrived, first);
  await capture("separate-bases");
  for (const [width, height] of [[320, 740], [390, 844]]) {
    const mobile = await client(width, height);
    await mobile.visit(id);
    await mobile.select(first);
    await mobile.inspect(arrived, first);
    assert.ok((await mobile.summary.boundingBox()).height >= 44);
    await mobile.page.locator("#map-contrast").tap();
    await mobile.page.locator("#zoom-in").tap();
    await mobile.capture("contrast");
    for (const [lang, heading, selected] of [
      ["es", "Partes de la unidad", "Seleccionada"], ["de", "Einheitsteile", "Ausgewählt"],
      ["zh-CN", "编队各分队", "已选中"], ["pt-BR", "Partes da unidade", "Selecionada"],
      ["en", "Unit parts", "Selected"]
    ]) {
      await mobile.page.locator("#language").selectOption(lang);
      assert.ok((await mobile.summary.innerText()).startsWith(heading));
      assert.ok((await mobile.panel.locator("[aria-current]").innerText()).includes(selected));
      await mobile.capture(lang);
    }
    await mobile.inspect(arrived, first);
    await mobile.context.close();
  }
  await act("reassign", first, { assignmentId: "midway" });
  const both = await advance(ready(first));
  await select(first);
  await inspect(both, first);
  await summary.focus();
  const merged = await act("merge", first, { to: child });
  await empty();
  assert.equal(await page.evaluate(() => document.activeElement.id), "close-selection");
  assert.match(await page.locator("#selection-detail").innerText(), /13\/13 aircraft.*Origin: Yorktown · Effective base: Midway/);
  assert.equal(merged.game.flights[child], undefined);

  // Deterministic loss fixture. Exhaust fuel in a newly split part
  // after launch and let the normal tick record the loss.
  const again = await act("split", first, { count: 2 });
  const last = members(again.game.flights)[1].id;
  await inspect(again, first);
  assert.deepEqual(await panel.locator("li strong").allTextContents(), ["Part 1 · Selected", "Part 3"]);
  for (const [key, number] of [[first, "1"], [last, "3"]]) {
    assert.equal(await row(key).locator(".counter-part").textContent(), number);
    assert.match(await row(key).locator(".unit-counter").getAttribute("aria-label"), new RegExp("Part " + number + " ·"));
  }
  await act("reassign", last, { assignmentId: "yorktown" });
  const lost = await advance(s => s.flights[last].state === "lost", s => {
    const g = s.flights[last];
    if (g.state === "air") g.elements[0].fuel = 0;
  });
  await select(first);
  await inspect(lost, first);
  assert.match(await summary.innerText(), /11\/13 aircraft/);
  await select(last);
  await inspect(lost, last);
  await capture("loss");

  await advance(s => s.phase === "end");
  const { frames, audit } = (await p.request(api + "/repeticion", host)).data;
  const [divide, move, request, parentRequest, merge, repeat, departure] =
    audit.filter(e => e.kind === "organization").map(e => e.frame);
  assert.equal(frames[divide].time, frames[move].time);
  const landing = frames.findIndex(f => members(f.flights).some(g => g.counter.assignmentId === "midway"));
  const loss = frames.findIndex(f => f.flights.some(g => g.id === last && g.state === "lost"));
  assert.ok(request < landing && landing < parentRequest && departure < loss);
  await page.locator("#replay-toggle").click();
  const position = page.locator("#replay-position");
  await position.waitFor();
  const seek = index => position.evaluate((n, i) => {
    n.value = i;
    n.dispatchEvent(new Event("input", { bubbles: true }));
  }, index);
  await select(first);
  await empty();
  await seek(divide);
  await inspect(split, first);
  await seek(move);
  await inspect(updated, first);
  await seek(request);
  await inspect(pending, first);
  await capture("replay-pending");
  await select(child);
  await seek(landing - 1);
  await inspect(pending, child);
  await seek(landing);
  await inspect(arrived, child);
  await seek(merge - 1);
  await inspect(both, child);
  await select(first);
  await seek(merge);
  await empty();
  assert.match(await page.locator("#selection-detail").innerText(), /13\/13 aircraft.*Effective base: Midway/);
  await seek(repeat);
  await inspect(again, first);
  await seek(loss);
  await inspect(lost, first);
  await seek(landing);
  await select(child);
  await inspect(arrived, child);
  assert.equal(await page.locator("#actions button").count(), 0);
  await page.locator("#replay-view").selectOption("jp");
  await empty();
  assert.equal(await row(child).count(), 0);
  assert.doesNotMatch(await page.locator("#unit-actions").innerText(), /Yorktown|VF-3/);
  await page.locator("#replay-view").selectOption("all");
  await select(child);
  await inspect(arrived, child);
  await seek(0);
  await empty();
  assert.equal(await row(child).count(), 0);
  assert.deepEqual(orders, []);
  assert.deepEqual(errors, []);
});
