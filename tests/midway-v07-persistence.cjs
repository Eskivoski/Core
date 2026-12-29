"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { randomUUID } = require("node:crypto");
const { execFileSync } = require("node:child_process");
const { runInNewContext } = require("node:vm");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { library, localServer, midway } = require("./scenario-fixture.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");
const { serverOperations } = require("../scripts/measure-midway-rooms.cjs");
const { validateReplay, projectReplay } = require("../interface/web/v07/replay.js");
const { rosterStatus } = require("../interface/web/v07/cards.js");

test("the pinned standalone writer supplies a complete read-only v.07 replay", t => {
  const M = require("./midway-v07-reference-engine.cjs");
  const game = M.create({ human: "us" });
  game.randomState = 1642;
  M.start(game);
  const html = execFileSync("git", ["cat-file", "blob", "5a5550ce98019eaea69ff3766c5f40f0a3d224cb"], {
    cwd: process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"),
    encoding: "utf8", windowsHide: true, maxBuffer: 2_000_000
  });
  const block = name => {
    const start = html.indexOf("  function " + name + "(");
    assert.ok(start > 0);
    return html.slice(start, html.indexOf("\n  }", start) + 4);
  };
  const snapshot = runInNewContext(["fighterAmmoRemaining", "combatPositions", "snapshotFrame"]
    .map(block).join("\n") + "\nsnapshotFrame", { game, M });
  const frames = [snapshot()];
  while (game.phase === "play" && frames.length < 1682) {
    M.tick(game);
    frames.push(snapshot());
  }
  const json = JSON.stringify({ format: "Midway-Dec-24-12-v01", version: 1, human: "us",
    results: game.results, frames, reports: game.reports, audit: game.audit });
  assert.ok(Buffer.byteLength(json) <= 64 * 1024 * 1024);
  const data = validateReplay(JSON.parse(json));
  assert.equal(data.frames.length, 1681);
  assert.equal(data.frames.at(-1).time, 420);
  const model = projectReplay(data, 380 * 4, "jp", 1);
  const kate = model.flights["kaga-kate-1"];
  assert.equal(kate.airborne[0].kind, "attack");
  assert.ok(!Object.hasOwn(kate.airborne[0], "returning"));
  assert.match(rosterStatus(model, null, key => key, String).flightStatus(kate), /airborne/);
  t.diagnostic(JSON.stringify({ bytes: Buffer.byteLength(json), reports: data.reports.length, results: data.results }));
});

async function rehearsal(t, mode) {
  let step;
  const server = await localServer(t, {
    serverFile: require.resolve("./fixtures/m07-12-room.cjs"),
    prepare({ root }) {
      step = path.join(root, "ticks");
      return { settings: { MIDWAY_V07_REFERENCE_ASSETS: "1", M07_STEP: step,
        M07_TEST_CLOCK: path.resolve(process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"),
          "Scenarios/Midway-v07-baseline/server-clock.cjs") } };
    }
  });
  const host = await server.login("host");
  const side = mode === "ai" ? "us" : "jp";
  const { data: { id } } = await server.request("/pilot/api/partidas", host,
    { scenarioId: midway, mode, side, speed: 4 }, 201);
  const api = "/pilot/api/partida/" + id;
  const file = path.join(server.saves, id + ".bin");
  const saved = () => v8.deserialize(fs.readFileSync(file));
  const read = async (cookie = host) => (await server.request(api + "/estado", cookie)).data;
  const guest = mode === "pvp" && await server.login("one");
  if (guest) await server.request(api + "/entrar", guest, { invite: (await read()).invite });
  async function send(cookie, cmd, status = 200) {
    const { epoch, revision } = await read(cookie);
    return (await server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() }, status)).data;
  }
  for (const cookie of [host, guest].filter(Boolean)) await send(cookie, { kind: "ready" });
  async function advance(minutes) {
    fs.writeFileSync(step + ".tmp", String(Math.ceil(minutes * 50) + 1));
    fs.renameSync(step + ".tmp", step);
    for (let i = 0; fs.existsSync(step) && i < 1000; i++) await delay(10);
    assert.ok(!fs.existsSync(step));
    return read();
  }
  const checkpoint = async (cookie, body, status = 200) =>
    (await server.request(api + "/checkpoint", cookie, body, status)).data;
  const open = async () => {
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-GB" });
    const errors = [];
    page.setDefaultTimeout(15000);
    page.on("pageerror", e => errors.push(e.message));
    t.after(async () => { await browser.close(); assert.deepEqual(errors, []); });
    const [name, value] = host.split("=");
    await page.context().addCookies([{ name, value, url: server.origin }]);
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#map").waitFor();
    await page.selectOption("#language", "en");
    return page;
  };
  return { server, host, guest, read, id, api, saved, file, send, advance, checkpoint, open };
}

function request(state, text) {
  const { roomId, scenario, epoch, revision, chartRevision = 0, game } = state;
  return { roomId, scenarioId: scenario.id, epoch, revision, chartRevision, side: game.human, chart: {
    fleetOrder: Object.values(game.bases).filter(b => b.side === game.human).map(b => b.id).reverse(),
    notes: [{ point: { x: 110, y: 120 }, time: game.time, number: 1, text }]
  } };
}

test("seat-scoped checkpoints reject stale, foreign or state-bearing requests and resume PvP by consent", async t => {
  const { server, host, guest, read, api, saved, file, send, advance, checkpoint } = await rehearsal(t, "pvp");
  const s = await read();
  const { x, y } = s.game.bases.akagi.pos;
  const ids = ["akagi-val-1", "kaga-val-1"];
  await send(host, { kind: "coordinate", ids, target: "midway", point: { x: x + 12, y },
    route: [], meetAt: 22, deadline: 27, launches: [15.5, 6.75], fallback: "proceed" });
  await send(host, { kind: "cancel", ids: [ids[1]] });
  const pending = await advance(22);
  const [plan] = pending.game.coordinated;
  assert.ok(plan.canWait && plan.canProceed);
  const a = request(pending, "private-JP"), b = request(await read(guest), "private-US");
  await server.request(api + "/repeticion", host, undefined, 403);
  const prior = fs.readFileSync(file);
  await checkpoint(await server.login("other"), a, 401);
  await checkpoint(guest, a, 403);
  await checkpoint(host, { ...a, epoch: "old" }, 409);
  await checkpoint(host, { ...a, revision: a.revision - 1 }, 409);
  for (const edit of [{ state: {} }, { history: [] }, { version: 3 }, { chart: { ...a.chart, state: {} } },
    { chart: { ...a.chart, notes: [null] } }, { chart: { ...a.chart, fleetOrder: b.chart.fleetOrder } },
    { chart: { ...a.chart, notes: [{ ...a.chart.notes[0], time: 23 }] } },
    { chart: { ...a.chart, notes: [{ ...a.chart.notes[0], point: { x: -1, y: 5 } }] } }]) {
    await checkpoint(host, { ...a, ...edit }, 400);
  }
  assert.ok(fs.readFileSync(file).equals(prior));
  // An unwritable staging path must leave both the file and live chart intact.
  fs.mkdirSync(file + ".tmp");
  await checkpoint(host, a, 503);
  fs.rmdirSync(file + ".tmp");
  assert.equal((await read()).privateChart, undefined);
  assert.ok(fs.readFileSync(file).equals(prior));
  assert.deepEqual(await checkpoint(host, a), { chartRevision: 1, time: 22 });
  await checkpoint(host, a, 409);
  await checkpoint(guest, b);
  assert.doesNotMatch(JSON.stringify(await read(guest)), /jp-1|private-JP|fallback|deadline|akagi-val/);
  assert.doesNotMatch(JSON.stringify(await read()), /private-US/);
  const original = saved();
  const preview = createMapPreview(library);
  const uninterrupted = preview.engine.attachRandom(original.state);
  await server.start();
  const back = await read();
  const other = await read(guest);
  assert.ok(back.waitingForResume && back.paused && back.pauseReason === "disconnect");
  assert.deepEqual(back.game, pending.game);
  assert.deepEqual(back.privateChart, a.chart);
  assert.deepEqual(other.privateChart, b.chart);
  assert.doesNotMatch(JSON.stringify(other), /jp-1|private-JP|fallback|deadline|akagi-val/);
  await checkpoint(host, a, 409);
  await checkpoint(host, request(back, "not allowed"), 409);
  await send(host, { kind: "coordDecision", plan: plan.id, deadline: plan.deadline, decision: "cancel" }, 422);
  await send(guest, { kind: "pause", paused: true, expectedVote: null });
  assert.equal((await advance(6)).game.time, 22);
  await send(host, { kind: "pause", paused: true, expectedVote: "us" });
  const next = await advance(.25);
  assert.equal(next.game.time, 22.25);
  await checkpoint(host, request(next, "private-JP"));
  preview.engine.tick(uninterrupted);
  const { rng, ...state } = uninterrupted;
  assert.deepEqual(saved().state, state);
  const result = await advance(4.75);
  while (uninterrupted.time < 27) preview.engine.tick(uninterrupted);
  assert.equal(result.paused, false);
  assert.equal(result.game.time, 27);
  assert.deepEqual(result.game.coordinated, []);
  assert.deepEqual(saved().state.audit, uninterrupted.audit);
  assert.equal(saved().state.randomState, uninterrupted.randomState);
  assert.deepEqual(saved().state.audit.filter(e => e.kind === "coordination").map(e => e.decision), ["proceed"]);
  assert.doesNotMatch(JSON.stringify(await read(guest)), /jp-1|private-JP|evCoord/);
});

test("private notes and fleet order return to the same seat without pausing, exporting or issuing an order", async t => {
  const { open, guest, read, saved, advance } = await rehearsal(t, "pvp");
  await advance(1);
  const page = await open();
  const posts = [];
  page.on("request", r => { if (r.method() === "POST") posts.push(new URL(r.url()).pathname.split("/").at(-1)); });
  const first = page.locator(".base-button").first();
  const initial = await first.getAttribute("data-unit");
  await first.press("Alt+ArrowDown");
  await page.click("#toggle-map-notes");
  await page.click("#place-map-note");
  await page.locator("#map").click({ position: { x: 155, y: 160 } });
  const note = "Private <em>course</em>";
  await page.fill("#note-input", note);
  await page.click("#note-editor button[type=submit]");
  await page.locator("#checkpoint-status").filter({ hasText: /Save game/ }).waitFor();
  assert.ok(await page.isDisabled("#import-replay"));
  assert.ok(await page.isDisabled("#export-replay"));
  assert.deepEqual(posts, []);
  await page.click("#save-game");
  await page.locator("#checkpoint-status").filter({ hasText: /Saved.*04:31:00/ }).waitFor();
  assert.deepEqual(posts, ["checkpoint"]);
  assert.equal(saved().seats.jp.chart.notes[0].text, note);
  assert.doesNotMatch(JSON.stringify(await read(guest)), /Private|privateChart/);
  assert.equal((await read()).paused, false);
  await page.reload();
  await page.locator("#map").waitFor();
  assert.equal(await page.locator(".base-button").nth(1).getAttribute("data-unit"), initial);
  await page.click("#toggle-map-notes");
  await page.click("#note-list button");
  assert.equal(await page.textContent("#note-text"), note);
  assert.equal(await page.locator("#note-text em").count(), 0);
  assert.deepEqual(posts, ["checkpoint"]);
});

test("finished room, both replay paths, full inspection and invalid imports never replace play", { timeout: 180000 }, async t => {
  const { server, api, open, read, file, saved, advance, send, host } = await rehearsal(t, "ai");
  // Fast forward only this disposable binary with the real candidate ticks.
  await server.stop();
  const preview = createMapPreview(library);
  const ops = serverOperations();
  const room = saved(), state = preview.engine.attachRandom(room.state);
  const capture = ops.capture(() => preview);
  while (state.time < 419.75) {
    preview.engine.tick(state);
    if (state.time % 1 === 0) capture(room);
  }
  ops.persist(room, server.saves, fs, v8, path);
  await server.start();
  await send(host, { kind: "pause", paused: true });
  const end = await advance(.25);
  assert.equal(end.game.phase, "end");
  assert.equal(saved().history.at(-1).time, 420);
  await server.request(api + "/repeticion", await server.login("other"), undefined, 401);
  const page = await open();
  const calls = [];
  page.on("request", r => { if (r.url().includes(api) && !r.url().includes("/estado")) calls.push(r.method() + " " + new URL(r.url()).pathname.split("/").at(-1)); });
  assert.match(await page.textContent("#result"), /Japan.*33.*20/);
  const sizes = [[390,844], [390,500], [849,768], [850,768], [1024,768], [1119,768],
    [1120,768], [1440,900], [1920,1080]];
  const languages = ["en", "es", "de", "zh-CN", "pt-BR"];
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    for (const lang of languages) {
      await page.selectOption("#language", lang);
      for (const id of ["save-final-game", "replay-toggle", "export-replay"]) {
        const button = page.locator("#" + id);
        await button.focus();
        const bounds = await button.evaluate(el => {
          const r = el.getBoundingClientRect();
          return { focused: document.activeElement === el, rect: r.toJSON(), width: innerWidth,
            height: innerHeight, scroll: el.scrollWidth, client: el.clientWidth };
        });
        const r = bounds.rect;
        assert.ok(bounds.focused && r.left >= -1 && r.right <= width + 1 && r.top >= -1 && r.bottom <= height + 1 &&
          bounds.scroll <= bounds.client + 2, `${width}x${height} ${lang} ${id} ${JSON.stringify(bounds)}`);
      }
      const [response] = await Promise.all([
        page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/checkpoint") && r.request().method() === "POST"),
        page.click("#save-final-game")
      ]);
      assert.equal(response.status(), 200, `${width}x${height} ${lang} final save`);
      await page.locator("#save-final-game:enabled").waitFor();
    }
  }
  await page.selectOption("#language", "en");
  const prior = fs.readFileSync(file);
  await page.click("#replay-toggle");
  const frame = page.frameLocator("#battle-review iframe");
  await frame.locator("#replay-position").waitFor();
  assert.equal(await frame.locator("#replay-time").textContent(), "04:30:00");
  assert.equal(await frame.locator("#replay-view").inputValue(), "us");
  assert.equal(await frame.locator('[data-unit="akagi"]').count(), 0);
  await frame.locator("#replay-view").selectOption("jp");
  assert.equal(await frame.locator('[data-unit="enterprise"]').count(), 0);
  await frame.locator("#replay-position").fill("124");
  assert.equal(await frame.locator("#replay-time").textContent(), "06:34:00");
  await frame.locator("#replay-speed").selectOption("8");
  await frame.locator("#replay-play").click();
  await frame.locator("#replay-time").filter({ hasText: "06:35" }).waitFor();
  await frame.locator("#replay-play").click();
  await frame.locator("#replay-view").selectOption("all");
  assert.equal(await frame.locator(".base-button").count(), 10);
  await frame.locator("#replay-last").click();
  assert.equal(await frame.locator("#replay-time").textContent(), "11:30:00");
  await frame.locator('[data-unit="akagi"]').click();
  assert.match(await frame.locator("#selection-detail").textContent(), /Akagi/);
  assert.ok(await frame.locator("#map-chat").isHidden());
  if (process.env.M07_BOARD_OUTPUT) await page.screenshot({ path: path.join(process.env.M07_BOARD_OUTPUT, "final.png") });
  await page.click("#close-review");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#export-replay")]);
  const filename = await download.path();
  const source = fs.readFileSync(filename, "utf8");
  assert.doesNotMatch(source, /privateChart|notes|chat|roomId|epoch|audit|visualSince|secret|randomState|engagements/);
  assert.equal(JSON.parse(source).frames.length, 421);
  const [viewer] = await Promise.all([page.context().waitForEvent("page"), page.click("#import-replay")]);
  const writes = [], errors = [];
  viewer.on("pageerror", e => errors.push(e.message));
  viewer.on("request", r => { if (r.method() !== "GET" || r.url().includes("/api/")) writes.push(r.url()); });
  await viewer.locator("#import-replay:enabled").waitFor();
  assert.equal(await viewer.evaluate(() => typeof createMidwayRoomTransport), "undefined");
  assert.equal(await viewer.evaluate(() => window.opener), null);
  await viewer.setViewportSize({ width: 390, height: 844 });
  await viewer.setInputFiles("#replay-file", { name: "replay.json", mimeType: "application/json", buffer: Buffer.from(source) });
  await viewer.locator("#replay-position").waitFor();
  await viewer.click("#replay-last");
  await viewer.selectOption("#language", "es");
  const kate = viewer.locator('[data-unit="kaga-kate-1"]');
  await viewer.locator("#replay-position").fill("380");
  assert.equal(await kate.count(), 0);
  for (const side of ["jp", "all"]) {
    await viewer.selectOption("#replay-view", side);
    await viewer.locator('[data-unit="kaga"] + .base-toggle').click();
    for (const n of ["380", "381"]) {
      await viewer.locator("#replay-position").fill(n);
      assert.match(await kate.innerText(), /De regreso/);
    }
  }
  await viewer.selectOption("#replay-view", "us");
  assert.equal(await kate.count(), 0);
  await viewer.click("#replay-last");
  assert.equal(await viewer.textContent("#replay-time"), "11:30:00");
  if (process.env.M07_BOARD_OUTPUT) await viewer.screenshot({ path: path.join(process.env.M07_BOARD_OUTPUT, "local.png"), fullPage: true });
  for (const [width, height] of sizes) for (const lang of languages) {
    await viewer.setViewportSize({ width, height });
    await viewer.selectOption("#language", lang);
    const context = `${width}x${height} ${lang}`;
    assert.ok(await viewer.locator("#replay-position").getAttribute("aria-label"));
    assert.ok(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth), context);
    for (const id of ["replay-view", "replay-speed", "replay-play", "replay-position", "replay-last"]) {
      const control = viewer.locator("#" + id);
      await control.focus();
      assert.ok(await control.evaluate(el => {
        const r = el.getBoundingClientRect();
        return document.activeElement === el && r.left >= 0 && r.right <= innerWidth &&
          r.top >= 0 && r.bottom <= innerHeight &&
          (el.tagName !== "BUTTON" || el.scrollWidth <= el.clientWidth + 2);
      }), context + " " + id);
    }
    await viewer.locator("#replay-position").fill("1");
    await viewer.locator("#replay-position").press("ArrowRight");
    assert.equal(await viewer.locator("#replay-position").inputValue(), "2", context + " keyboard seek");
    await viewer.selectOption("#replay-view", "jp");
    await viewer.locator('[data-unit="akagi"]').click();
    assert.equal(await viewer.locator("#actions button:visible").count(), 0, context + " review orders");
  }
  await viewer.selectOption("#language", "es");
  await viewer.click("#replay-last");
  for (const malformed of ["{", '{"format":"Midway-room-replay","version":2}', '{"state":{},"format":"Midway-Dec-24-12-v01-save"}']) {
    await viewer.locator('[role="alert"]').evaluate(el => el.textContent = "");
    await viewer.setInputFiles("#replay-file", { name: "wrong.json", mimeType: "application/json", buffer: Buffer.from(malformed) });
    await viewer.locator('[role="alert"]').filter({ hasText: /incompatible/ }).waitFor();
    assert.equal(await viewer.textContent("#replay-time"), "11:30:00");
  }
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  assert.deepEqual(calls, [...Array(45).fill("POST checkpoint"), "GET repeticion"]);
  assert.ok(fs.readFileSync(file).equals(prior));
  assert.deepEqual((await read()).game, end.game);
});
