"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { randomUUID } = require("node:crypto");
const { prefix, frame, rehearsal, create, link, signedHost, post, scenarioId } = require("./fixtures/l05/v07.cjs");

test("two installed HTTPS seats, lost receipt, real sequence, permissions and reconnect", { timeout: 90000 }, () =>
  rehearsal(async ({ player, login, at, origin }) => {
    const host = await signedHost(player, login), guest = await player(true);
    const id = await create(host, "pvp", "jp");
    const home = frame(host), away = frame(guest);
    const chat = url => url.pathname.endsWith("/" + id + "/chat");
    const poll = url => url.pathname.endsWith("/" + id + "/estado");
    await home.locator("#chat-toggle").click();
    assert.ok(!await home.locator("#chat-input").isEditable());
    await guest.goto(await link(host, id));
    await login(guest, "guest", true);
    await away.locator("#start").waitFor();
    await home.locator("#chat-input:read-write").waitFor();

    const sent = [];
    let accepted;
    await host.route(chat, async route => {
      sent.push(route.request().postDataJSON());
      if (sent.length !== 1) return route.continue();
      const response = await route.fetch();
      accepted = await response.json();
      await route.abort();
    });
    const text = '<img src=x onerror="alert(1)"> & ready';
    await home.locator("#chat-input").fill(text);
    await home.locator("#chat-input").press("Enter");
    await home.locator("#chat-input:read-write").waitFor();
    await away.locator("#chat-toggle").filter({ hasText: "(1)" }).waitFor();
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[0], sent[1]);
    assert.deepEqual(accepted.chat.map(m => [m.seq, m.side, m.text]), [[1, "jp", text]]);
    assert.equal(await home.locator("#chat-input").inputValue(), "");
    assert.equal(await home.locator("#chat-messages li").count(), 1);
    assert.equal(await away.locator("#chat-messages li").count(), 1);
    assert.ok((await away.locator("#chat-preview").textContent()).endsWith(text));
    assert.equal(await away.locator("#map-chat img").count(), 0);
    await away.locator("#language").selectOption("es");
    assert.equal(await away.locator("#chat-toggle").getAttribute("aria-label"), "Chat · Sin leer: 1");
    await away.locator("#chat-toggle").click();
    assert.equal(await away.locator("#chat-toggle").getAttribute("aria-label"), "Chat");
    await away.locator("#chat-input").fill("Recibido");
    await away.locator("#chat-send").click();
    await home.locator("#chat-messages li").nth(1).waitFor();
    await away.locator("#chat-input").press("Escape");
    assert.ok(await away.locator("#chat-toggle").evaluate(b => b === document.activeElement));
    await home.locator("#chat-input").fill("Retry later");
    await home.locator("#chat-send").click();
    await home.locator("#chat-error").waitFor();
    assert.equal(await home.locator("#chat-input").inputValue(), "Retry later");
    at(1);
    await home.locator("#chat-send").click();
    await away.locator("#chat-toggle").filter({ hasText: "(1)" }).waitFor();
    const [request] = await Promise.all([host.waitForRequest(r => poll(new URL(r.url()))),
      home.locator("#chat-messages li").nth(2).waitFor()]);
    const control = await request.headerValue("x-midway-control");
    const access = await host.request.get(origin + prefix + "/api/access");
    const path = "partida/" + id + "/chat";
    const submit = (side, message) => post(host, path, { roomId: id, side, scenarioId, message, id: randomUUID() },
      { "X-Midway-View": access.headers()["x-midway-view"], "X-Midway-Control": control });
    assert.equal((await submit("us", "spoof")).status, 403);
    assert.equal((await submit("jp", "x".repeat(241))).status, 400);
    const offline = route => route.abort();
    await host.route(poll, offline);
    await home.locator("#room-status").filter({ hasText: /Reconnecting/ }).waitFor();
    assert.equal(await home.locator("#chat-input").isEditable(), false);
    await host.unroute(poll, offline);
    await home.locator("#chat-input:read-write").waitFor();
    const next = await (await host.waitForResponse(r => poll(new URL(r.url())))).json();
    assert.equal(next.revision, accepted.revision);
    assert.deepEqual(next.chat.map(m => [m.seq, m.side]), [[1, "jp"], [2, "us"], [3, "jp"]]);
    assert.doesNotMatch(JSON.stringify(next.game), /randomState|confusionAt|idConfusionUsed|navalReadyAt|enterprise-sbd/i);
    assert.equal(await home.locator("#chat-messages li").count(), 3);
    await guest.reload();
    await away.locator("#start").waitFor();
    assert.equal(await away.locator("#chat-messages li").count(), 3);
    assert.equal(await away.locator("#chat-toggle").textContent(), "Chat");
  }));
