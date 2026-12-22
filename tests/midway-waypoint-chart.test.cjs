"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { openRoom, attack, pair, engine } = require("./fixtures/g01/midway.cjs");

const control = key => '#actions [data-key="' + key + '"]';
const row = id => '#fleet [data-key="' + id + '"]';
const point = (x, y) => ({ x, y });

function observeChart() {
  const canvas = CanvasRenderingContext2D.prototype;
  for (const method of ["fillRect", "beginPath", "moveTo", "lineTo", "stroke", "fillText"]) {
    const original = canvas[method];
    canvas[method] = function (...args) {
      if (this.canvas.id === "map") {
        if (method === "fillRect" && args[2] === this.canvas.width && args[3] === this.canvas.height) {
          window.traces = { paths: [], numbers: [] };
        }
        if (method === "beginPath") this.trace = [];
        if (method === "moveTo" || method === "lineTo") this.trace?.push(args);
        if (method === "stroke" && Math.abs(this.lineWidth - 1.45) < .001 && this.trace?.length >= 2) {
          window.traces.paths.push({ points: this.trace, dashed: this.getLineDash().length > 0 });
        }
        if (method === "fillText" && this.font.startsWith("600 13px") && /^\d+$/.test(args[0])) {
          window.traces.numbers.push(Number(args[0]));
        }
      }
      return original.apply(this, args);
    };
  }
}

async function openChart(t, browser, room, side = "jp") {
  const { origin } = room.server;
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-US" });
  t.after(() => context.close());
  const [name, value] = room[side].split("=");
  await context.addCookies([{ name, value, url: origin }]);
  await context.route(url => url.origin !== origin, route => route.abort());
  await context.addInitScript(observeChart);
  const page = await context.newPage();
  page.setDefaultTimeout(7500);
  await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
  await page.locator("#game-area").waitFor();
  await page.locator("#language").selectOption("en");
  return page;
}

async function addWaypoint(page, { x, y }) {
  const trigger = page.locator(control("waypoint-coordinates"));
  await trigger.click();
  await page.locator('#chart-point input[name="x"]').fill(String(x));
  await page.locator('#chart-point input[name="y"]').fill(String(y));
  await page.locator("#chart-point-submit").press("Enter");
  assert.ok(await trigger.evaluate(button => button === document.activeElement));
}

async function confirm(page, kind) {
  const [response] = await Promise.all([
    page.waitForResponse(response => response.url().includes("/orden?") &&
      response.request().postDataJSON().cmd.kind === kind),
    page.locator(control("confirm")).press("Enter")
  ]);
  assert.equal(response.status(), 200);
  await page.locator(control("confirm")).waitFor({ state: "hidden" });
  return { request: response.request().postDataJSON().cmd, reply: await response.json() };
}

async function expectTrack(page, route, dashed, count = route.length) {
  await page.waitForFunction(({ route, dashed, count }) => {
    const canvas = document.getElementById("map");
    const { width, height } = Midway.MAP;
    const scale = Math.min((canvas.width - 24) / (width + 16), (canvas.height - 16) / (height + 14));
    const projected = route.map(({ x, y }) => [
      canvas.width / 2 + (x - width / 2) * scale, canvas.height / 2 + (y - height / 2) * scale
    ]);
    function matches(points) {
      return points.some((_, start) => projected.every(([x, y], i) => {
        const actual = points[start + i];
        return actual && Math.hypot(x - actual[0], y - actual[1]) < .01;
      }));
    }
    const numbers = [...new Set(window.traces.numbers)].sort((a, b) => a - b);
    return window.traces.paths.filter(path => path.dashed === dashed && matches(path.points)).length === 1 &&
      numbers.length === count && numbers.every((number, index) => number === index + 1);
  }, { route, dashed, count }).catch(async error => {
    const chart = await page.evaluate(() => ({
      size: [document.getElementById("map").width, document.getElementById("map").height],
      map: Midway.MAP, traces: window.traces
    }));
    throw new Error(error.message + "\n" + JSON.stringify({ route, dashed, count, chart }));
  });
}

test("The chart draws accepted wave routes and M42-E01 attack withdrawals from the owning seat", {
  skip: !process.env.CHROME_BIN || !engine.draftMissions, timeout: 90000
}, async t => {
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const room = await openRoom(t);
  const escort = "akagi-zero-1";
  const attackers = [...pair, escort];
  assert.deepEqual((await room.act(room.jp, attack(attackers))).accepted, attackers);
  const { game } = await room.advance(15);
  await room.resume();
  assert.ok(attackers.every(id => game.flights[id].state === "air"));

  const page = await openChart(t, browser, room);
  const ids = ["kaga-zero-1", "kaga-zero-2"];
  await page.locator(row("expand-kaga")).click();
  await page.locator(row(ids[0])).click();
  await page.locator("#multi").check();
  await page.locator(row(ids[1])).click();
  await page.getByRole("button", { name: "Plot wave route", exact: true }).click();
  assert.match(await page.locator("#map-mode").innerText(), /first waypoint is the rendezvous/);
  const outward = [point(98, 120), point(120, 132), point(137, 121)];
  for (const p of outward) await addWaypoint(page, p);
  await expectTrack(page, outward, false);
  const plotted = await confirm(page, "order");
  assert.deepEqual(plotted.request.order, { kind: "route", route: outward });
  assert.deepEqual(plotted.reply.accepted, ids);
  assert.ok(ids.every(id => plotted.reply.game.flights[id].state !== "air"));
  assert.deepEqual((await room.view()).game.airWaveRoutes[0].route, outward);
  await page.locator(row(ids[1])).click();
  await expectTrack(page, outward, false);
  await expectTrack(page, [plotted.reply.game.bases.kaga.pos, outward[0]], false, outward.length);
  await page.locator("#zoom-in").click();
  await page.waitForFunction(() => window.traces.numbers.includes(3));
  await page.locator("#zoom-out").click();

  await page.locator(row(escort)).click();
  await page.getByRole("button", { name: "Recall entire wave", exact: true }).waitFor();
  await page.getByRole("button", { name: "Withdrawal route", exact: true }).click();
  const retreat = [point(81, 117), point(63, 117), point(63, 94)];
  for (const p of retreat) await addWaypoint(page, p);
  await expectTrack(page, retreat, true);
  const recalled = await confirm(page, "returnWave");
  assert.deepEqual(recalled.request.route, retreat);
  assert.deepEqual(recalled.reply.accepted.toSorted(), attackers.toSorted());
  await page.locator(row(pair[1])).click();
  await expectTrack(page, retreat, true);
  const owner = (await room.view()).game;
  const wave = owner.airWaveRoutes.find(wave => wave.withdrawing);
  assert.deepEqual(wave.route, retreat);
  assert.deepEqual(wave.memberIds.toSorted(), attackers.toSorted());
  const opponent = (await room.view(room.us)).game;
  assert.deepEqual(opponent.airWaveRoutes, []);
  assert.ok(attackers.every(id => !Object.hasOwn(opponent.flights, id)));

  const { rendezvousEta } = plotted.reply.game.flights[ids[0]].routeEstimate;
  const progressed = await room.advance(plotted.reply.game.time + rendezvousEta + .5);
  const current = progressed.game.airWaveRoutes.find(route => route.number === plotted.reply.game.flights[ids[0]].package);
  assert.deepEqual(current?.route, outward.slice(1), "Keep the common legs after the rendezvous");
  await room.resume();
  const resumed = await openChart(t, browser, room);
  await resumed.locator(row("expand-kaga")).click();
  await resumed.locator(row(ids[0])).click();
  await expectTrack(resumed, outward.slice(1), false);
});

test("The chart uses the live Task Force phase and keeps all 32 valid draft waypoints", {
  skip: !process.env.CHROME_BIN, timeout: 90000
}, async t => {
  const { chromium } = require("playwright");
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const room = await openRoom(t);
  await room.advance(1);
  await room.resume();
  const ids = ["akagi", "kaga"];
  const outgoing = [point(65, 92), point(83, 118), point(115, 128)];
  const { game } = await room.act(room.jp, { kind: "taskForce", action: "create", ids, route: outgoing });
  const force = game.taskForces.find(force => force.memberIds.includes(ids[0]));
  const page = await openChart(t, browser, room);
  await page.locator(row(ids[1])).click();
  await expectTrack(page, outgoing, false);
  const retreat = [point(70, 70), point(50, 84)];
  const withdrawn = await room.act(room.jp, { kind: "taskForce", action: "withdraw", number: force.number, route: retreat });
  assert.notDeepEqual(withdrawn.game.bases[ids[0]].pos, withdrawn.game.bases[ids[1]].pos);
  for (const id of ids) await expectTrack(page, [withdrawn.game.bases[id].pos, outgoing[0]], true, 3);
  await expectTrack(page, [outgoing[0], ...retreat], true);
  await expectTrack(page, [outgoing[0], retreat[0]], true, 3);
  await expectTrack(page, retreat, true, 3);

  await page.locator(row("hiryu")).click();
  await page.locator(control("route")).click();
  const draft = Array.from({ length: 32 }, (_, i) => point(35 + i, 115));
  for (const p of draft) await addWaypoint(page, p);
  await addWaypoint(page, point(68, 115));
  assert.match(await page.locator("#feedback").innerText(), /up to 32 waypoints/);
  await page.locator(control("undo")).click();
  const replacement = point(70, 117);
  await addWaypoint(page, replacement);
  const course = await confirm(page, "course");
  assert.deepEqual(course.request.route, [...draft.slice(0, -1), replacement]);
});
