"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const { chromium } = require("playwright");
const { localHost } = require("./midway-v07-host.cjs");

const sizes = [[390, 844], [390, 500], [849, 768], [850, 768], [1024, 768],
  [1119, 768], [1120, 768], [1440, 900], [1920, 1080]];
const languages = ["en", "es", "de", "zh-CN", "pt-BR"];

test("board translations have all five values and matching placeholders", async () => {
  const { labels } = await import("../interface/web/v07/labels.js");
  const { reportLabels } = await import("../interface/web/v07/report-labels.js");
  const slots = text => [...text.matchAll(/\{\d+\}/g)].map(m => m[0]).sort();
  const source = fs.readFileSync(path.join(__dirname, "../interface/web/text.js"), "utf8")
    .replace("return { tr, setLanguage,", "return { catalog, tr, setLanguage,");
  const sessionLabels = vm.runInNewContext(source + "\nMidwayText.catalog", {
    localStorage: { getItem() { return null; } }, document: {}
  });
  for (const dictionary of [labels, reportLabels, sessionLabels]) for (const [key, values] of Object.entries(dictionary)) {
    assert.equal(values.length, 5, key);
    for (const value of values) {
      assert.equal(typeof value, "string", key);
      assert.ok(value.trim(), key);
      assert.deepEqual(slots(value), slots(values[0]), key);
    }
  }
  const session = fs.readFileSync(path.join(__dirname, "../interface/web/v07/session.html"), "utf8");
  for (const match of session.matchAll(/data-session="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(sessionLabels, match[1]), "missing session key " + match[1]);
  }
  const board = fs.readFileSync(path.join(__dirname, "../interface/web/v07/index.html"), "utf8");
  for (const match of board.matchAll(/data-(?:text|label)="([^"]+)"/g)) {
    assert.ok(Object.hasOwn(labels, match[1]) || Object.hasOwn(reportLabels, match[1]),
      "missing board key " + match[1]);
  }
  for (const name of ["board", "cards", "chart", "map-events", "notes", "deployment", "stacks",
    "orders", "order-plans", "planner", "reports", "communications", "review"]) {
    const js = fs.readFileSync(path.join(__dirname, `../interface/web/v07/${name}.js`), "utf8");
    for (const match of js.matchAll(/\btr\(["']([\w-]+)["']/g)) {
      assert.ok(Object.hasOwn(labels, match[1]) || Object.hasOwn(reportLabels, match[1]),
        name + ": missing board key " + match[1]);
    }
  }
  for (const name of ["lobby", "seat", "room-controls", "session"]) {
    const js = fs.readFileSync(path.join(__dirname, `../interface/web/v07/${name}.js`), "utf8");
    for (const match of js.matchAll(/\btr\(["']([\w-]+)["']/g)) {
      assert.ok(Object.hasOwn(sessionLabels, match[1]), name + ": missing session key " + match[1]);
    }
  }
});

test("setup, play and final controls and reference dialogs across languages and sizes", { timeout: 180000 }, async t => {
  const origin = await localHost(t), browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(origin + "/index.html");
  await page.evaluate(async () => { window.board = await (await import("./board.js")).createBoard("./midway-v07-assets/"); });
  const fixtures = process.env.M07_BOARD_FIXTURES;
  assert.ok(fixtures, "M07_BOARD_FIXTURES must point to detached protocol models");
  for (const phase of ["setup", "play", "end"]) {
    const model = JSON.parse(fs.readFileSync(path.join(fixtures, `pvp-us-${phase}.json`)));
    await page.evaluate(model => window.board.boardSnapshot(model), model);
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height });
      for (const language of languages) {
        await page.selectOption("#language", language);
        const context = `${phase} ${width}x${height} ${language}`;
        assert.ok((await page.textContent("#clock")).trim(), context + " clock");
        for (const id of ["clock", "map", "toggle-aircraft-guide", "toggle-measure"]) {
          assert.ok((await page.locator("#" + id).getAttribute("aria-label"))?.trim(), context + " accessible name " + id);
        }
        for (const id of ["open-help", "open-controls"]) {
          assert.match(await page.locator("#" + id).ariaSnapshot(), /button "[^"]+"/, context + " accessible name " + id);
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), context + " document width");
        const untranslated = await page.locator("[data-text]:visible").evaluateAll(nodes => nodes
          .filter(e => !e.textContent.trim() || e.textContent.trim() === e.dataset.text)
          .map(e => e.dataset.text));
        assert.deepEqual(untranslated, [], context + " untranslated visible labels");
        const clipped = await page.evaluate(() => {
          const errors = [];
          for (const item of document.querySelectorAll("button,select,input")) {
            if (item.disabled || !item.getClientRects().length || getComputedStyle(item).visibility === "hidden") continue;
            item.focus();
            item.scrollIntoView({ block: "nearest", inline: "nearest" });
            const rect = item.getBoundingClientRect();
            let left = 0, top = 0, right = innerWidth, bottom = innerHeight;
            for (let p = item.parentElement; p; p = p.parentElement) {
              const b = p.getBoundingClientRect(), style = getComputedStyle(p);
              if (style.overflowX !== "visible") { left = Math.max(left, b.left); right = Math.min(right, b.right); }
              if (style.overflowY !== "visible") { top = Math.max(top, b.top); bottom = Math.min(bottom, b.bottom); }
            }
            if (document.activeElement !== item || rect.left < left - 1 || rect.top < top - 1 ||
                rect.right > right + 1 || rect.bottom > bottom + 1 || !rect.width ||
                item.tagName === "BUTTON" && item.scrollWidth > item.clientWidth + 2) {
              errors.push(item.id || item.dataset.key || item.textContent.trim());
            }
          }
          return errors;
        });
        assert.deepEqual(clipped, [], context + " inaccessible or clipped controls");
        for (const id of ["open-controls", "open-help"]) {
          await page.locator("#" + id).click();
          const dialog = page.locator("dialog[open]");
          assert.ok(await dialog.isVisible(), context + " " + id);
          assert.ok((await dialog.locator("#instructions").innerText()).trim(), context + " empty reference");
          if (id === "open-help") {
            assert.ok((await dialog.locator("#instructions").innerText()).length > 100, context + " incomplete help");
            const scrollable = await dialog.evaluate(el => el.scrollHeight > el.clientHeight + 1);
            if (scrollable) {
              await dialog.locator("button").focus();
              await page.keyboard.press("End");
              await page.waitForFunction(() => document.querySelector("dialog[open]").scrollTop > 0);
            }
          }
          await page.keyboard.press("Escape");
          assert.equal(await page.evaluate(() => document.activeElement.id), id, context + " focus return");
        }
        await page.locator("#toggle-aircraft-guide").click();
        assert.ok(await page.locator("#aircraft-guide-list").isVisible(), context + " guide");
        assert.ok(await page.locator("#aircraft-guide-list li").count() >= 16, context + " guide entries");
        await page.locator("#toggle-aircraft-guide").click();
        assert.ok(await page.locator("#aircraft-guide-list").isHidden(), context + " guide closed");
        await page.locator("#toggle-measure").focus();
        await page.keyboard.press("Enter");
        assert.ok(await page.locator("#measure-form").isVisible(), context + " measurement form");
        for (const [name, value] of [["x1", "0"], ["y1", "0"], ["x2", "3"], ["y2", "4"]]) {
          const input = page.locator(`#measure-form [name=${name}]`);
          assert.match(await input.ariaSnapshot(), /spinbutton "[^"]+"/, context + " accessible input " + name);
          await input.fill(value);
        }
        await page.locator("#measure-form button[type=submit]").focus();
        await page.keyboard.press("Enter");
        assert.match(await page.locator("#measure-result").innerText(), /5[.,]0/, context + " measurement");
        const x2 = page.locator("#measure-form [name=x2]");
        const max = Number(await x2.getAttribute("max"));
        await x2.fill(String(max + 1));
        assert.ok(await x2.evaluate(el => !el.validity.valid), context + " invalid coordinate");
        await x2.press("Enter");
        assert.match(await page.locator("#measure-result").innerText(), /5[.,]0/, context + " invalid measurement ignored");
        await page.locator("#measure-clear").focus();
        await page.keyboard.press("Enter");
        assert.equal(await page.locator("#measure-result").textContent(), "", context + " measurement clear");
        await page.locator("#toggle-measure").click();
      }
    }
  }
  assert.deepEqual(errors, []);
});
