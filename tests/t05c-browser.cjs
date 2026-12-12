"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { mkdtemp, mkdir, rm } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createInterface } = require("node:readline");
const { test } = require("node:test");
const { chromium, devices } = require("playwright");
const axe = require("axe-core");

const screenshots = process.env.T05C_OUTPUT;

async function exercise(t) {
  const saves = await mkdtemp(path.join(os.tmpdir(), "t05c-browser-"));
  let child;
  let exit;
  let origin;
  const errors = [];
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });

  async function stop() {
    if (!child) return;
    child.kill();
    await exit;
    child = null;
  }

  t.after(async () => {
    await browser.close();
    await stop();
    await rm(saves, { recursive: true, force: true });
    assert.deepEqual(errors, [], "Uncaught browser errors");
  });

  async function start() {
    const port = origin ? new URL(origin).port : 0;
    child = spawn(process.execPath, [path.join(__dirname, "t05c-run.cjs"), port, saves]);
    exit = once(child, "exit");
    const lines = createInterface({ input: child.stdout });
    let stderr = "";
    child.stderr.on("data", chunk => { stderr += chunk; });
    try {
      const [address] = await Promise.race([
        once(lines, "line"),
        exit.then(() => { throw new Error("Circuit server exited: " + stderr); })
      ]);
      assert.match(address, /^http:\/\/127\.0\.0\.1:\d+$/);
      origin = address;
    } finally {
      lines.close();
    }
  }

  await start();
  return {
    get origin() { return origin; },
    async restart() {
      await stop();
      await start();
    },
    async page(options) {
      const context = await browser.newContext({ locale: "en", ...options });
      const page = await context.newPage();
      page.on("pageerror", error => errors.push(error.message));
      return page;
    }
  };
}

async function open(page, origin, turn = "Luna’s turn") {
  await page.goto(origin);
  await page.getByRole("heading", { name: turn, exact: true }).waitFor();
}

async function active(page) {
  return page.evaluate(() => document.activeElement.id);
}

async function scores(page, luna, sol) {
  for (const [pilot, score] of Object.entries({ luna, sol })) {
    assert.equal(await page.locator('#scoreboard [data-pilot="' + pilot + '"] dd').textContent(), String(score));
  }
}

async function noOverflow(page) {
  const layout = await page.evaluate(() => {
    const width = window.innerWidth;
    return {
      locale: document.documentElement.lang, width, documentWidth: document.documentElement.scrollWidth,
      overflow: [...document.querySelectorAll("body *")].filter(node =>
        node.getBoundingClientRect().right > width).map(node => node.id || node.className).slice(0, 10)
    };
  });
  assert.ok(layout.documentWidth <= layout.width, JSON.stringify(layout));
}

async function audit(page) {
  await page.evaluate(axe.source);
  const violations = await page.evaluate(async () => {
    const result = await window.axe.run({
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"] }
    });
    return result.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }));
  });
  assert.deepEqual(violations, []);
}

async function capture(page, name) {
  if (!screenshots) return;
  await mkdir(screenshots, { recursive: true });
  await page.screenshot({ path: path.join(screenshots, name + ".png"), fullPage: true });
}

async function act(page, order, nextHeading) {
  await page.getByRole("button", { name: order, exact: true }).click();
  await page.getByRole("heading", { name: nextHeading, exact: true }).waitFor();
}

test("Desktop keyboard play reaches victory and restores focus after every change", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const page = await fixture.page({ viewport: { width: 1440, height: 900 } });
  await open(page, fixture.origin);
  await scores(page, 0, 0);
  const map = page.getByRole("region", { name: "Beacon route" });
  assert.deepEqual(await map.locator(".station-name").allTextContents(), ["Start", "Cloud", "Arch"]);
  const luna = map.getByRole("button", { name: "Luna at Start" });
  const sol = map.getByRole("button", { name: "Sol at Start" });
  assert.ok((await luna.boundingBox()).y + (await luna.boundingBox()).height < (await sol.boundingBox()).y);
  assert.equal(await luna.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#turn").getAttribute("aria-live"), "polite");
  await audit(page);
  await capture(page, "01-desktop-opening");

  await page.keyboard.press("Tab");
  assert.equal(await active(page), "language");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  assert.equal(await map.getByRole("button", { name: "Enlarge map" }).getAttribute("aria-pressed"), "true");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.classList.contains("viewport")), true);
  await page.keyboard.press("Tab");
  assert.equal(await luna.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  assert.equal(await sol.evaluate(node => document.activeElement === node), true);
  assert.equal(await sol.evaluate(node => getComputedStyle(node).outlineStyle), "solid");
  assert.equal(await sol.getAttribute("aria-pressed"), "true");
  assert.equal(await page.locator("#selection strong").textContent(), "Sol");
  assert.equal(await page.locator("#orders button").count(), 0);
  assert.match(await page.locator("#orders").textContent(), /Only the active glider/);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  assert.equal(await luna.evaluate(node => document.activeElement === node), true);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "Advance to Cloud");
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Sol’s turn" }).waitFor();
  assert.equal(await active(page), "turn");
  for (const [order, heading, focus] of [
    ["Fly a circle", "Luna’s turn", "turn"],
    ["Advance to Arch", "Sol’s turn", "turn"],
    ["Advance to Cloud", "Luna wins", "result-heading"]
  ]) {
    await page.getByRole("button", { name: order, exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
    assert.equal(await active(page), focus);
  }
  assert.equal(await page.locator("#orders").count(), 0);
  await scores(page, 2, 1);
  assert.deepEqual(await page.locator("#history li").allTextContents(), [
    "Luna reached Cloud.", "Sol flew a circle.", "Luna reached Arch.", "Sol reached Cloud."
  ]);
  assert.equal(await page.locator("#result p").textContent(), "Luna visited more beacons.");
  await audit(page);
  await capture(page, "02-desktop-victory");
});

test("Mobile touch, map zoom and a Spanish draw retain a usable layout", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const page = await fixture.page({ ...devices["iPhone 13"], locale: "es-ES" });
  await open(page, fixture.origin, "Turno de Luna");
  await noOverflow(page);
  await audit(page);
  await capture(page, "03-mobile-opening");
  const zoom = page.getByRole("button", { name: "Ampliar mapa" });
  const viewport = page.locator(".viewport");
  const viewportAttributes = () => viewport.evaluate(node =>
    Object.fromEntries(Array.from(node.attributes, ({ name, value }) => [name, value])));
  const normalAttributes = await viewportAttributes();
  assert.deepEqual(normalAttributes, { class: "viewport" });
  await zoom.tap();
  assert.equal(await zoom.getAttribute("aria-pressed"), "true");
  assert.equal(await page.getByRole("region", { name: "Ampliar mapa", exact: true }).count(), 1);
  assert.equal(await viewport.evaluate(node => node.scrollWidth > node.clientWidth), true);
  await noOverflow(page);
  await page.getByRole("button", { name: "Sol en Salida" }).tap();
  assert.equal(await page.getByRole("button", { name: "Sol en Salida" }).getAttribute("aria-pressed"), "true");
  await page.getByRole("button", { name: "Luna en Salida" }).tap();
  await zoom.tap();
  assert.equal(await zoom.getAttribute("aria-pressed"), "false");
  assert.deepEqual(await viewportAttributes(), normalAttributes);
  for (const box of await page.getByRole("button").evaluateAll(nodes =>
    nodes.map(node => ({ width: node.offsetWidth, height: node.offsetHeight })))) {
    assert.ok(box.width >= 44 && box.height >= 44, JSON.stringify(box));
  }
  const circle = page.getByRole("button", { name: "Hacer un círculo" });
  for (const heading of ["Turno de Sol", "Turno de Luna", "Turno de Sol", "Empate"]) {
    await circle.tap();
    await page.getByRole("heading", { name: heading, exact: true }).waitFor();
  }
  assert.equal(await page.locator("#result p").textContent(), "Los dos planeadores visitaron el mismo número de balizas.");
  await scores(page, 0, 0);
  assert.equal(await page.locator("#history li").count(), 4);
  await noOverflow(page);
  await audit(page);
  await capture(page, "04-mobile-draw");
});

test("Two contexts stay independent through reload, process restart and a confirmed reset", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const a = await fixture.page();
  const b = await fixture.page();
  await Promise.all([open(a, fixture.origin), open(b, fixture.origin)]);
  await Promise.all([act(a, "Advance to Cloud", "Sol’s turn"), act(b, "Fly a circle", "Sol’s turn")]);
  await act(a, "Fly a circle", "Luna’s turn");
  await a.reload();
  await a.getByText("Round 2 of 2").waitFor();
  await scores(a, 1, 0);
  await scores(b, 0, 0);
  await fixture.restart();
  await Promise.all([open(a, fixture.origin), open(b, fixture.origin, "Sol’s turn")]);
  await scores(a, 1, 0);
  assert.deepEqual(await a.locator("#history li").allTextContents(), ["Luna reached Cloud.", "Sol flew a circle."]);
  assert.deepEqual(await b.locator("#history li").allTextContents(), ["Luna flew a circle."]);
  await capture(a, "05-resumed-round-two");
  await act(a, "Advance to Arch", "Sol’s turn");
  await act(a, "Fly a circle", "Luna wins");
  await act(b, "Advance to Cloud", "Luna’s turn");
  const reset = a.getByRole("button", { name: "Restart circuit" });
  await reset.focus();
  await a.keyboard.press("Enter");
  const dialog = a.getByRole("dialog", { name: "Restart circuit" });
  await dialog.waitFor();
  assert.equal(await active(a), "cancel");
  await audit(a);
  await a.keyboard.press("Escape");
  assert.equal(await active(a), "reset");
  await scores(a, 2, 0);
  await a.keyboard.press("Enter");
  await a.keyboard.press("Tab");
  assert.equal(await active(a), "confirm");
  await a.keyboard.press("Enter");
  await a.getByRole("heading", { name: "Luna’s turn" }).waitFor();
  assert.equal(await active(a), "turn");
  await scores(a, 0, 0);
  await scores(b, 0, 1);
  assert.equal(await a.locator("#history li").count(), 0);
  assert.equal(await b.locator("#history li").count(), 2);
});

test("Stale tabs and rejected commands cannot change the projected flight log", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const first = await fixture.page();
  await open(first, fixture.origin);
  const second = await first.context().newPage();
  await open(second, fixture.origin);
  const rejection = await first.evaluate(async () => {
    const { revision } = await fetch("/api/circuit").then(response => response.json());
    const response = await fetch("/api/order", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, order: { action: "advance", target: "arco" } })
    });
    return { status: response.status, body: await response.json() };
  });
  assert.deepEqual(rejection, { status: 422, body: { error: "actionRejected" } });
  await act(first, "Advance to Cloud", "Sol’s turn");
  await second.getByRole("button", { name: "Fly a circle" }).click();
  await second.getByText("This session changed in another tab. The circuit has been refreshed.").waitFor();
  await second.getByRole("heading", { name: "Sol’s turn" }).waitFor();
  assert.deepEqual(await second.locator("#history li").allTextContents(), ["Luna reached Cloud."]);
  await scores(second, 1, 0);
});

test("All five locales translate controls, accessible markers, history, results and reset", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const page = await fixture.page({ viewport: { width: 320, height: 760 } });
  await open(page, fixture.origin);
  for (const [locale, order] of [
    ["es", "Avanzar a Nube"], ["de", "Weiter zu Wolke"], ["zh", "飞往云"], ["pt", "Avançar até Nuvem"], ["en", "Advance to Cloud"]
  ]) {
    await page.locator("#language").selectOption(locale);
    await page.getByRole("button", { name: order, exact: true }).waitFor();
    await noOverflow(page);
  }
  await act(page, "Advance to Cloud", "Sol’s turn");
  await act(page, "Fly a circle", "Luna’s turn");
  await act(page, "Advance to Arch", "Sol’s turn");
  await act(page, "Fly a circle", "Luna wins");
  for (const [locale, title, marker, entry, result, reset, cancel] of [
    ["en", "Glider Circuit", "Luna at Arch", "Luna reached Cloud.", "Luna wins", "Restart circuit", "Cancel"],
    ["es", "Circuito de planeadores", "Luna en Arco", "Luna llegó a Nube.", "Gana Luna", "Reiniciar circuito", "Cancelar"],
    ["de", "Segelflugparcours", "Luna bei Bogen", "Luna erreichte Wolke.", "Luna gewinnt", "Parcours neu starten", "Abbrechen"],
    ["zh", "滑翔机航线", "Luna 位于拱门", "Luna 到达了云。", "Luna 获胜", "重新开始", "取消"],
    ["pt", "Circuito de planadores", "Luna em Arco", "Luna chegou a Nuvem.", "Luna vence", "Reiniciar circuito", "Cancelar"]
  ]) {
    await page.locator("#language").selectOption(locale);
    assert.equal(await page.locator("html").getAttribute("lang"), locale);
    assert.equal(await page.title(), title);
    await page.getByRole("button", { name: marker }).waitFor();
    assert.equal(await page.locator("#history li").first().textContent(), entry);
    await page.getByRole("heading", { name: result }).waitFor();
    await noOverflow(page);
    await page.getByRole("button", { name: reset }).click();
    await page.getByRole("dialog").getByRole("button", { name: cancel }).click();
    assert.equal(await active(page), "reset");
  }
  await page.reload();
  await page.getByRole("heading", { name: "Luna vence" }).waitFor();
  assert.equal(await page.locator("#language").inputValue(), "pt");
});

test("A capability probe reclaims the sidebar and omits unavailable controls", { timeout: 30000 }, async t => {
  const fixture = await exercise(t);
  const page = await fixture.page({ viewport: { width: 1440, height: 900 } });
  await open(page, fixture.origin);
  const map = page.locator("#map");
  const full = await page.locator("#workspace").boundingBox();
  const normal = await map.boundingBox();
  assert.ok(normal.width > full.width * 0.65 && normal.width < full.width * 0.8);
  const modules = await page.locator("#workspace section").evaluateAll(nodes => nodes.map(node => node.id));
  assert.deepEqual(modules, ["map", "selection", "orders", "history"]);
  assert.deepEqual(await page.getByRole("button").allTextContents(), [
    "Enlarge map", "Luna", "Sol", "Advance to Cloud", "Fly a circle", "Restart circuit"
  ]);

  await page.route("**/api/circuit", async route => {
    const response = await route.fetch();
    const data = await response.json();
    data.view.capabilities.modules = ["map"];
    await route.fulfill({ response, json: data });
  });
  await page.reload();
  await map.waitFor();
  assert.deepEqual(await page.locator("#workspace section").evaluateAll(nodes => nodes.map(node => node.id)), ["map"]);
  assert.equal(await page.locator(".side, #scoreboard, #result").count(), 0);
  assert.deepEqual(await map.getByRole("button").allTextContents(), ["Enlarge map"]);
  assert.equal(Math.round((await map.boundingBox()).width), Math.round(full.width));
  await audit(page);
  await capture(page, "06-map-only-capability-probe");
});
