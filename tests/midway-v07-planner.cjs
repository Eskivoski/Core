"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { randomUUID } = require("node:crypto");
const { setTimeout: delay } = require("node:timers/promises");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { localServer, midway } = require("./scenario-fixture.cjs");

const leader = "akagi-val-1", second = "kaga-val-1", fighter = "akagi-zero-1";
const key = k => '[data-key="' + k + '"]';
const field = id => '[data-coord-time="' + id + '"]';
const decision = name => '[data-decision="' + name + '"]';
const order = r => new URL(r.url()).pathname.endsWith("/orden");

// The 6/5 catalog override runs only in the M07-12 loopback fixture.
// Chrome loads the actual local host, public engine and room transport.
async function room(t, mode = "ai", runway = false) {
  let step;
  const server = await localServer(t, {
    serverFile: require.resolve("./fixtures/m07-12-room.cjs"),
    prepare({ root }) {
      step = path.join(root, "ticks");
      const coordination = process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination");
      return { settings: { MIDWAY_V07_REFERENCE_ASSETS: "1", M07_STEP: step, M07_RUNWAY: runway ? "1" : "0",
        M07_TEST_CLOCK: path.resolve(coordination, "Scenarios/Midway-v07-baseline/server-clock.cjs") } };
    }
  });
  const jp = await server.login("host");
  const { data: { id } } = await server.request("/pilot/api/partidas", jp,
    { scenarioId: midway, mode, side: "jp", speed: 4 }, 201);
  const api = "/pilot/api/partida/" + id;
  const read = (cookie = jp) => server.request(api + "/estado", cookie).then(r => r.data);
  const us = mode === "pvp" && await server.login("one");
  if (us) await server.request(api + "/entrar", us, { invite: (await read()).invite });
  for (const cookie of [jp, us].filter(Boolean)) {
    const { epoch, revision } = await read(cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, id: randomUUID(), cmd: { kind: "ready" } });
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, []);
  });
  const file = path.join(server.saves, id + ".bin");
  const audit = () => v8.deserialize(fs.readFileSync(file)).state.audit.filter(a =>
    a.kind === "coordinate" || a.kind === "coordination");
  async function advance(minutes) {
    fs.writeFileSync(step + ".tmp", String(Math.ceil(minutes * 50) + 1));
    fs.renameSync(step + ".tmp", step);
    for (let i = 0; fs.existsSync(step) && i < 400; i++) await delay(10);
    assert.ok(!fs.existsSync(step));
  }
  async function open(cookie = jp) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, locale: "en-GB" });
    await page.addInitScript(() => {
      const original = CanvasRenderingContext2D.prototype.fillText;
      const arc = CanvasRenderingContext2D.prototype.arc;
      window.meetingPaints = [];
      window.meetingRings = [];
      CanvasRenderingContext2D.prototype.arc = function (x, y, radius, ...rest) {
        if (this.strokeStyle === "#6b3c83") window.meetingRings.push({ x, y, radius });
        return arc.call(this, x, y, radius, ...rest);
      };
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...rest) {
        if (["Rendezvous", "Reunión", "Sammelpunkt", "集结点", "Encontro"].includes(text)) {
          window.meetingPaints.push({ text, x: x - 3, y: y - 12,
            w: Math.ceil(this.measureText(text).width) + 6, h: 17 });
        }
        return original.call(this, text, x, y, ...rest);
      };
    });
    page.setDefaultTimeout(20000);
    page.on("pageerror", e => errors.push(e.message));
    const [name, value] = cookie.split("=");
    await page.context().addCookies([{ name, value, url: server.origin }]);
    const requests = [];
    page.on("request", r => { if (order(r)) requests.push(r.postDataJSON()); });
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    const el = s => page.locator(s);
    await el("#map").waitFor();
    await el("#language").selectOption("en");
    async function select(...ids) {
      await el("#tab-units").click();
      if (await el("#close-selection").isVisible()) await el("#close-selection").click();
      for (const [i, id] of ids.entries()) {
        const unit = el('[data-unit="' + id + '"]');
        if (await unit.isHidden()) {
          const base = await unit.getAttribute("data-base");
          await el('[data-base="' + base + '"] .base-toggle').click();
        }
        await unit.click({ modifiers: i ? ["Shift"] : [] });
      }
    }
    const click = k => el(key(k)).click();
    const plot = async ({ x, y }) => {
      await el(".order-point [name=X]").fill(String(x));
      await el(".order-point [name=Y]").fill(String(y));
      await el(".order-point button").click();
    };
    const plan = async ids => {
      await select(...ids);
      await click("coordAttack");
      await plot(point);
      await click("midway");
    };
    async function send(selector, status = 200) {
      const [response] = await Promise.all([page.waitForResponse(r => order(r.request())), el(selector).click()]);
      assert.equal(response.status(), status);
      return response.json();
    }
    async function capture(name) {
      if (!process.env.M07_BOARD_OUTPUT) return;
      await page.screenshot({ path: path.join(process.env.M07_BOARD_OUTPUT, name + ".png") });
    }
    return { page, el, click, plot, select, plan, send, requests, capture };
  }
  const initial = await read();
  assert.equal(initial.scenario.version, 6);
  assert.equal(initial.scenario.rulesVersion, 5);
  const { x, y } = initial.game.bases.akagi.pos;
  const point = { x: x + 12, y };
  return { server, read, audit, advance, open, jp, us, point };
}

test("two bases, Kaga recovery, onward edits, clock steps and solo rejoin with one wait and release", async t => {
  const { open, read, audit, advance, point } = await room(t);
  const { page, el, click, plot, select, plan, send, requests, capture } = await open();
  await select(leader, fighter);
  assert.equal(await el(key("coordAttack")).count(), 0);
  await plan([leader, second]);
  assert.equal(await el(field("meetAt")).inputValue(), "04:52:00");
  assert.equal(await el(field("deadline")).inputValue(), "04:57:00");
  assert.equal(await el(field(leader)).inputValue(), "04:45:30");
  assert.equal(await el(field(second)).inputValue(), "04:36:45");
  assert.match(await el("#coord-info-" + leader).innerText(), /93\.63/);
  assert.match(await el("#coord-info-" + second).innerText(), /70\.88/);
  assert.ok(await el("#coord-fallback").isHidden());
  await capture("planner-kaga");
  await click("back");
  await plot({ x: 345, y: 170 });
  await click("midway");
  assert.match(await el("#coord-error-" + leader).innerText(), /Insufficient fuel/);
  assert.ok(await el(key("coordConfirm")).isDisabled());
  await click("back");
  await click("undo");
  const waypoint = { x: 105, y: 112 };
  await plot(waypoint);
  await click("midway");
  for (const [id, value, message] of [
    [leader, "04:36:00", /not ready/], [leader, "04:52:00", /miss/],
    [leader, "04:45:01", /15-second/], ["meetAt", "04:51:45", /earliest/],
    ["deadline", "04:51:45", /deadline/], ["deadline", "11:30:00", /15-second/]
  ]) {
    await el(field(id)).fill(value);
    assert.match(await el("#coord-error-" + id).innerText(), message);
    assert.ok(await el(key("coordConfirm")).isDisabled());
    await click("coordAuto");
  }
  await el(field("meetAt")).fill("04:54:15");
  await el(field("deadline")).fill("04:59:30");
  await el(field(second)).fill("04:38:00");
  await advance(1);
  await el("#clock").filter({ hasText: "04:31" }).waitFor();
  assert.equal(await el(field(second)).inputValue(), "04:38:00");
  assert.equal(await el(field("meetAt")).inputValue(), "04:54:15");
  assert.equal((await read()).paused, false);
  assert.deepEqual(requests, []);
  for (const language of ["es", "de", "zh-CN", "pt-BR", "en"]) {
    await el("#language").selectOption(language);
    assert.ok(await el(key("coordConfirm")).isEnabled());
    assert.doesNotMatch(await el(".coord-plan").innerText(), /coord[A-Z]|undefined|NaN|Infinity/);
  }
  const result = await send(key("coordConfirm"));
  const [p] = result.game.coordinated;
  assert.deepEqual([p.point, p.route, p.meetAt, p.deadline], [point, [waypoint], 24.25, 29.5]);
  assert.deepEqual(requests[0].cmd.launches, p.ids.map(id => result.game.flights[id].order.launchAt));
  assert.equal(requests[0].cmd.launches[1], 8);
  assert.equal(requests[0].cmd.fallback, undefined);
  await el(decision("locate")).click();
  assert.equal(requests.length, 1);
  await select(second);
  await send(key("cancel"));
  await advance(30);
  await el(decision("wait")).waitFor();
  assert.ok(await el("#pause").isDisabled());
  assert.equal((await read()).game.time, 29.5);
  const pending = (await read()).game.coordinated;
  await el("#save-game").click();
  await el("#checkpoint-status").filter({ hasText: /04:59:30/ }).waitFor();
  await page.reload();
  await el(decision("wait")).waitFor();
  assert.deepEqual((await read()).game.coordinated, pending);
  assert.equal(await el("#coord-status article").count(), 1);
  assert.match(await el("#urgent-text").innerText(), /Missing squadrons \(1\)/);
  await el("#language").selectOption("es");
  assert.match(await el("#urgent-text").innerText(), /Escuadrillas ausentes \(1\)/);
  assert.equal(await el(decision("wait")).innerText(), "Esperar 5 min más");
  assert.equal(requests.length, 2);
  await capture("planner-decision");
  const waited = await send(decision("wait"));
  assert.equal(waited.game.coordinated[0].deadline, 34.5);
  assert.equal(waited.paused, false);
  await advance(6);
  await el(decision("proceed")).waitFor();
  const done = await send(decision("proceed"));
  assert.equal(done.paused, false);
  assert.deepEqual(done.game.coordinated, []);
  await advance(1);
  assert.equal((await read()).game.time, 35.5);
  assert.deepEqual(audit().map(a => a.decision || a.kind), ["coordinate", "wait", "proceed"]);
});

for (const first of [true, false]) {
  test("assembly releases before the appointment with fighter " + (first ? "first" : "last"), async t => {
    const { open, read, advance, audit } = await room(t);
    const { page, el, plan, send, capture } = await open();
    const ids = first ? [fighter, leader, second] : [leader, second, fighter];
    if (first) await page.setViewportSize({ width: 390, height: 844 });
    await plan(ids);
    if (first) {
      await el(field("meetAt")).fill("04:59:00");
      for (const id of ids) await el(field(id)).fill("04:37:00");
      for (const [width, height] of [[390, 844], [390, 500], [849, 700], [850, 700],
        [1024, 700], [1119, 700], [1120, 700], [1440, 700], [1920, 700]]) {
        await page.setViewportSize({ width, height });
        for (const language of ["en", "es", "de", "zh-CN", "pt-BR"]) {
          await el("#language").selectOption(language);
          if (width === 390 && height === 844) {
            const label = { en: "Rendezvous", es: "Reunión", de: "Sammelpunkt",
              "zh-CN": "集结点", "pt-BR": "Encontro" }[language];
            await page.waitForFunction(text => window.meetingPaints.some(p => p.text === text), label);
            const geometry = await page.evaluate(text => {
              const label = window.meetingPaints.filter(p => p.text === text).at(-1);
              const ring = window.meetingRings.at(-1);
              const canvas = document.querySelector("#map").getBoundingClientRect();
              const badges = [...document.querySelectorAll(".unit-stack-count")].map(e => e.getBoundingClientRect().toJSON());
              return { label: { left: canvas.left + label.x, top: canvas.top + label.y,
                right: canvas.left + label.x + label.w, bottom: canvas.top + label.y + label.h }, badges,
                ring: ring && { left: canvas.left + ring.x - ring.radius - 2,
                  top: canvas.top + ring.y - ring.radius - 2, right: canvas.left + ring.x + ring.radius + 2,
                  bottom: canvas.top + ring.y + ring.radius + 2 } };
            }, label);
            assert.ok(geometry.badges.length, language + ": missing stack badge");
            assert.ok(geometry.ring, language + ": missing rendezvous ring");
            for (const obstacle of [...geometry.badges, geometry.ring]) {
              const a = geometry.label, b = obstacle;
              assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
                language + ": rendezvous caption overlaps ring or stack badge");
            }
            await capture("planner-narrow-" + language);
          }
          const targets = ["meetAt", "deadline", ...ids].map(field);
          targets.push(key("coordConfirm"), key("back"));
          const seen = new Set();
          await el(targets[0]).focus();
          for (let i = 0; i < 30; i++) {
            const current = await page.evaluate(() => {
              const e = document.activeElement, pane = e.closest(".aircraft-guide");
              if (!pane) return null;
              const a = e.getBoundingClientRect(), b = pane.getBoundingClientRect();
              return { id: e.getAttribute("data-coord-time"), key: e.getAttribute("data-key"),
                visible: a.top >= b.top - 1 && a.bottom <= b.bottom + 1 &&
                  a.left >= b.left - 1 && a.right <= b.right + 1 };
            });
            if (current && (current.id || current.key)) {
              const selector = current.id ? field(current.id) : key(current.key);
              if (targets.includes(selector)) {
                assert.ok(current.visible, width + "x" + height + " " + language + ": focused control clipped: " + selector);
                seen.add(selector);
              }
            }
            await page.keyboard.press("Tab");
          }
          assert.deepEqual([...seen].sort(), targets.slice().sort(), width + "x" + height + " " + language + ": keyboard traversal");
        }
      }
    }
    const result = await send(key("coordConfirm"));
    assert.deepEqual(result.game.coordinated[0].ids, ids);
    const planPoint = result.game.coordinated[0].point;
    assert.ok((await el("#coord-status summary").innerText()).includes(
      [planPoint.x, planPoint.y].map(n => +n.toFixed(3)).join(", ")));
    assert.equal(result.game.coordinated[0].meetAt, first ? 29 : 22);
    const release = first ? 21.25 : 21;
    await advance(release - .25);
    assert.equal((await read()).game.coordinated.length, 1);
    await advance(.25);
    await el("#coord-status").waitFor({ state: "hidden" });
    const { game } = await read();
    assert.equal(game.time, release);
    assert.deepEqual(game.coordinated, []);
    assert.deepEqual(ids.map(id => game.flights[id].order.coordinatedWave), ids.map(() => "jp-1"));
    assert.equal(game.flights[fighter].order.kind, "escort");
    assert.equal(game.flights[fighter].order.escortPackage, game.flights[leader].package);
    assert.deepEqual(audit().map(a => a.decision || a.kind), ["coordinate", "proceed"]);
  });
}

test("a live US naval handle, damaged runway conflicts, explicit fallback and cancellation", async t => {
  const { open, read, advance, us, audit } = await room(t, "pvp", true);
  await advance(.25);
  const { el, select, click, plot, send, requests, capture } = await open(us);
  const contact = Object.values((await read(us)).game.intel.us).find(c => c.live && c.kind === "naval");
  assert.match(contact.id, /^c-[0-9a-f]{32}$/);
  const ids = ["hornet-sbd-1", "midway-sbd-1", "midway-buffalo-1", "midway-avenger-1"];
  await select(...ids);
  await click("coordAttack");
  await plot({ x: 210, y: 140 });
  await el('[data-unit="' + contact.id + '"]').click();
  assert.ok(await el(key("coordConfirm")).isDisabled());
  await el("#coord-fallback").selectOption("cancel");
  assert.ok(await el(key("coordConfirm")).isEnabled());
  for (const id of ids.slice(1, 3)) await el(field(id)).fill("04:42:00");
  assert.ok(await el(key("coordConfirm")).isDisabled());
  assert.match(await el(".coord-plan").innerText(), /runway queue/);
  assert.deepEqual(requests, []);
  await capture("planner-runway");
  await click("coordAuto");
  const result = await send(key("coordConfirm"));
  assert.equal(result.game.coordinated[0].target, contact.id);
  assert.equal(requests[0].cmd.fallback, "cancel");
  assert.equal(requests[0].cmd.target, contact.id);
  const slots = requests[0].cmd.launches.slice(1).sort((a, b) => a - b);
  assert.ok(slots[1] >= slots[0] + 3 && slots[2] >= slots[1] + 3);
  assert.doesNotMatch(JSON.stringify((await read()).game), /us-1|hornet-sbd|fallback|deadline|launchAt/);
  const cancelled = await send(decision("cancel"));
  assert.deepEqual(cancelled.game.coordinated, []);
  assert.deepEqual(audit().map(a => a.decision || a.kind), ["coordinate", "cancel"]);
});

for (const fallback of ["proceed", "cancel"]) {
  test("PvP applies private " + fallback + " after the decision tab closes during the grace period", async t => {
    const { open, read, us, advance, audit } = await room(t, "pvp");
    const rival = await open(us);
    const { page, el, plan, select, send, requests } = await open();
    await plan([leader, second]);
    await el("#coord-fallback").selectOption(fallback);
    // Drop the reply after commitment, including the first response's receipt.
    let dropped = false;
    await page.route(url => url.pathname.endsWith("/orden"), async route => {
      if (dropped) return route.continue();
      dropped = true;
      assert.equal((await route.fetch()).status(), 200);
      await route.abort();
    });
    await Promise.all([page.waitForResponse(r => order(r.request()) && r.ok()),
      el(key("coordConfirm")).evaluate(b => { b.click(); b.click(); })]);
    await el(decision("locate")).waitFor();
    assert.ok(dropped);
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[0], requests[1]);
    await select(second);
    await send(key("cancel"));
    const [p] = (await read()).game.coordinated;
    assert.equal(p.fallback, fallback);
    await advance(p.meetAt);
    await el(decision("wait")).waitFor();
    assert.equal(await rival.el("#coord-status article").count(), 0);
    const other = await read(us);
    assert.deepEqual(other.game.coordinated, []);
    assert.doesNotMatch(JSON.stringify(other), /jp-1|akagi-val|evCoord|launchAt|fallback|deadline|audit/);
    const waited = await send(decision("wait"));
    assert.equal(requests.at(-1).cmd.deadline, p.deadline);
    assert.equal(waited.game.coordinated[0].deadline, p.deadline + 5);
    await page.close();
    await advance(11);
    const after = await read(us);
    assert.equal(after.game.time, p.deadline + 6);
    assert.equal(after.pauseVote, null);
    assert.equal(after.paused, false);
    assert.doesNotMatch(JSON.stringify(after.game), /jp-1|akagi-val|evCoord/);
    const rejoin = await open();
    assert.deepEqual(rejoin.requests, []);
    assert.equal(await rejoin.el("#coord-status article").count(), 0);
    const own = (await read()).game;
    assert.deepEqual(own.coordinated, []);
    assert.equal(own.flights[leader].order?.coordinatedWave, fallback === "proceed" ? p.id : undefined);
    assert.deepEqual(audit().map(a => a.decision || a.kind), ["coordinate", "wait", fallback]);
  });
}

test("a connection loss beyond grace keeps the existing room consent policy and the same private plan", async t => {
  const { open, read, us, advance, audit } = await room(t, "pvp");
  const rival = await open(us);
  const own = await open();
  await own.plan([leader, second]);
  await own.el("#coord-fallback").selectOption("proceed");
  const committed = await own.send(key("coordConfirm"));
  await own.select(second);
  await own.send(key("cancel"));
  const [p] = committed.game.coordinated;
  await advance(p.meetAt);
  await own.el(decision("wait")).waitFor();
  await own.page.close();
  // Only the simulation intervals are manual. The service measures
  // presence with Date.now and the opposing browser continues polling.
  await delay(12500);
  await advance(1);
  const interrupted = await read(us);
  assert.equal(interrupted.waitingForResume, true);
  assert.equal(interrupted.pauseReason, "disconnect");
  assert.equal(interrupted.pauseVote, null);
  assert.deepEqual(interrupted.game.coordinated, []);
  const back = await open();
  assert.equal(await back.el("#coord-status article").count(), 1);
  assert.ok(await back.el(decision("wait")).isDisabled());
  assert.deepEqual(back.requests, []);
  await rival.el("#pause:enabled").waitFor();
  await rival.send("#pause");
  await back.el("#decline").waitFor();
  const resumed = await back.send("#pause");
  assert.equal(resumed.paused, false);
  assert.equal(resumed.game.coordinated[0].id, p.id);
  await back.el(decision("wait") + ":enabled").waitFor();
  await advance(6);
  await back.el("#coord-status").waitFor({ state: "hidden" });
  assert.equal((await read(us)).paused, false);
  assert.deepEqual(audit().map(a => a.decision || a.kind), ["coordinate", "proceed"]);
});

test("chart picking, rejected stale takeoff, forecast refresh and explicit resubmission", async t => {
  const { open, read, point, advance, audit } = await room(t);
  const { page, el, click, select, send, requests } = await open();
  await select(leader, second);
  await click("coordAttack");
  const canvas = el("#map"), { width, height } = await canvas.boundingBox();
  const scale = Math.min((width - 24) / 401, (height - 16) / 294);
  const pick = (x, y) => canvas.click({ position: {
    x: width / 2 + (x - 192.5) * scale, y: height / 2 + (y - 140) * scale } });
  await pick(point.x, point.y);
  await pick(120, 115);
  await pick(192.5, 140);
  await el(key("coordConfirm")).waitFor();
  await page.route(url => url.pathname.endsWith("/orden"), async route => {
    await advance(2);
    await route.continue();
  }, { times: 1 });
  const denied = await send(key("coordConfirm"), 422);
  assert.deepEqual(denied.game.coordinated, []);
  await el(key("coordConfirm") + ":enabled").waitFor();
  assert.equal(requests.length, 1);
  assert.deepEqual(audit(), []);
  const accepted = await send(key("coordConfirm"));
  assert.equal(accepted.revision, denied.revision + 1);
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0].id, requests[1].id);
  assert.ok(requests[1].cmd.meetAt > requests[0].cmd.meetAt);
  const [p] = (await read()).game.coordinated;
  assert.equal(p.route.length, 1);
  assert.ok(Math.hypot(p.point.x - point.x, p.point.y - point.y) < 1);
  assert.ok(Math.hypot(p.route[0].x - 120, p.route[0].y - 115) < 1);
  assert.equal(p.target, "midway");
});

test("losing a naval fix drops the schedule without sending or substituting a target", async t => {
  const { open, read, advance, server, jp, us } = await room(t, "pvp");
  await advance(.25);
  const own = await open(us);
  const { el, select, click, plot } = own;
  const contact = Object.values((await read(us)).game.intel.us).find(c => c.live && c.kind === "naval");
  await select("enterprise-sbd-1", "hornet-sbd-1");
  await click("coordAttack");
  await plot({ x: 285, y: 140 });
  await el('[data-unit="' + contact.id + '"]').click();
  await el("#coord-fallback").selectOption("proceed");
  assert.ok(await el(key("coordConfirm")).isEnabled());
  const { epoch, revision, roomId } = await read(jp);
  await server.request("/pilot/api/partida/" + roomId + "/orden", jp,
    { epoch, revision, id: randomUUID(), cmd: { kind: "course", ids: ["hiryu"], route: [{ x: 100, y: 140 }] } });
  await advance(30);
  assert.equal((await read(us)).game.intel.us[contact.id].live, false);
  await el(key("coordConfirm")).waitFor({ state: "detached" });
  assert.ok(await el(key("coordAttack")).isDisabled());
  assert.deepEqual(own.requests, []);
  assert.equal(await el(".coord-plan input").count(), 0);
});

test("a new seat revision discards the old draft and a focused automatic field cannot submit unseen times", async t => {
  const { open, read, advance, server, jp } = await room(t);
  const { el, plan, requests } = await open();
  await plan([leader, second]);
  const input = el(field("meetAt"));
  await input.focus();
  await advance(2);
  await el("#clock").filter({ hasText: "04:32" }).waitFor();
  assert.equal(await input.inputValue(), "04:52:00");
  assert.ok(await el(key("coordConfirm")).isDisabled());
  await el(field("deadline")).focus();
  assert.notEqual(await input.inputValue(), "04:52:00");
  assert.ok(await el(key("coordConfirm")).isEnabled());
  const { epoch, revision, roomId } = await read();
  await server.request("/pilot/api/partida/" + roomId + "/orden", jp,
    { epoch, revision, id: randomUUID(), cmd: { kind: "speed", speed: 2 } });
  await el(key("coordConfirm")).waitFor({ state: "detached" });
  assert.deepEqual(requests, []);
});
