"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { frame, rehearsal, create, link, signedHost, clickOrder } = require("./fixtures/l05/v07.cjs");

test("mobile invitation first identification submit with replay link and concurrent browsers", { timeout: 90000 }, () =>
  rehearsal(async ({ player, login, inbox, origin }) => {
    const host = await signedHost(player, login);
    const id = await create(host, "pvp", "jp");
    const guest = await player(true);
    const background = await Promise.all([player(), player()]);
    await guest.goto(await link(host, id));
    const view = frame(guest), form = view.locator("#account-login");
    await view.locator("#open-review:visible").waitFor();
    await form.locator("input[type=email]").fill("guest@example.test");
    const response = guest.waitForResponse(r => r.url().includes("/api/access/email/") && r.request().method() === "POST");
    const [, sent] = await Promise.all([
      form.locator("button[type=submit]").click(), response,
      ...background.map(page => page.reload())
    ]);
    assert.equal(sent.status(), 200);
    await form.locator("[autocomplete=one-time-code]").waitFor();
    assert.ok(await view.locator("#lobby-status").textContent());
    await form.locator("[autocomplete=one-time-code]").fill(inbox.get("guest@example.test"));
    await form.locator("button[type=submit]").click();
    await view.locator("#start").waitFor();
    assert.equal(await view.locator("#side").inputValue(), "us");
    assert.ok(new URL(origin).protocol === "https:");
  }));

test("live orders and checkpoints across languages and viewport sizes", { timeout: 180000 }, () =>
  rehearsal(async ({ player, login }) => {
    const page = await signedHost(player, login);
    await create(page, "ai", "us");
    const view = frame(page), key = name => view.locator('[data-key="' + name + '"]');
    await clickOrder(page, "#start");
    await clickOrder(page, "#pause");
    await view.locator("#tab-units").click();
    const unit = view.locator('[data-unit="yorktown-wildcat-1"]');
    if (await unit.isHidden()) await view.locator('[data-base="yorktown"] .base-toggle').click();
    await unit.click();
    const posts = [];
    page.on("request", req => { if (req.method() === "POST") posts.push(new URL(req.url()).pathname.split("/").at(-1)); });
    for (const [width, height] of [[390,844], [390,500], [849,768], [850,768], [1024,768],
      [1119,768], [1120,768], [1440,900], [1920,1080]]) {
      await page.setViewportSize({ width, height });
      for (const language of ["en", "es", "de", "zh-CN", "pt-BR"]) {
        const label = `${width}x${height} ${language}`;
        await view.locator("#language").selectOption(language);
        assert.ok((await view.locator("#clock").textContent()).trim(), label + " clock");
        await key("route").click();
        await view.locator(".order-point [name=X]").fill("200");
        await view.locator(".order-point [name=Y]").fill("90");
        await view.locator(".order-point button").click();
        for (const target of [key("confirm"), key("back")]) {
          await target.focus();
          assert.ok(await target.evaluate(el => {
            const r = el.getBoundingClientRect(), p = el.closest(".aircraft-guide").getBoundingClientRect();
            return document.activeElement === el && r.left >= p.left - 1 && r.right <= p.right + 1 &&
              r.top >= p.top - 1 && r.bottom <= p.bottom + 1 && el.scrollWidth <= el.clientWidth + 2;
          }), label + " order action clipped");
        }
        await key("back").press("Enter");
        assert.equal(await key("confirm").count(), 0, label + " cancel draft");
        const [response] = await Promise.all([
          page.waitForResponse(r => new URL(r.url()).pathname.endsWith("/checkpoint") && r.request().method() === "POST"),
          view.locator("#save-game").click()
        ]);
        assert.equal(response.status(), 200, label + " save");
        await view.locator("#save-game:enabled").waitFor();
      }
    }
    assert.deepEqual(posts, Array(45).fill("checkpoint"));
    await key("route").click();
    await view.locator(".order-point [name=X]").fill("200");
    await view.locator(".order-point [name=Y]").fill("90");
    await view.locator(".order-point button").click();
    await clickOrder(page, '[data-key="confirm"]');
    await clickOrder(page, '[data-key="cancel"]');
    assert.deepEqual(posts.slice(-2), ["orden", "orden"]);
  }));
