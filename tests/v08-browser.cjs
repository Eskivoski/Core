"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { chromium } = require("playwright");
const { midway } = require("./scenario-fixture.cjs");
const { start, air } = require("./v08-pilot.cjs");

async function setup(t) {
  assert.ok(process.env.CHROME_BIN, "Set CHROME_BIN");
  const p = await start(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  const errors = [];
  t.after(async () => {
    await browser.close();
    assert.deepEqual(errors, [], "Uncaught browser errors");
  });
  t.diagnostic("Chrome " + browser.version() + ", CDP accessibility tree, disposable H06 pilot at " + p.basePath);
  async function login(player) {
    const { cookie } = await p.request(p.basePath + "/api/access/email/verify", null,
      { email: player + "@example.test", token: "123456" });
    const [session, ...attributes] = cookie.split(/;\s*/);
    assert.deepEqual(attributes.filter(field => field.startsWith("Path=")), ["Path=" + p.basePath]);
    assert.ok(attributes.includes("HttpOnly") && attributes.includes("SameSite=Lax"));
    return session;
  }

  async function visit(cookie, path, touch = false) {
    assert.ok(path.startsWith(p.basePath + "/"), "Game must use the configured pilot route");
    const context = await browser.newContext({ locale: "en", serviceWorkers: "block",
      hasTouch: touch, isMobile: touch, viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
    context.setDefaultTimeout(10000);
    context.on("weberror", event => errors.push(event.error().message));
    await context.route("**/*", route => new URL(route.request().url()).origin === p.origin
      ? route.continue() : route.abort());
    const [name, value] = cookie.split("=");
    await context.addCookies([{ name, value, domain: new URL(p.origin).hostname, path: p.basePath,
      httpOnly: true, sameSite: "Lax" }]);
    assert.equal((await context.cookies(p.origin + "/")).length, 0, "Session must stay under the pilot path");
    const historical = path.startsWith(p.basePath + "/britain/");
    const scenario = historical ? air : midway;
    const access = p.origin + p.basePath + (historical ? "/britain" : "") + "/api/access?scenarioId=" + scenario;
    const page = await context.newPage();
    const [response] = await Promise.all([page.waitForResponse(access), page.goto(p.origin + path)]);
    assert.equal(response.status(), 200);
    const data = await response.json();
    assert.equal(data.scenarioId, scenario);
    assert.equal(data.signedIn, true);
    assert.equal(data.accountSession, true);
    return page;
  }
  return { p, visit, host: await login("host"), guest: await login("one") };
}

async function tab(page, selector, reverse = false) {
  await page.locator(selector).waitFor();
  for (let i = 0; i < 90; i++) {
    if (await page.evaluate(s => document.activeElement.matches(s), selector)) return;
    await page.keyboard.press(reverse ? "Shift+Tab" : "Tab");
  }
  assert.fail("Unreachable by Tab: " + selector);
}

async function enter(page, selector, reverse) {
  await tab(page, selector, reverse);
  await page.keyboard.press("Enter");
}

async function focus(page, selector) {
  assert.equal(await page.evaluate(s => document.activeElement.matches(s), selector), true, "Focus on " + selector);
}

// Inspect the browser's own tree. Never dump a full page, URL or input value.
async function axNodes(page) {
  const session = await page.context().newCDPSession(page);
  try {
    const { nodes } = await session.send("Accessibility.getFullAXTree");
    return nodes;
  } finally {
    await session.detach();
  }
}

async function tree(page) {
  return (await axNodes(page)).filter(n => !n.ignored).map(n => ({
    role: n.role.value, name: n.name?.value, description: n.description?.value,
    ...Object.fromEntries(n.properties.filter(p => ["pressed", "disabled", "live"].includes(p.name))
      .map(p => [p.name, p.value.value]))
  }));
}

function button(nodes, name) {
  const matches = nodes.filter(n => n.role === "button" && n.name === name);
  assert.equal(matches.length, 1, "Unique button: " + name);
  return matches[0];
}

// Count mutations even when an identical string replaces itself. This is
// evidence of live region updates only, not a record of spoken output.
async function watch(page) {
  await page.evaluate(() => {
    if (window.changes) { window.changes.length = 0; return; }
    window.changes = [];
    new MutationObserver(records => {
      for (const record of records) {
        const node = record.target.closest('[role="status"],[aria-live="polite"]');
        if (node?.textContent) window.changes.push([node.id || node.className, node.textContent]);
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}
const changes = page => page.evaluate(() => window.changes.splice(0));

async function quiet(page, endpoint = "/estado?") {
  for (let i = 0; i < 2; i++) {
    const response = await page.waitForResponse(r => r.url().includes(endpoint));
    assert.equal(response.status(), 200);
    await response.finished();
  }
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.deepEqual(await changes(page), [], "No repeated live messages across two polls");
}

const first = '#fleet [data-key="yorktown-wildcat-1"]';
const organize = '[data-key="organization"]';
const submit = "#organization-submit";

async function reviewStrength(page, title, parts) {
  await focus(page, "#organization-review");
  const nodes = await axNodes(page);
  const byId = new Map(nodes.map(node => [node.nodeId, node]));
  // Follow AX child order through row groups and ignored layout wrappers.
  function descendants(parent, role) {
    return parent.childIds.flatMap(id => {
      const child = byId.get(id);
      return !child.ignored && child.role.value === role ? [child] : descendants(child, role);
    });
  }
  const regions = nodes.filter(n => !n.ignored && n.role.value === "region" &&
    n.properties.some(p => p.name === "focused" && p.value.value));
  assert.deepEqual(regions.map(n => n.name.value), [title]);
  assert.deepEqual(descendants(regions[0], "heading").map(n => n.name.value), [title]);
  const tables = descendants(regions[0], "table");
  assert.deepEqual(tables.map(n => n.name.value), ["Aircraft strength"]);
  const rows = descendants(tables[0], "row").map(row => row.childIds.map(id => byId.get(id)));
  const expected = [["Current counter", "Before", "After"], ...parts, ["Unit total", "13", "13"]];
  assert.equal(rows.length, expected.length);
  for (const [index, cells] of rows.entries()) {
    assert.deepEqual(cells.map(n => n.role.value), index === 0
      ? ["columnheader", "columnheader", "columnheader"] : ["rowheader", "cell", "cell"]);
    assert.deepEqual(cells.map(n => n.name.value), expected[index], title + " row " + (index + 1));
  }
}

test("Midway keyboard split, reunion, concurrent focus and opposing seat", { timeout: 60000 }, async t => {
  const { p, visit, host, guest } = await setup(t);
  const { data: { id } } = await p.request(p.basePath + "/api/partidas", host,
    { mode: "pvp", scenarioId: midway, side: "us", speed: 4 }, 201);
  const api = p.basePath + "/api/partida/" + id;
  const { data: { invite } } = await p.request(api + "/estado", host);
  await p.request(api + "/entrar", guest, { invite });
  const path = p.basePath + "/partida/" + id + "?scenarioId=" + midway;
  const us = await visit(host, path);
  const jp = await visit(guest, path);
  await jp.locator("#game-area").waitFor();
  await watch(jp);
  await enter(us, first);
  await focus(us, first + "[aria-pressed=true]");
  await enter(us, organize, true);
  await focus(us, "#organization-action");
  await us.keyboard.press("Escape");
  await focus(us, organize);
  await us.keyboard.press("Enter");
  await tab(us, "#organization-count");
  await us.keyboard.press("Control+a");
  await us.keyboard.press("6");
  await enter(us, submit);
  const split = [
    ["VF-3 · Assignment: Yorktown Source part Wildcat · Fighters 5", "13", "7"],
    ["New part", "—", "6"]
  ];
  await reviewStrength(us, "Split", split);
  await enter(us, "#organization-edit");
  await focus(us, "#organization-action");
  await enter(us, submit);
  await reviewStrength(us, "Split", split);

  async function confirm(action) {
    await focus(us, "#organization-review");
    await watch(us);
    const [response] = await Promise.all([
      us.waitForResponse(r => r.url().includes("/orden?")), enter(us, submit)
    ]);
    assert.equal(response.request().postDataJSON().cmd.action, action);
    assert.equal(response.status(), 200);
    await us.locator("#feedback").filter({ hasText: "Order accepted." }).waitFor();
    await focus(us, "#feedback");
    assert.deepEqual(await changes(us), [["feedback", "Awaiting confirmation…"], ["feedback", "Order accepted."]]);
    await quiet(us);
  }

  await confirm("split");
  const selected = "#fleet .flight-button[aria-pressed=true]";
  const child = await us.locator(selected).getAttribute("data-key");
  const row = '#fleet [data-key="' + child + '"]';
  for (const [language, part] of [["de", "Teil 2 von 2"], ["es", "Parte 2 de 2"],
    ["pt-BR", "Parte 2 de 2"], ["zh-CN", "第 2 部分，共 2 部分"], ["en", "Part 2 of 2"]]) {
    await us.selectOption("#language", language);
    const nodes = await tree(us);
    const selectedPart = nodes.filter(n => n.role === "button" && n.name.includes(part));
    assert.equal(selectedPart.length, 1, language);
    assert.equal(selectedPart[0].pressed, "true");
  }
  assert.doesNotMatch(JSON.stringify([await tree(jp), await changes(jp)]), /Yorktown|VF-3|Part 2 of 2|Order accepted/);
  const other = await visit(host, path);
  await enter(other, row);
  await focus(other, row);
  const editor = await visit(host, path);
  await enter(editor, row);
  await enter(editor, organize, true);
  await focus(editor, "#organization-action");
  await tab(jp, "#tab-units");
  await enter(us, organize);
  await us.keyboard.press("End");
  assert.equal(await us.inputValue("#organization-action"), "merge");
  assert.equal(await us.inputValue("#organization-target"), "yorktown-wildcat-1");
  await enter(us, submit);
  await reviewStrength(us, "Reunite parts", [
    ["VF-3 · Part 2 of 2 · Assignment: Yorktown Source part Wildcat · Fighters 8", "6", "0 Removed"],
    ["VF-3 · Part 1 of 2 · Assignment: Yorktown Surviving part Wildcat · Fighters 5", "7", "13"]
  ]);
  await confirm("merge");
  await focus(us, "#feedback");
  assert.equal(await us.getAttribute(first, "aria-pressed"), "true");
  assert.equal(await us.locator(row).count(), 0);
  assert.match(await us.innerText(first), /13\/13/);
  const reunited = await tree(us);
  assert.equal(button(reunited, "VF-3 · Assignment: Yorktown Wildcat · Fighters 5 13/13 · Ready").pressed, "true");
  assert.ok(!reunited.some(n => n.role === "button" && n.name.startsWith("VF-3 · Part ")));
  await other.locator(row).waitFor({ state: "detached" });
  await focus(other, "#tab-units");
  assert.match(await other.innerText("#feedback"), /game state changed/);
  await editor.locator("#organization").waitFor({ state: "hidden" });
  await focus(editor, "#feedback");
  assert.match(await editor.innerText("#feedback"), /game state changed/);
  await focus(jp, "#tab-units");
  assert.doesNotMatch(JSON.stringify([await tree(jp), await changes(jp)]), /Yorktown|VF-3|Part 2 of 2|Order accepted/);
  await enter(us, organize, true);
  await focus(us, "#organization-action");
  p.host.enabled = false;
  p.saveStore();
  await us.waitForURL(p.origin + p.basePath + "/?scenarioId=" + midway);
  await us.locator("#online-lobby").waitFor();
  assert.doesNotMatch(JSON.stringify(await tree(us)), /VF-3|Yorktown|Order accepted|Aircraft in unit/);
  t.diagnostic("Two real organization orders, five part labels, remote merge and host revocation");
});

const unit = "[data-unit-id]";
const sector = "[data-sector-id]";
const confirmOrder = "[data-historical-confirm]";

async function openAir(t) {
  const { p, visit, host, guest } = await setup(t);
  const lw = await visit(guest, p.basePath + "/britain/?scenarioId=" + air);
  await enter(lw, "[data-historical-create]");
  await lw.locator(unit).waitFor();
  const path = lw.url().slice(p.origin.length);
  return { p, lw, raf: () => visit(host, path), mobile: () => visit(guest, path, true) };
}

async function order(page) {
  await enter(page, unit);
  await enter(page, sector + ":first-child");
  await tab(page, confirmOrder);
}

test("Air keyboard and emulated touch distinguish map and list choices in five languages", { timeout: 45000 }, async t => {
  const { lw, mobile } = await openAir(t);
  const touch = await mobile();
  for (const [language, groups, sectors] of [["de", "Deine Gruppen", "Sektoren"], ["zh-CN", "己方机群", "区域"],
    ["es", "Tus grupos", "Sectores"], ["pt-BR", "Seus grupos", "Setores"], ["en", "Your groups", "Sectors"]]) {
    await lw.selectOption("#language", language);
    const nodes = await tree(lw);
    assert.equal(button(nodes, "KG 76 · Do 17 · Calais").pressed, "false");
    assert.equal(button(nodes, "KG 76 · Do 17 · Calais · " + groups).pressed, "false");
    assert.equal(button(nodes, "01 · London").disabled, true);
    assert.equal(button(nodes, "01 · London · " + sectors).disabled, true);
  }
  await order(lw);
  await touch.locator(".pin.group").tap();
  await touch.locator(".pin.sector").first().tap();
  for (const page of [lw, touch]) {
    const nodes = await tree(page);
    for (const name of ["KG 76 · Do 17 · Calais", "KG 76 · Do 17 · Calais · Your groups",
      "01 · London", "01 · London · Sectors"]) assert.equal(button(nodes, name).pressed, "true");
    assert.equal(button(nodes, "Confirm order").disabled, undefined);
    assert.equal(await page.innerText(".summary"), "KG 76 → London");
  }
  await focus(lw, confirmOrder);
  t.diagnostic("List via Tab/Enter at 1440px, map taps emulated at 390px. Both projections agree.");
});

test("Air zoom and selection status ignore unchanged values", { timeout: 30000 }, async t => {
  const { lw } = await openAir(t);
  await enter(lw, unit);
  await watch(lw);
  await lw.keyboard.press("Space");
  await enter(lw, "#contrast", true);
  await tab(lw, '[data-focus="in"]');
  assert.deepEqual(await changes(lw), [], "Reselecting a group and repainting contrast do not change zoom or instructions");
  await lw.keyboard.press("Enter");
  await lw.locator('[data-zoom="2"]').waitFor();
  assert.deepEqual(await changes(lw), [["", "2×"]]);
  await quiet(lw);
});

test("Air turns, private pending order, reopened log and revocation", { timeout: 60000 }, async t => {
  const { p, lw, raf: open } = await openAir(t);
  const raf = await open();
  await raf.locator(".viewport").waitFor();
  await tab(raf, "#contrast");
  await order(lw);
  await watch(raf);
  await watch(lw);
  await lw.keyboard.press("Enter");
  await lw.locator(confirmOrder).waitFor({ state: "detached" });
  await focus(lw, '[data-focus="turn"]');
  await raf.locator(unit).waitFor();
  await focus(raf, "#contrast");
  const pending = await changes(raf);
  const turn = "Round 1 of 4. Your turn. Luftwaffe 0. RAF 0";
  assert.deepEqual(pending.filter(([id]) => id === "announcement"), [["announcement", turn]]);
  assert.doesNotMatch(JSON.stringify(pending), /Kent|London|Calais|KG 76|Do 17|lw-kg76/);
  const sent = await changes(lw);
  assert.deepEqual(sent.filter(([id]) => id === "announcement"),
    [["announcement", "Round 1 of 4. RAF to play. Luftwaffe 0. RAF 0"]]);
  assert.doesNotMatch(JSON.stringify([await tree(lw), sent]), /Hendon|504 Sqn|Hurricane|raf-504/);
  await Promise.all([quiet(lw), quiet(raf)]);
  await raf.reload();
  await raf.locator(unit).waitFor();
  const nodes = await tree(raf);
  assert.doesNotMatch(JSON.stringify(nodes), /Calais|KG 76|Do 17|lw-kg76/);
  assert.ok(nodes.some(n => n.role === "status" && n.live === "polite"));
  assert.ok(nodes.some(n => n.role === "StaticText" && n.name === turn));
  assert.equal(nodes.filter(n => n.pressed === "true").length, 0);
  assert.equal(await raf.locator(".entry").count(), 0);
  await order(raf);
  await watch(raf);
  await raf.keyboard.press("Enter");
  await raf.locator(".entry").waitFor();
  await focus(raf, '[data-focus="turn"]');
  await lw.locator(".entry").waitFor();
  for (const page of [raf, lw]) {
    const label = "Round 2 of 4. " + (page === lw ? "Your turn" : "Luftwaffe to play") + ". Luftwaffe 0. RAF 1";
    assert.deepEqual((await changes(page)).filter(([id]) => id === "announcement"), [["announcement", label]]);
    await page.reload();
    await page.locator(".entry").waitFor();
    const log = await tree(page);
    assert.ok(log.some(n => n.role === "heading" && n.name === "Operations log"));
    for (const name of ["Round 1 of 4", "Luftwaffe · KG 76 → London", "RAF · 504 Sqn → London", "RAF wins"]) {
      assert.ok(log.some(n => n.role === "StaticText" && n.name === name), name);
    }
    assert.doesNotMatch(JSON.stringify(log), page === lw ? /Hendon|Hurricane|raf-504/ : /Calais|Do 17|lw-kg76/);
  }
  await tab(raf, '[data-focus="in"]');
  await watch(raf);
  delete p.host.subscriptions[air];
  p.saveStore();
  await raf.locator("#view:empty").waitFor({ state: "attached" });
  await focus(raf, "#status");
  assert.doesNotMatch(JSON.stringify(await tree(raf)), /KG 76|Calais|504 Sqn|Hendon|London|Kent|Round [12]/);
  assert.deepEqual(await changes(raf), [["status", "Your account cannot access this scenario."]]);
  await quiet(raf, "/api/access?");
  t.diagnostic("Both seat trees and live turn updates checked before and after resolution, then RAF access revoked");
});

// Delay the outgoing request only. Core still validates and answers the order.
async function submitWhile(page, during) {
  await order(page);
  const held = Promise.withResolvers();
  await page.route("**/orden?*", async route => {
    await held.promise;
    await route.continue();
  });
  const response = page.waitForResponse(r => r.url().includes("/orden?"));
  await page.keyboard.press("Enter");
  try {
    await page.locator("#view[inert]").waitFor({ state: "attached" });
    await focus(page, "#status");
    await during();
  } finally {
    held.resolve();
  }
  return (await response).status();
}

test("Revocation during a real air submission retains a focus destination", { timeout: 35000 }, async t => {
  const { p, lw } = await openAir(t);
  const status = await submitWhile(lw, () => {
    delete p.store.accounts["supabase:" + p.users["one@example.test"]].subscriptions[air];
    p.saveStore();
  });
  assert.equal(status, 403);
  await lw.locator("#view:empty").waitFor({ state: "attached" });
  await focus(lw, "#status");
  assert.doesNotMatch(JSON.stringify(await tree(lw)), /KG 76|Calais|London|Kent|Round 1/);
});

test("A completed order respects focus moved outside the sending view", { timeout: 35000 }, async t => {
  const { lw } = await openAir(t);
  assert.equal(await submitWhile(lw, () => tab(lw, "#contrast", true)), 200);
  await lw.locator(confirmOrder).waitFor({ state: "detached" });
  await focus(lw, "#contrast");
  assert.equal(await lw.innerText('[data-focus="turn"]'), "RAF to play");
});
