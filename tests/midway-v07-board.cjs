"use strict";

// Explicit local comparison. Run the protocol suite first with an empty
// M07_BOARD_FIXTURES directory. No room or game service runs in this test.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { assetDirectory, loadReferenceAssets, serveReferenceAsset } = require("../server/midway-v07-assets.cjs");

const fixtures = process.env.M07_BOARD_FIXTURES;
const output = process.env.M07_BOARD_OUTPUT;
const load = name => JSON.parse(fs.readFileSync(path.join(fixtures, name + ".json")));
const dir = path.join(__dirname, "../interface/web/v07");
const reference = execFileSync("git", ["cat-file", "blob", "5a5550ce98019eaea69ff3766c5f40f0a3d224cb"], {
  cwd: process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"), maxBuffer: 2_000_000
});
const sizes = [[1440,900], [1024,768], [390,844], [849,768], [850,768], [851,768],
  [1119,768], [1120,768], [1121,768], [1440,509], [1440,510], [1024,420], [320,568]];

async function localHost(t) {
  const assets = loadReferenceAssets(file => execFileSync("git", ["show", "HEAD:" + assetDirectory + file],
    { cwd: process.env.LIBRARY_DIR, windowsHide: true }));
  const files = { "index.html": "text/html", "board.js": "text/javascript", "labels.js": "text/javascript",
    "chart.js": "text/javascript", "board.css": "text/css" };
  const server = http.createServer((req, res) => {
    if (serveReferenceAsset(req, res, assets, req.url)) return;
    if (req.url === "/reference") return res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; media-src data:"
    }).end(reference);
    const file = req.url.slice(1);
    if (!Object.hasOwn(files, file)) return res.writeHead(404).end();
    res.writeHead(200, {
      "Content-Type": files[file] + "; charset=utf-8",
      "Content-Security-Policy": "default-src 'self'; base-uri 'none'; object-src 'none'"
    }).end(fs.readFileSync(path.join(dir, file)));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return "http://127.0.0.1:" + server.address().port;
}

function measure() {
  const root = document.documentElement;
  const boxes = {};
  for (const selector of ["header", "#setup", "#pane-log", ".map-key", "#map", ".aircraft-guide",
    "#unit-actions", ".map-chat", ".side", ".side-tabs"]) {
    const { x, y, width, height } = document.querySelector(selector).getBoundingClientRect();
    boxes[selector] = [x, y, width, height].map(Math.round);
  }
  return { page: [root.scrollWidth, root.scrollHeight], ...boxes };
}

async function reach(page) {
  // Check both axes inside every scrollport, including controls below the fold.
  const clipped = await page.evaluate(() => {
    const errors = [];
    for (const item of document.querySelectorAll("button,select,input")) {
      if (!item.getClientRects().length) continue;
      item.focus();
      item.scrollIntoView({ block: "nearest", inline: "nearest" });
      const rect = item.getBoundingClientRect();
      let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
      for (let p = item.parentElement; p; p = p.parentElement) {
        const box = p.getBoundingClientRect();
        const style = getComputedStyle(p);
        if (style.overflowX !== "visible") {
          left = Math.max(left, box.left);
          right = Math.min(right, box.right);
        }
        if (style.overflowY !== "visible") {
          top = Math.max(top, box.top);
          bottom = Math.min(bottom, box.bottom);
        }
      }
      if (item !== document.activeElement || rect.left < left - 1 || rect.top < top - 1 ||
          rect.right > right + 1 || rect.bottom > bottom + 1 || rect.width < 1 ||
          item.scrollWidth > item.clientWidth + 2 && item.tagName === "BUTTON") {
        errors.push([item.id || item.textContent, rect.toJSON(), [left, top, right, bottom]]);
      }
    }
    return errors;
  });
  assert.deepEqual(clipped, [], JSON.stringify(clipped.slice(0, 3)));
}

test("v.07 clean board matches reference layout and paints only detached M07-03 seat models", async t => {
  const origin = await localHost(t);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  fs.mkdirSync(output, { recursive: true });
  const ref = await browser.newPage();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [], requests = [];
  for (const p of [ref, page]) p.on("pageerror", e => errors.push(e.message));
  page.on("request", r => requests.push(r.method() + " " + r.url().slice(origin.length)));
  await ref.goto(origin + "/reference");
  await page.goto(origin + "/index.html");
  assert.ok(!requests.some(r => r.includes("assets")));
  await page.evaluate(async () => {
    window.board = await (await import("./board.js")).createBoard("./midway-v07-assets/");
  });
  const paint = model => page.evaluate(next => {
    Math.random = () => { throw new Error("No board RNG"); };
    const before = JSON.stringify(next);
    window.board.boardSnapshot(next);
    if (JSON.stringify(next) !== before) throw new Error("Seat model mutated");
  }, model);
  const setup = load("pvp-us-setup");
  await paint(setup);
  await page.waitForFunction(() => Array.from(document.images).every(image => image.complete));
  assert.equal(await page.title(), "Midway Dec 27 v.07");
  assert.deepEqual(await page.evaluate(() => [
    typeof Midway, typeof projectMidwayBoard, document.styleSheets.length,
    getComputedStyle(document.body).minWidth, getComputedStyle(document.querySelector(".map-shell")).backgroundColor
  ]), ["undefined", "undefined", 1, "0px", "rgb(201, 224, 237)"]);
  assert.deepEqual(await page.evaluate(() => Array.from(document.images, img => img.naturalWidth > 0)), [true,true]);
  const report = [];
  for (const lang of ["es", "de", "pt-BR", "en", "zh-CN"]) {
    for (const p of [ref, page]) await p.selectOption("#language", lang);
    for (const [width, height] of sizes) {
      const prefix = lang + "-" + width + "x" + height;
      const row = { prefix };
      await page.evaluate(() => document.activeElement.blur());
      for (const [name, target] of [["reference", ref], ["candidate", page]]) {
        await target.setViewportSize({ width, height });
        await target.evaluate(() => {
          scrollTo(0, 0);
          for (const element of document.querySelectorAll("*")) {
            if (element.scrollTop) element.scrollTop = 0;
            if (element.scrollLeft) element.scrollLeft = 0;
          }
          return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
        });
        row[name] = await target.evaluate(measure);
        if (["es", "de", "pt-BR"].includes(lang)) await target.screenshot({
          fullPage: true, path: path.join(output, prefix + "-" + name + ".png")
        });
      }
      report.push(row);
      fs.writeFileSync(path.join(output, "bounds.json"), JSON.stringify(report, null, 2));
      t.diagnostic(prefix + " " + row.reference["#map"] + " -> " + row.candidate["#map"]);
      assert.equal(row.candidate.page[0], width);
      for (const selector of ["header", "#map", ".aircraft-guide", ".map-chat"]) {
        assert.deepEqual(row.candidate[selector], row.reference[selector], prefix + " " + selector);
      }
      for (const selector of ["#setup", "#pane-log", ".map-key", ".side", ".side-tabs", "#unit-actions"]) {
        // Read-only deployment guidance wraps differently from drag instructions.
        for (const axis of [0, 2]) assert.equal(row.candidate[selector][axis], row.reference[selector][axis]);
      }
      await reach(page);
    }
  }
  await ref.close();
  const click = selector => page.locator(selector).first().click({ timeout: 2500 });
  for (const lang of ["de", "pt-BR", "es"]) {
    await page.selectOption("#language", lang);
    for (const [width, height] of [[320,568], [850,420], [1120,510]]) {
      await page.setViewportSize({ width, height });
      await paint({ ...setup, epoch: lang + width });
      await page.locator("#toolbar").evaluate(el => el.scrollLeft = 0);
      await click("#next");
      assert.ok(await page.locator("#toolbar").evaluate(el => el.scrollLeft > 0));
      await click("#previous");
      await page.focus("#pause");
      for (const id of ["speed", "detection-alarm", "open-controls", "open-help", "language",
        "import-replay", "reset", "save-game", "load-game"]) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.id), id);
        assert.ok(await page.locator("#" + id).evaluate(el => {
          const rect = el.getBoundingClientRect(), parent = el.parentElement.getBoundingClientRect();
          return rect.left >= parent.left - 1 && rect.right <= parent.right + 1;
        }), id);
      }
      for (const id of ["open-controls", "open-help"]) {
        await click("#" + id);
        assert.ok(await page.isVisible("dialog[open]"));
        await page.keyboard.press("Escape");
      }
      for (const id of ["toggle-report-filters", "toggle-aircraft-guide", "toggle-map-notes",
        "chat-toggle", "multi", "zoom-in", "zoom-out", "zoom-reset"]) await click("#" + id);
      await click(".base-toggle");
      await click(".flight");
      assert.ok((await page.textContent("#selection-detail")).trim());
      await click("#center-map-unit");
      await reach(page);
      await click("#tab-contacts");
      assert.ok(await page.isVisible("#pane-contacts"));
    }
  }

  const mount = async model => {
    await page.reload();
    await page.evaluate(async () => {
      window.board = await (await import("./board.js")).createBoard("./midway-v07-assets/");
    });
    await paint(model);
  };
  for (const side of ["us", "jp"]) {
    const model = load("pvp-" + side + "-setup");
    await mount(model);
    assert.equal(await page.inputValue("#side"), side);
    assert.equal(await page.locator("#speed option").count(), 1);
    assert.equal(await page.textContent("#clock"), "04:30");
    const message = "<img src=x onerror=alert(1)>";
    await paint({ ...model, chat: [{ side, text: message }] });
    assert.ok((await page.textContent("#chat-preview")).includes(message));
    assert.equal(await page.locator("#map-chat img").count(), 0);
    await click(".base-button");
    const play = load("pvp-" + side + "-play");
    await paint(play);
    assert.equal(await page.textContent("#selection-detail"), "");
    assert.equal(await page.textContent("#clock"), "05:16");
    assert.equal(await page.isHidden("#map-chat"), play.waitingForResume);
    assert.equal(await page.locator("#log li").count(), play.events.length);
    await click("#toggle-report-filters");
    await click('[data-tone="faction"]');
    assert.ok(await page.locator('#log li[data-tone="faction"]').count());
    await click("#tab-contacts");
    assert.equal(await page.locator(".contact").count(), play.contacts.length);
    await click(".contact");
    await reach(page);
    const end = load("pvp-" + side + "-end");
    await paint(end);
    assert.ok((await page.textContent("#result")).includes(String(end.results.us)));
    assert.doesNotMatch(await page.textContent("#log"), /undefined|NaN|ev[A-Z]|\[object Object\]/);
    await reach(page);
    await paint({ ...end, side: side === "jp" ? "us" : "jp" });
    assert.equal(await page.textContent("body"), "");
  }
  const demo = load("demo-us-setup");
  await mount(demo);
  assert.ok(await page.isHidden("#map-chat"));
  assert.equal(await page.inputValue("#speed"), "2");
  assert.deepEqual(await page.locator("#speed option").allTextContents(),
    ["½× · 4 h", "1× · 2 h", "2× · 1 h", "4× · 30 min"]);
  await paint({ ...demo, clock: { ...demo.clock, limitMinutes: 420 } });
  assert.equal(await page.textContent('#speed option[value="1"]'), "1× · 140 min");
  await page.focus("#speed");
  await page.keyboard.press("ArrowUp");
  assert.equal(await page.inputValue("#speed"), "2");
  await paint(null);
  assert.equal(await page.textContent("body"), "");
  for (const request of requests) assert.match(request,
    /^GET \/(index\.html|board\.css|(board|labels|chart)\.js|midway-v07-assets\/(manifest\.json|[a-f0-9]{64}\/flag-(us|jp)\.svg))$/);
  assert.deepEqual(errors, []);
});
