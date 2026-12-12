"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { test } = require("node:test");
const { chromium, devices } = require("playwright");
const axe = require("axe-core");
const { outsideCheckout } = require("./fixtures/t06d/server.cjs");

const output = process.env.T06D_OUTPUT;
const button = (page, name) => page.getByRole("button", { name, exact: true });
const check = (page, name) => page.getByRole("checkbox", { name, exact: true });
const notice = (page, state) => page.locator('#notice[data-status="' + state + '"]').waitFor();
const active = page => page.evaluate(() => document.activeElement.id);
const selected = page => page.locator('.counter[aria-pressed="true"]').getAttribute("data-id");

async function exercise(t, initialDelay = 700) {
  outsideCheckout(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "t06d-browser-"));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  let server, closed, links;
  async function stop() {
    if (!server) return;
    server.kill();
    await closed;
    server = null;
  }
  t.after(async () => {
    await browser.close();
    await stop();
    fs.rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
    assert.deepEqual(errors, []);
  });
  async function start(delay) {
    const port = links ? new URL(links.Ada).port : 0;
    server = spawn(process.execPath, [path.join(__dirname, "t06d-run.cjs"), port, directory], {
      env: { ...process.env, T06D_DELAY_MS: String(delay) }
    });
    closed = once(server, "exit");
    const lines = createInterface({ input: server.stdout });
    let log = "";
    server.stderr.on("data", chunk => { log += chunk; });
    const urls = {};
    for await (const line of lines) {
      const [name, url] = line.split(" ");
      if (!["Ada", "Bea"].includes(name)) break;
      assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9-]+$/);
      urls[name] = url;
    }
    assert.ok(urls.Ada && urls.Bea && urls.Ada !== urls.Bea, log);
    if (links) assert.deepEqual(urls, links);
    links = urls;
  }
  await start(initialDelay);
  return {
    async restart(delay = 700) {
      await stop();
      await start(delay);
    },
    async open(name, options = {}) {
      const page = await browser.newPage({ viewport: { width: 1360, height: 840 }, locale: "en", ...options });
      page.setDefaultTimeout(10000);
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(links[name]);
      await page.locator("#workspace").waitFor();
      assert.equal(new URL(page.url()).hash, "");
      return page;
    }
  };
}

async function capture(page, name) {
  if (!output) return;
  outsideCheckout(output);
  fs.mkdirSync(output, { recursive: true });
  await page.screenshot({ path: path.join(output, name + ".png"), fullPage: true, scale: "css" });
}

async function audit(page) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }
    });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(n => n.target) }));
  });
  assert.deepEqual(violations, []);
}

async function layout(page, fractions) {
  const { labels, failures } = await page.evaluate(() => {
    const failures = [];
    const labels = [];
    if (document.documentElement.scrollWidth > innerWidth) failures.push("page overflow");
    for (const tile of document.querySelectorAll(".face")) {
      const line = tile.querySelector(".line");
      const name = line.firstElementChild.getBoundingClientRect();
      const part = line.lastElementChild.getBoundingClientRect();
      const box = tile.getBoundingClientRect();
      const base = tile.querySelector(".base").getBoundingClientRect();
      if (base.left < box.left || base.right > box.right || base.bottom > box.bottom ||
          line.scrollWidth > line.clientWidth || tile.scrollWidth > tile.clientWidth) failures.push("clipping");
      if (!line.lastElementChild.textContent) continue;
      labels.push(line.lastElementChild.textContent);
      if (Math.abs(part.y - name.y) > 1 || part.x < name.right || part.y > box.y + box.height * .2 ||
          Math.abs(part.right - line.getBoundingClientRect().right) > 1) failures.push("fraction");
    }
    return { labels, failures };
  });
  assert.deepEqual(failures, []);
  assert.deepEqual(labels, fractions);
}

async function read(page, route = "/view") {
  return page.evaluate(async route => {
    const response = await fetch(route, { headers: { authorization: "Bearer " + sessionStorage.t06dGrant } });
    return response.json();
  }, route);
}

async function order(page, action, elements = []) {
  await page.locator("#action").selectOption(action);
  for (const id of elements) await check(page, "Element " + id).check();
  await button(page, "Submit order").click();
  await notice(page, "pending");
}

test("T06D keyboard orders, adapter decisions, stable identity, full reunion and authorized replay", async t => {
  const app = await exercise(t, 1250);
  const page = await app.open("Ada");
  const bea = await app.open("Bea");
  const other = await read(bea);
  const otherFrames = await read(bea, "/replay");
  const requests = [];
  page.on("request", r => { if (r.method() === "POST") requests.push(r.postDataJSON()); });
  const key = value => page.keyboard.press(value);
  const tab = async id => {
    await key("Tab");
    assert.equal(await active(page), id);
  };

  await audit(page);
  await capture(page, "desktop-opening");
  await tab("language");
  await tab("smaller");
  await key("Enter");
  await tab("larger");
  await key("Space");
  await key("Tab");
  assert.ok(await button(page, "Iris · Orchard · iris").evaluate(b => b.matches(":focus-visible")));
  await key("Tab");
  await key("Enter");
  assert.equal(await selected(page), "irisd1");
  await key("Shift+Tab");
  await key("Space");
  assert.equal(await selected(page), "iris");
  await layout(page, []);
  assert.equal(requests.length, 0);
  for (let i = 0; i < 3; i++) await key("Tab");
  await tab("action");
  for (const letter of "ABCDEF") {
    await key("Tab");
    const input = check(page, "Element " + letter);
    assert.ok(await input.evaluate(node => node.matches(":focus-visible")));
    if ("DEF".includes(letter)) await key("Space");
  }
  await tab("send");
  await key("Enter");
  await notice(page, "pending");
  assert.equal(await active(page), "notice");
  await layout(page, []);
  await notice(page, "confirmed");
  assert.equal(await active(page), "notice");
  const child = await selected(page);
  assert.notEqual(child, "iris");
  await layout(page, ["1/2", "2/2"]);
  await capture(page, "desktop-split");
  const before = await read(page);
  for (const size of [120, 140, 120, 100, 80, 100]) {
    const current = parseInt(await page.locator("#scale").textContent());
    await button(page, size > current ? "Zoom in" : "Zoom out").click();
    assert.equal(await page.locator("#scale").textContent(), size + "%");
    await layout(page, ["1/2", "2/2"]);
  }
  assert.deepEqual(await read(page), before);
  assert.equal(requests.length, 2, "one admission and one terminal receipt");
  assert.deepEqual(requests[0], requests[1]);
  await order(page, "reassign");
  assert.equal(await page.locator("#assigned").textContent(), "Orchard");
  await capture(page, "desktop-pending");
  await notice(page, "rejected");
  assert.equal(await page.locator("#assigned").textContent(), "Orchard");
  assert.deepEqual((await read(page)).view.counters, before.view.counters);
  await audit(page);
  await capture(page, "desktop-rejected");

  await order(page, "reassign");
  await notice(page, "confirmed");
  assert.equal(await selected(page), child);
  assert.equal(await page.locator("#origin").textContent(), "Orchard");
  assert.equal(await page.locator("#assigned").textContent(), "Harbour");
  await button(page, "Iris 2/2 · Harbour · iris").waitFor();
  assert.equal(await page.locator("#action option[value=merge]").count(), 0);
  await capture(page, "desktop-assigned");
  await button(page, "Iris 1/2 · Orchard · iris").click();
  await order(page, "reassign");
  await notice(page, "confirmed");
  await order(page, "reorganize", ["C"]);
  await notice(page, "confirmed");
  assert.equal(await selected(page), child);
  assert.deepEqual((await read(page)).view.counters.find(c => c.ref.instanceId === child).elements, ["d", "e", "f", "c"]);
  await button(page, "Iris 1/2 · Harbour · iris").click();
  await order(page, "merge");
  await notice(page, "confirmed");
  await layout(page, []);
  assert.equal(await selected(page), child);
  const merged = (await read(page)).view.counters.find(c => c.entryId === "iris");
  assert.equal(merged.parentId, "iris");
  assert.equal(merged.originId, "orchard");
  assert.equal(merged.assignmentId, "harbour");
  assert.deepEqual(merged.elements.toSorted(), [..."abcdef"]);
  await page.locator("#identity summary").click();
  assert.match(await page.locator("#references").textContent(), new RegExp(child));
  await capture(page, "desktop-reunion");
  assert.deepEqual(await read(bea), other);
  assert.deepEqual(await read(bea, "/replay"), otherFrames);
  assert.doesNotMatch(await bea.locator("body").innerText(), /Iris|Orchard|Harbour|Elm/);

  await button(page, "Replay").click();
  await notice(page, "viewing");
  assert.ok(await page.locator("#orders").isHidden());
  assert.equal(await page.locator("#frame").textContent(), "Frame 6 / 6");
  for (let i = 0; i < 3; i++) await button(page, "Previous frame").click();
  assert.equal(await active(page), "back");
  await layout(page, ["1/2", "2/2"]);
  await button(page, "Iris 2/2 · Harbour · iris").waitFor();
  await capture(page, "desktop-replay");
  await audit(page);
  await key("Enter");
  assert.equal(await selected(page), child);
  assert.equal(await page.locator("#assigned").textContent(), "Orchard");
  await key("Enter");
  await layout(page, []);
  await button(page, "Next frame").click();
  await layout(page, ["1/2", "2/2"]);
  await button(page, "Go live").click();
  await button(page, "Submit order").waitFor();
  await layout(page, []);
  assert.equal((await read(page)).view.revision, 6);
});

test("T06D mobile touch, narrow layout, independent red orders and replay", async t => {
  const app = await exercise(t);
  const page = await app.open("Bea", { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, locale: "es" });
  const blue = await app.open("Ada");
  const blueOpening = await read(blue);
  await button(page, "Fern · Grove · fern").tap();
  await check(page, "Elemento Y").tap();
  await button(page, "Enviar orden").tap();
  await notice(page, "confirmed");
  await layout(page, ["1/2", "2/2"]);
  const child = await selected(page);
  await button(page, "Acercar").tap();
  await button(page, "Acercar").tap();
  await layout(page, ["1/2", "2/2"]);
  await capture(page, "mobile-zoom");
  await button(page, "Alejar").tap();
  await button(page, "Alejar").tap();
  await audit(page);
  await capture(page, "mobile-split");
  for (const result of ["rejected", "confirmed"]) {
    await page.getByRole("combobox", { name: "Orden" }).selectOption("reassign");
    await button(page, "Enviar orden").tap();
    await notice(page, "pending");
    assert.equal(await page.locator("#assigned").textContent(), "Grove");
    await notice(page, result);
  }
  assert.equal(await selected(page), child);
  await button(page, "Fern 2/2 · Spring · fern").waitFor();
  assert.equal(await page.locator("#origin").textContent(), "Grove");
  await capture(page, "mobile-assigned");
  assert.deepEqual(await read(blue), blueOpening);
  assert.doesNotMatch(await page.locator("body").innerText(), /Iris|Orchard|Harbour|Elm/);
  await button(page, "Repetición").tap();
  await notice(page, "viewing");
  await button(page, "Fotograma anterior").tap();
  assert.equal(await page.locator("#frame").textContent(), "Fotograma 2 / 3");
  await button(page, "Fern 2/2 · Grove · fern").waitFor();
  await capture(page, "mobile-replay");
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator("#identity summary").tap();
  await layout(page, ["1/2", "2/2"]);
  await audit(page);
  await button(page, "Volver").tap();
  await button(page, "Enviar orden").waitFor();
  await layout(page, ["1/2", "2/2"]);
  await page.locator("#language").selectOption("en");
  await button(page, "Fern 2/2 · Spring · fern").waitFor();
  assert.equal(await selected(page), child);
  await layout(page, ["1/2", "2/2"]);
  await capture(page, "mobile-narrow");
});

test("T06D lost response, exact retry, restart with a pending split and stale tab", async t => {
  const app = await exercise(t, 60000);
  const page = await app.open("Ada");
  const stale = await app.open("Ada");
  const bea = await app.open("Bea");
  const original = await read(bea);
  const submissions = [];
  page.on("request", r => { if (r.method() === "POST") submissions.push(r.postDataJSON()); });
  await page.route("**/orders", async route => {
    const response = await route.fetch();
    assert.equal((await response.json()).receipt.status, "pending");
    await route.abort();
  }, { times: 1 });
  await check(page, "Element A").check();
  await button(page, "Submit order").click();
  await notice(page, "lost");
  await button(page, "Retry same request").click();
  await notice(page, "pending");
  await layout(page, []);
  await audit(page);
  const pending = await read(page);
  assert.equal(pending.view.pending, submissions[0].requestId);
  await app.restart(60000);
  await page.reload();
  await notice(page, "pending");
  assert.deepEqual(await read(page), pending);
  await button(page, "Retry same request").click();
  await page.waitForFunction(() => document.activeElement.id === "notice");
  assert.equal((await read(page, "/replay")).length, 1);
  await app.restart();
  await page.reload();
  await notice(page, "confirmed");
  await layout(page, ["1/2", "2/2"]);
  assert.ok(submissions.length >= 5);
  for (const request of submissions) assert.deepEqual(request, submissions[0]);
  const view = await read(page);
  const history = await read(page, "/replay");
  assert.equal(view.view.revision, 1);
  assert.equal(view.view.pending, null);
  assert.equal(history.length, 2);
  assert.deepEqual(history[1].counters, view.view.counters);
  const child = await selected(page);
  assert.equal(view.view.counters.find(c => c.parentId === "iris").ref.instanceId, child);
  await check(stale, "Element B").check();
  await button(stale, "Submit order").click();
  await notice(stale, "conflict");
  await layout(stale, ["1/2", "2/2"]);
  assert.deepEqual(await read(stale), view);
  await app.restart();
  await page.reload();
  await button(page, "Iris 2/2 · Orchard · iris").waitFor();
  assert.deepEqual(await read(page), view);
  assert.deepEqual(await read(page, "/replay"), history);
  assert.deepEqual(await read(bea), original);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.locator("#language").selectOption("es");
  for (const zoom of ["Alejar", "Acercar", "Acercar", "Acercar"]) {
    await button(page, zoom).click();
    await layout(page, ["1/2", "2/2"]);
  }
});

test("T06D invalid selection reserves nothing and a surviving third part becomes second", async t => {
  const app = await exercise(t);
  const page = await app.open("Ada", { ...devices["Pixel 7"], viewport: { width: 390, height: 844 } });
  const initial = await read(page);
  await button(page, "Submit order").tap();
  await notice(page, "invalid");
  assert.deepEqual(await read(page), initial);
  await order(page, "split", ["D", "E", "F"]);
  await notice(page, "confirmed");
  await capture(page, "mobile-iris");
  const second = await selected(page);
  for (const result of ["rejected", "confirmed"]) {
    await order(page, "split", ["F"]);
    await notice(page, result);
  }
  const third = await selected(page);
  await layout(page, ["1/3", "2/3", "3/3"]);
  await button(page, "Iris 2/3 · Orchard · iris").tap();
  assert.equal(await selected(page), second);
  await page.locator("#action").selectOption("merge");
  await page.locator("#target").selectOption({ label: "Iris 3/3 · Orchard · iris" });
  await button(page, "Submit order").tap();
  await notice(page, "pending");
  await notice(page, "confirmed");
  await layout(page, ["1/2", "2/2"]);
  assert.equal(await selected(page), third);
  await button(page, "Replay").tap();
  await notice(page, "viewing");
  await button(page, "Previous frame").tap();
  await layout(page, ["1/3", "2/3", "3/3"]);
  assert.equal(await selected(page), third);
  await capture(page, "mobile-thirds");
  await button(page, "Next frame").tap();
  assert.equal(await selected(page), third);
  assert.equal(await page.locator("#unit").innerText(), "Iris 2/2");
});
