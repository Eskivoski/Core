"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const path = require("node:path");
const fs = require("node:fs");
const { rehearsal, signedHost, frame, create, clickOrder, orderAs } = require("./fixtures/l05/v07.cjs");

const key = k => '[data-key="' + k + '"]';
const unit = id => '[data-unit="' + id + '"]';
const action = k => '[data-map-action="' + k + '"]';
const p = (x, y) => ({ x, y });
const sent = req => new URL(req.url()).pathname.endsWith("/orden");
const polls = url => url.pathname.endsWith("/estado");
const poll = async (page, predicate = () => true) =>
  (await page.waitForResponse(async r => polls(new URL(r.url())) && r.ok() &&
    predicate(await r.json()), { timeout: 60000 })).json();

function editor(page) {
  const view = frame(page);
  const el = s => view.locator(s);
  const click = k => el(key(k)).click();
  const order = (k, status) => clickOrder(page, key(k), status);
  const select = async (id, shift = false) => {
    await el("#tab-units").click();
    const row = el(unit(id));
    if (await row.isHidden()) {
      const base = await row.getAttribute("data-base");
      await el('[data-base="' + base + '"] .base-toggle').click();
    }
    await row.click({ modifiers: shift ? ["Shift"] : [] });
  };
  async function plot({ x, y }) {
    await el(".order-point [name=X]").fill(String(x));
    await el(".order-point [name=Y]").fill(String(y));
    await el(".order-point button").click();
  }
  async function confirm(route) {
    for (const point of route) await plot(point);
    assert.ok((await el(".order-detail").innerText()).includes(route.map(({ x, y }) => x + ", " + y).join(" → ")));
    return order("confirm");
  }
  return { view, el, click, order, select, plot, confirm };
}

const enable = organized => ({ env }) => {
  env.MIDWAY_REMOTE_ORGANIZATION = env.MIDWAY_REMOTE_GROUPING = organized ? "1" : "0";
};

for (const side of ["us", "jp"]) {
  const us = side === "us", base = us ? "yorktown" : "akagi";
  const fighter = us ? "yorktown-wildcat-1" : "akagi-zero-1";
  test(side + " installed deployment, repeated submit, real launch, return and recovery",
    { timeout: 150000 }, () => rehearsal(async ({ player, login }) => {
      const page = await signedHost(player, login);
      await create(page, "ai", side);
      const { el, select, click, order, plot } = editor(page);
      const requests = [];
      page.on("request", r => { if (sent(r)) requests.push(r.postDataJSON()); });
      if (us) {
        await page.setViewportSize({ width: 390, height: 844 });
        await el('[data-stack-kind="naval"] .unit-stack-count').press("Enter");
        await el('[data-unit-id="yorktown"]').click();
        await poll(page);
        assert.equal(await el("#selection-detail").innerText(), "Yorktown");
        assert.deepEqual(requests, []);
      } else await select(base);
      await el(action("deploy")).click();
      const pos = p(us ? 215 : 56, 100);
      const [moved] = await Promise.all([page.waitForResponse(r => sent(r.request())), plot(pos)]);
      const setup = await moved.json();
      assert.equal(setup.board.capabilities.organization, false);
      assert.equal(setup.scenario.rulesVersion, 3);
      assert.deepEqual(setup.game.bases[base].pos, pos);
      await clickOrder(page, action("restoreDeployment"));
      const patrol = us ? "midway-pby-1" : "tone-e13a-2";
      await select(patrol);
      if (us) {
        await el(action("heading")).click();
        const [heading] = await Promise.all([page.waitForResponse(r => sent(r.request())), plot(p(115, 10))]);
        assert.equal(heading.status(), 200);
        assert.equal(heading.request().postDataJSON().cmd.field, "heading");
      } else {
        await el(action("route")).click();
        const point = p(110, 110);
        await plot(point);
        const plan = await clickOrder(page, action("confirm"));
        assert.deepEqual(plan.game.flights[patrol].order.route, [point]);
        await clickOrder(page, action("cancel"));
      }
      await select(fighter);
      assert.equal(await el(key("organization")).count(), 0);
      assert.equal((await order("flightLevel:1")).game.flights[fighter].flightLevel, 1);
      assert.ok((await order("flightSpeed:maximum")).game.flights[fighter].maxSpeed);
      await clickOrder(page, "#start");
      await click("route");
      const route = [p(us ? 200 : 80, 90), p(us ? 180 : 90, 100)];
      await plot(route[0]);
      await plot(p(30, 20));
      await click("undo");
      await plot(route[1]);
      for (const language of ["es", "de", "zh-CN", "pt-BR", "en"]) {
        await el("#language").selectOption(language);
        assert.equal(await el(".aircraft-guide").evaluate(panel => panel.scrollWidth > panel.clientWidth + 1), false);
        assert.equal(await el(key("confirm")).isEnabled(), true);
      }
      if (process.env.M07_BOARD_OUTPUT) {
        await el("#unit-actions").evaluate(panel => panel.scrollIntoView({ block: "nearest" }));
        await page.screenshot({ path: path.join(process.env.M07_BOARD_OUTPUT, "orders-" + side + ".png") });
      }
      const text = await el("#actions").innerText();
      assert.match(text, /Estimated arrival/);
      assert.match(text, /Fuel used/);
      assert.match(text, /Recovery margin/);
      assert.ok(text.includes(us ? "200, 90 → 180, 100" : "80, 90 → 90, 100"));
      const prior = requests.length;
      let first;
      const lose = async route => {
        if (first) return route.continue();
        const response = await route.fetch();
        first = await response.json();
        await route.abort("failed");
      };
      const orderUrl = url => url.pathname.endsWith("/orden");
      await page.route(orderUrl, lose);
      const [retried] = await Promise.all([
        page.waitForResponse(r => sent(r.request()) && r.ok()),
        el(key("confirm")).evaluate(b => { b.click(); b.click(); })
      ]);
      await page.unroute(orderUrl, lose);
      const received = await retried.json();
      assert.equal(requests.length, prior + 2);
      assert.deepEqual(requests[prior], requests[prior + 1]);
      assert.equal(first.revision, received.revision);
      assert.deepEqual(received.accepted, [fighter]);
      assert.deepEqual(received.game.flights[fighter].order.route, route);
      assert.deepEqual(requests[prior].cmd.order.route, route);
      assert.ok((await order("launchPriority")).game.flights[fighter].launchPriority);
      const airborne = await poll(page, s => s.game.flights[fighter].state === "air");
      assert.deepEqual(airborne.game.flights[fighter].elements[0].route, route);
      assert.equal((await order("return")).game.flights[fighter].order.kind, "return");
      const home = await poll(page, s => s.game.flights[fighter].state !== "air");
      assert.equal(home.game.flights[fighter].base, base);
      assert.equal(home.game.flights[fighter].sorties, 1);
      assert.equal(requests.length, prior + 4);
    }, enable(false)));
}

for (const side of ["us", "jp"]) {
  const us = side === "us", base = us ? "enterprise" : "akagi";
  const ships = us ? [base, "hornet", "yorktown"] : [base, "kaga", "soryu"];
  const fighter = base + (us ? "-wildcat-1" : "-zero-1");
  const strike = base + (us ? "-sbd-1" : "-val-1");
  test(side + " installed organization, stale split, selection subsets, appointments and task forces",
    { timeout: 90000 }, () => rehearsal(async ({ player, login }) => {
      const page = await signedHost(player, login);
      const id = await create(page, "ai", side);
      const { el, select, click, order, plot, confirm } = editor(page);
      const requests = [];
      page.on("request", r => { if (sent(r)) requests.push(r); });
      const organize = async (choice, count) => {
        await click("organization");
        await click(choice);
        if (count) await el("#order-count").fill(String(count));
        await click("organizationReview");
        return order("organizationConfirm");
      };
      await select(fighter);
      const divided = await organize("split", 2);
      const child = divided.game.organization.units.find(g => g.id === fighter).targets.merge[0];
      assert.equal(divided.game.flights[child].count, 2);
      assert.ok((await el("#order-status").innerText()).includes(child));
      const moved = await organize("reorganize:" + child, 1);
      assert.equal(moved.game.flights[child].count, 3);
      const reunited = await organize("merge:" + child);
      assert.equal(reunited.game.flights[child], undefined);
      await clickOrder(page, "#start");
      const paused = await clickOrder(page, "#pause");
      assert.ok(paused.paused);
      await click("route");
      await plot(p(105, 80));
      const before = requests.length;
      const control = await requests.at(-1).headerValue("x-midway-control");
      const split = await orderAs(page, id, paused, control,
        { kind: "organization", action: "split", from: fighter, count: 1 });
      assert.equal(split.status, 200);
      await el("#order-status").filter({ hasText: "state changed" }).waitFor();
      assert.equal(await el(key("confirm")).count(), 0);
      assert.equal(requests.length, before);
      const offer = split.body.game.organization.units.find(g => g.id === fighter);
      const destination = offer.assignments[0];
      assert.ok(destination);
      const reassigned = await organize("reassign:" + destination);
      assert.equal(reassigned.game.flights[fighter].transferDestination, destination);
      assert.equal(reassigned.game.flights[fighter].base, base);
      await order("cancel");
      await click("transfer");
      await select(destination);
      assert.equal((await order("confirm")).game.flights[fighter].order.target, destination);
      await order("cancel");
      await select(strike, true);
      assert.deepEqual((await order("patrol")).accepted, [fighter]);
      assert.match(await el("#order-status").innerText(), /No new order/);
      assert.equal(await el("#fleet [aria-pressed=true]").count(), 1);
      await order("cancel");
      await select(strike, true);
      await click("route");
      await click("requireStrike");
      await plot(p(120, 80));
      const rejected = await order("confirm", 422);
      assert.equal(rejected.game.flights[fighter].order, null);
      await el("#order-status").filter({ hasText: "rejected" }).waitFor();
      await select(strike, true);
      const peer = fighter.slice(0, -1) + "2";
      await select(peer, true);
      await click("route");
      const route = [p(132, 87), p(118, 100)];
      const formed = await confirm(route);
      assert.deepEqual(formed.accepted, [fighter, peer]);
      assert.deepEqual(formed.game.airWaveRoutes[0].route, route);
      assert.ok(Number.isFinite(formed.game.flights[fighter].routeEstimate.confirmedRendezvousAt));
      await el(".order-forecast").filter({ hasText: "Rendezvous confirmed" }).waitFor();
      await click("withdrawalRoute");
      const recalled = await confirm([p(130, 77)]);
      assert.deepEqual(recalled.accepted.sort(), [fighter, peer].sort());
      await el("#multi").check();
      for (const ship of ships.slice(0, 2)) await select(ship);
      await click("route");
      await plot(p(148, 101));
      const display = await el(".order-forecast").innerText();
      const courses = await order("confirm");
      for (const ship of ships.slice(0, 2)) {
        const [point] = courses.game.bases[ship].route;
        assert.ok(display.includes([point.x, point.y].map(n => +n.toFixed(3)).join(", ")));
      }
      assert.equal(await el("#multi").isChecked(), false);
      await select(ships[1], true);
      await order("stop");
      await select(ships[1], true);
      await click("navalCreate");
      const made = await confirm(route);
      const tf = made.game.taskForces[0];
      assert.deepEqual(tf.memberIds.sort(), ships.slice(0, 2).sort());
      assert.deepEqual(tf.meeting, route[0]);
      await select(ships[2], true);
      await click("navalJoin");
      const joined = await confirm(route);
      assert.deepEqual(joined.game.taskForces[0].memberIds.sort(), ships.slice().sort());
      await click("navalCourse");
      assert.deepEqual((await confirm([route[1]])).game.taskForces[0].meeting, route[1]);
      await click("navalWithdrawal");
      assert.equal((await confirm([p(80, 90)])).game.taskForces[0].phase, "withdrawing");
      await click("navalWithdrawal");
      assert.equal((await order("navalWithdrawAuto")).game.taskForces[0].number, tf.number);
      await click("navalDissolve");
      assert.deepEqual((await order("navalStopShips")).game.taskForces, []);
      await click("navalCreate");
      await confirm(route);
      await click("navalDissolve");
      assert.deepEqual((await order("navalKeepCourse")).game.taskForces, []);
    }, enable(true)));
}

// Seed observations only in the disposable service. Leave projection, expiry,
// permissions, command handling, the public preview and the room clock intact.
function seedContacts({ env, root, preload }) {
  enable(false)({ env });
  const catalog = path.join(root, "Core/server/scenario-catalog.cjs");
  fs.appendFileSync(preload, `
    const catalog = require(${JSON.stringify(catalog)});
    const create = catalog.createCatalog;
    catalog.createCatalog = (...args) => {
      const result = create(...args);
      const rules = result.main.current.engine, start = rules.start;
      rules.start = s => {
        const started = start(s);
        const side = s.human;
        const ids = side === "jp" ? ["enterprise", "hornet"] : ["akagi", "kaga"];
        const record = (id, kind, pos, label, unitType, seen) => {
          s.intel[side][id] = { id, kind, pos, label, unitType, seen, live: false,
            heading: 0, velocity: { x: 0, y: 0 }, source: "visual" };
        };
        ids.forEach((id, i) => record(id, "naval", { x: 100 + 50 * i, y: 130 },
          "Carrier", "carrier", i ? 0 : 2 - rules.contactMinutes("naval")));
        record("air-fix", "air", { x: 135, y: 70 }, "Aircraft", null, 0);
        return started;
      };
      return result;
    };
  `);
}

for (const side of ["us", "jp"]) {
  const us = side === "us", base = us ? "enterprise" : "akagi";
  const fighter = base + (us ? "-wildcat-1" : "-zero-1");
  const strike = base + (us ? "-sbd-1" : "-val-1");
  const kate = "akagi-kate-1";
  test(side + " installed contact targeting, escort, retarget, payload, fan and expiry", { timeout: 60000 },
    () => rehearsal(async ({ player, login }) => {
      const page = await signedHost(player, login);
      const id = await create(page, "ai", side);
      const { el, select, click, order, plot, confirm } = editor(page);
      const requests = [];
      page.on("request", r => { if (sent(r)) requests.push(r); });
      await clickOrder(page, "#start");
      const paused = await clickOrder(page, "#pause");
      const contacts = Object.values(paused.game.intel[side]);
      const [old, other] = contacts.filter(c => c.label === "Carrier");
      const air = contacts.find(c => c.label === "Aircraft");
      assert.match(old.id, /^c-[0-9a-f]{32}$/);
      assert.notEqual(old.id, other.id);
      const route = [p(132, 85), p(122, 91)];
      await select(fighter);
      await click("intercept");
      const map = el("#map");
      // Pick the actual sighting face on the unzoomed chart, then check the
      // opaque handle in the server receipt. No renderer test hooks.
      const at = async point => {
        const pos = await map.evaluate((canvas, { point, width, height }) => {
          const w = canvas.clientWidth, h = canvas.clientHeight;
          const scale = Math.min((w - 24) / (width + 16), (h - 16) / (height + 14));
          return { x: w / 2 + (point.x - width / 2) * scale, y: h / 2 + (point.y - height / 2) * scale };
        }, { point, ...paused.board.map });
        await map.click({ position: pos });
      };
      await at(air.pos);
      assert.equal((await order("confirm")).game.flights[fighter].order.target, air.id);
      await order("cancel");
      await click("escort");
      await select(strike);
      assert.equal((await order("confirm")).game.flights[fighter].order.target, strike);
      await order("cancel");
      await select(strike, true);
      await click("attackRoute");
      await plot(route[0]);
      await plot(route[1]);
      await el(unit(old.id)).click();
      const attack = await order("confirm");
      const bombers = attack.game.flights[strike];
      assert.deepEqual(bombers.order.route, route);
      assert.equal(bombers.order.target, old.id);
      assert.equal(attack.game.flights[fighter].order.escortPackage, bombers.package);
      await select(strike);
      await click("retarget");
      await el(unit(other.id)).click();
      const redirected = await order("confirm");
      assert.equal(redirected.game.flights[strike].order.target, other.id);
      assert.deepEqual((await order("returnWave")).accepted.sort(), [fighter, strike].sort());
      await select(fighter, true);
      await click("route");
      await click("requireStrike");
      assert.ok((await confirm(route)).game.flights[strike].order.requiresStrike);
      await order("cancel");
      if (!us) {
        await select(kate);
        await click("route");
        await plot(route[0]);
        await click("confirm");
        await click("kateTorpedo");
        await click("back");
        await click("confirm");
        assert.ok(await el(key("kateConfirm")).isDisabled());
        await click("kateBombs");
        assert.equal((await order("kateConfirm")).game.flights[kate].order.payload, "bombs");
        await order("cancel");
        await click("attack");
        await click("midway");
        assert.equal((await order("confirm")).game.flights[kate].order.target, "midway");
        await order("cancel");
      }
      const scout = us ? "enterprise-sbdscout-1" : "akagi-katescout-1";
      await select(scout);
      await click("route");
      await at(p(150, 100));
      await click("undo");
      const search = await confirm(route);
      assert.equal(search.game.flights[scout].order.kind, "search");
      assert.deepEqual(search.game.flights[scout].order.route, route);
      await order("cancel");
      await select(strike);
      await clickOrder(page, "#pause");
      await click("attack");
      await el(unit(old.id)).click();
      await el(key("confirm")).waitFor();
      const prior = requests.length;
      const expired = await poll(page, s => !s.board.visibleContacts.includes(old.id));
      await el("#order-status").filter({ hasText: "Contact lost" }).waitFor();
      assert.ok(expired.board.visibleContacts.includes(other.id));
      assert.equal(await el(key("confirm")).count(), 0);
      assert.equal(requests.length, prior);
      const control = await requests.at(-1).headerValue("x-midway-control");
      const denied = await orderAs(page, id, expired, control,
        { kind: "order", ids: [strike], order: { kind: "attack", target: old.id } });
      assert.equal(denied.status, 422);
      assert.equal(denied.body.game.flights[strike].order, null);
    }, seedContacts));
}

// Short-range encounters use controlled starting positions so no clock
// acceleration, random encounter or real account is needed.
function seedVisualRange({ env, root, preload }) {
  enable(false)({ env });
  fs.appendFileSync(preload, `
    const catalog = require(${JSON.stringify(path.join(root, "Core/server/scenario-catalog.cjs"))});
    const create = catalog.createCatalog;
    catalog.createCatalog = (...args) => {
      const result = create(...args);
      const rules = result.main.current.engine, start = rules.start;
      rules.start = s => {
        const started = start(s);
        const us = s.human === "us";
        const base = s.bases[us ? "enterprise" : "akagi"];
        const fighter = s.flights[us ? "enterprise-wildcat-1" : "akagi-zero-1"];
        const scout = s.flights[us ? "enterprise-sbdscout-1" : "akagi-katescout-1"];
        const airborne = (g, pos, fuel) => {
          g.state = "air";
          g.order = { kind: "route", route: [pos] };
          g.elements = [{ id: g.id + "-" + ++g.sorties, group: g.id, count: g.count, pos, status: "air",
            kind: "route", route: [pos], heading: 0, level: 0, levelTarget: 0, ammo: 10, fuel }];
        };
        const position = { x: base.pos.x + (us ? -15 : 15), y: base.pos.y };
        airborne(fighter, position, us ? 9.8 : 8.8);
        const fix = us ? { x: 120, y: 120 } : s.bases.tone.pos;
        airborne(scout, fix, 100);
        const ship = us ? "kaga" : "hornet";
        const sighting = (id, kind, pos, unitType) => {
          s.intel[s.human][id] = { id, kind, pos, unitType, seen: 0, live: true,
            heading: 0, velocity: { x: 0, y: 0 }, source: "visual" };
        };
        sighting(ship, "naval", fix, "carrier");
        sighting("air-fix", "air", position, us ? "kateScout" : "pby");
        return started;
      };
      return result;
    };
  `);
}

for (const side of ["us", "jp"]) {
  const us = side === "us", base = us ? "enterprise" : "akagi";
  test(side + " installed visual tracking, scout suggestion and changed recovery risk", { timeout: 45000 },
    () => rehearsal(async ({ player, login }) => {
      const page = await signedHost(player, login);
      await create(page, "ai", side, ".5");
      const { el, select, click, order, plot } = editor(page);
      const requests = [];
      page.on("request", r => { if (sent(r)) requests.push(r); });
      await clickOrder(page, "#start");
      const paused = await clickOrder(page, "#pause");
      assert.equal(paused.game.time, 0);
      const ship = Object.values(paused.game.intel[side]).find(c => c.kind === "naval");
      await select(base);
      await click("route");
      const course = p(us ? 250 : 19, us ? 50 : 71);
      await plot(course);
      assert.match(await el(".order-detail").innerText(), /no base in reach/);
      const before = requests.length;
      await click("confirm");
      await click("undo");
      await plot(course);
      await click("confirm");
      assert.equal(requests.length, before);
      assert.match(await el(key("confirm")).innerText(), /Accept risk/);
      assert.deepEqual((await order("confirm")).game.bases[base].route, [course]);
      await select(us ? "enterprise-wildcat-1" : "akagi-zero-1");
      await el('[data-key^="scout:"]').click();
      await click("back");
      await click("keepOrders");
      assert.equal(await el('[data-key^="scout:"]').count(), 0);
      assert.equal(requests.length, before + 1);
      await select(us ? "enterprise-sbdscout-1" : "akagi-katescout-1");
      await click("follow");
      await el(unit(ship.id)).click();
      const tracked = await order("confirm");
      assert.equal(tracked.game.flights[tracked.accepted[0]].order.target, ship.id);
      if (!us) {
        await select("tone");
        await click("shadow");
        await el(unit(ship.id)).click();
        const cruiser = await order("confirm");
        assert.equal(cruiser.game.bases.tone.followTarget, ship.id);
        assert.equal((await order("stop")).game.bases.tone.followTarget, null);
      }
    }, seedVisualRange));
}
