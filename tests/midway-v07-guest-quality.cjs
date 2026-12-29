"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { frame, rehearsal, create, link, signedHost } = require("./fixtures/l05/v07.cjs");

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
