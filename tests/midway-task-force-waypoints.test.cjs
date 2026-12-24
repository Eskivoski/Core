"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { test } = require("node:test");
const v8 = require("node:v8");
const { openRoom } = require("./fixtures/g01/midway.cjs");

test("Midway Task Force controls submit naval orders from grouped counters in Chrome",
  { skip: !process.env.CHROME_BIN }, async t => {
    const room = await openRoom(t);
    await room.server.stop();
    const saved = room.read();
    const point = (x, y) => ({ x, y });
    const positions = {
      enterprise: point(135, 95), hornet: point(146, 95), yorktown: point(225, 160),
      akagi: point(70, 90), tone: point(80, 90),
      kaga: point(120, 130), chikuma: point(128, 130),
      soryu: point(35, 40), hiryu: point(40, 145)
    };
    for (const [id, pos] of Object.entries(positions)) saved.state.bases[id].pos = pos;
    fs.writeFileSync(room.file, v8.serialize(saved));
    await room.restart();
    await room.resume();

    const { chromium } = require("playwright");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [];
    async function visit(side, mobile) {
      const context = await browser.newContext({
        viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        hasTouch: mobile, isMobile: mobile, locale: "en-US"
      });
      context.on("weberror", error => errors.push(error.error().message));
      const { origin } = room.server;
      const [name, value] = room[side].split("=");
      await context.route(url => url.origin !== origin, route => route.abort());
      await context.addCookies([{ name, value, url: origin }]);
      const page = await context.newPage();
      page.setDefaultTimeout(7500);
      await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
      await page.locator("#game-area").waitFor();
      const act = key => page.locator('#actions [data-key="' + key + '"]');
      const fleet = id => page.locator('#fleet .base-button[data-key="' + id + '"]');
      const activate = locator => mobile ? locator.tap() : locator.press("Enter");
      const map = page.locator("#map");
      async function pick(label, id) {
        const card = page.getByRole("button", { name: label, exact: true });
        await card.waitFor();
        if (mobile) {
          await map.scrollIntoViewIfNeeded();
          const [bounds, canvas] = await Promise.all([card.boundingBox(), map.boundingBox()]);
          await map.tap({ position: { x: bounds.x - canvas.x + bounds.width / 2,
            y: bounds.y - canvas.y + bounds.height / 2 } });
        } else await activate(card);
        await activate(page.locator('#stack-members [data-key="' + id + '"]'));
      }
      async function waypoint({ x, y }, meeting = false) {
        await activate(act("waypoint-coordinates"));
        const dialog = page.locator("#chart-point");
        assert.equal(await dialog.locator("legend").last().textContent(), meeting ? "Rendezvous point" : "Chart point");
        await dialog.locator('[name="x"]').fill(String(x));
        await dialog.locator('[name="y"]').fill(String(y));
        await activate(dialog.locator("#chart-point-submit"));
        await dialog.waitFor({ state: "hidden" });
      }
      async function submit(key, expected, status = 200) {
        const [response] = await Promise.all([
          page.waitForResponse(res => new URL(res.url()).pathname === room.api + "/orden"),
          activate(act(key))
        ]);
        assert.deepEqual(response.request().postDataJSON().cmd, expected);
        assert.equal(response.status(), status);
        return (await response.json()).game;
      }
      return { context, page, map, act, fleet, activate, pick, waypoint, submit };
    }

    const us = await visit("us", false);
    const visualGroup = "TF 16 · 2 ships · United States · Enterprise";
    await us.pick(visualGroup, "enterprise");
    assert.equal(await us.act("navalCreate").count(), 0);
    assert.equal(await us.act("navalCourse").count(), 0);
    await us.page.locator("#multi").press("Space");
    await us.pick(visualGroup, "hornet");
    await us.fleet("enterprise").and(us.page.locator('[aria-pressed="true"]')).waitFor();
    await us.fleet("hornet").and(us.page.locator('[aria-pressed="true"]')).waitFor();
    const first = point(150, 100), last = point(160, 105);
    await us.activate(us.act("navalCreate"));
    await us.map.click();
    await us.act("confirm").waitFor();
    await us.activate(us.act("undo"));
    await us.waypoint(first, true);
    await us.activate(us.act("undo"));
    assert.equal(await us.act("confirm").count(), 0);
    await us.page.keyboard.press("Escape");
    await us.act("navalCreate").and(us.page.locator(":focus")).waitFor();
    assert.equal((await room.view(room.us)).game.taskForces, undefined);
    await us.activate(us.act("navalCreate"));
    await us.waypoint(first, true);
    await us.waypoint(last);

    // Let a second client update the same seat while the draft is open.
    // The rejected confirmation must keep the original waypoints available for retry.
    await us.page.route(url => url.pathname === room.api + "/orden", async route => {
      await room.act(room.us, { kind: "course", ids: ["yorktown"], route: [point(230, 160)] });
      await route.continue();
    }, { times: 1 });
    const create = { kind: "taskForce", action: "create", ids: ["enterprise", "hornet"], route: [first, last] };
    const rejected = await us.submit("confirm", create, 409);
    assert.equal(rejected.taskForces, undefined);
    await us.page.getByText("Could not apply the TF order.", { exact: true }).waitFor();
    const created = await us.submit("confirm", create);
    assert.deepEqual(created.taskForces[0].meeting, first);
    assert.equal(created.taskForces[0].number, 1);
    assert.deepEqual(created.taskForces[0].memberIds, ["enterprise", "hornet"]);
    assert.match(await us.page.locator("#selection-detail").textContent(), /TF 1.*Enterprise, Hornet/);

    await us.page.locator("#multi").press("Space");
    await us.pick("TF 1 · 2 ships · United States · Enterprise", "hornet");
    await us.activate(us.act("navalCourse"));
    await us.waypoint(point(154, 98), true);
    await us.waypoint(last);
    const rerouted = await us.submit("confirm", {
      kind: "taskForce", action: "course", number: 1, route: [point(154, 98), last]
    });
    assert.deepEqual(rerouted.taskForces[0].meeting, point(154, 98));

    await us.activate(us.act("route"));
    await us.waypoint(point(155, 110));
    const detached = await us.submit("confirm", { kind: "course", ids: ["hornet"], route: [point(155, 110)] });
    assert.deepEqual(detached.taskForces[0].memberIds, ["enterprise"]);
    await us.page.locator("#multi").press("Space");
    await us.activate(us.fleet("enterprise"));
    assert.equal(await us.act("navalCourse").count(), 0);
    await us.activate(us.act("navalJoin"));
    await us.waypoint(first, true);
    await us.waypoint(last);
    const joined = await us.submit("confirm", {
      kind: "taskForce", action: "join", number: 1, ids: ["hornet"], route: [first, last]
    });
    assert.deepEqual(joined.taskForces[0].memberIds, ["enterprise", "hornet"]);
    assert.equal(joined.taskForces[0].number, 1);
    await us.activate(us.act("navalWithdrawal"));
    await us.waypoint(last);
    assert.equal(await us.act("navalWithdrawAuto").count(), 0);
    const withdrawing = await us.submit("confirm", { kind: "taskForce", action: "withdraw", number: 1, route: [last] });
    assert.equal(withdrawing.taskForces[0].phase, "withdrawing");
    await us.activate(us.act("navalDissolve"));
    await us.act("navalKeepCourse").and(us.page.locator(":focus")).waitFor();
    const kept = await us.submit("navalKeepCourse", { kind: "taskForce", action: "dissolve", number: 1, stop: false });
    assert.deepEqual(kept.taskForces, []);
    assert.deepEqual(kept.bases.enterprise.route, withdrawing.bases.enterprise.route);
    await us.context.close();

    const jp = await visit("jp", true);
    const japaneseGroup = "2 ships · Japan · Akagi";
    await jp.pick(japaneseGroup, "akagi");
    await jp.page.locator("#multi").tap();
    assert.equal(await jp.page.locator("#multi").isChecked(), true);
    await jp.pick(japaneseGroup, "tone");
    assert.deepEqual(await jp.page.locator("#fleet .base-button[aria-pressed=true]").evaluateAll(
      buttons => buttons.map(button => button.dataset.key).sort()), ["akagi", "tone"]);
    await jp.activate(jp.act("navalCreate"));
    await jp.map.tap();
    const [response] = await Promise.all([
      jp.page.waitForResponse(res => new URL(res.url()).pathname === room.api + "/orden"),
      jp.activate(jp.act("confirm"))
    ]);
    assert.equal(response.status(), 200);
    const touchOrder = response.request().postDataJSON().cmd;
    assert.equal(touchOrder.action, "create");
    assert.deepEqual(touchOrder.ids, ["akagi", "tone"]);
    assert.equal(touchOrder.route.length, 1);
    assert.deepEqual((await response.json()).game.taskForces[0].meeting, touchOrder.route[0]);
    await jp.activate(jp.act("navalWithdrawal"));
    const automatic = await jp.submit("navalWithdrawAuto", { kind: "taskForce", action: "withdraw", number: 1 });
    assert.equal(automatic.taskForces[0].phase, "withdrawing");
    await jp.activate(jp.act("navalDissolve"));
    const stopped = await jp.submit("navalStopShips", { kind: "taskForce", action: "dissolve", number: 1, stop: true });
    assert.deepEqual(stopped.taskForces, []);
    assert.deepEqual(stopped.bases.akagi.route, []);
    assert.deepEqual(stopped.bases.tone.route, []);

    await room.act(room.jp, { kind: "taskForce", action: "create", ids: ["akagi", "tone"], route: [first] });
    await room.act(room.jp, { kind: "taskForce", action: "create", ids: ["kaga", "chikuma"], route: [last] });
    await jp.page.reload();
    await jp.page.locator("#game-area").waitFor();
    await jp.pick("TF 2 · 2 ships · Japan · Akagi", "tone");
    await jp.page.locator("#multi").tap();
    await jp.pick("TF 3 · 2 ships · Japan · Kaga", "kaga");
    assert.match(await jp.page.locator("#selection-detail").textContent(), /TF 2.*TF 3/);
    for (const key of ["navalCreate", "navalJoin", "navalCourse", "navalWithdrawal", "navalDissolve"]) {
      assert.equal(await jp.act(key).count(), 0);
    }
    assert.deepEqual((await room.view(room.jp)).game.taskForces.map(force => force.number), [2, 3]);
    await jp.page.locator("#multi").tap();
    await jp.activate(jp.fleet("akagi"));
    for (const [language, label] of [["es", "Disolver TF"], ["de", "TF auflösen"],
      ["zh-CN", "解散特遣舰队"], ["pt-BR", "Dissolver TF"], ["en", "Dissolve TF"]]) {
      await jp.page.locator("#language").selectOption(language);
      assert.equal(await jp.act("navalDissolve").textContent(), label);
    }
    await jp.context.close();

    await room.server.stop();
    await room.restart(false);
    await room.resume();
    const disabled = await visit("us", false);
    await disabled.page.locator("#multi").press("Space");
    await disabled.activate(disabled.fleet("enterprise"));
    await disabled.activate(disabled.fleet("hornet"));
    await disabled.act("route").waitFor();
    assert.equal(await disabled.act("navalCreate").count(), 0);
    await disabled.context.close();
    assert.deepEqual(errors, []);
  });
