"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const axe = require("axe-core");
const { historicalPilot } = require("./fixtures/h06/pilot.cjs");
const { startPlayers } = require("./fixtures/h06/browser.cjs");
const { createAir } = require("./fixtures/h06/air.cjs");
const { frame, myGames, reopen } = require("./fixtures/t07/browser.cjs");

// CSS zoom and a reduced layout viewport make this a repeatable reflow probe;
// neither simulates the browser's own zoom implementation or physical touch.
test("Measure live client reflow, touch targets and text contrast", { timeout: 120000 }, async t => {
  assert.ok(process.env.CHROME_BIN && process.env.LIBRARY_DIR && process.env.WEBSITE_DIR,
    "Set CHROME_BIN, LIBRARY_DIR and WEBSITE_DIR");
  const pilot = await historicalPilot(t);
  const players = await startPlayers(t, pilot);
  let page = players.pages()[0];
  const results = [];
  async function measure(game, client, width, zoom) {
    await page.setViewportSize({ width, height: 900 });
    const inner = page.frames().find(f => f.url().includes("/partida/"));
    assert.ok(inner, "Expected a live game frame");
    await inner.evaluate(value => { document.documentElement.style.zoom = String(value); }, zoom);
    await inner.waitForTimeout(100);
    await inner.evaluate(axe.source);
    const metrics = await inner.evaluate(async () => {
      const visible = node => {
        const box = node.getBoundingClientRect(), style = getComputedStyle(node);
        return box.width > 0 && box.height > 0 && style.visibility === "visible" && !node.closest("[hidden], [inert]");
      };
      const controls = [...document.querySelectorAll("button, select, a[href], input:not([type=hidden])")].filter(visible);
      const boxes = controls.map(node => {
        const rect = node.getBoundingClientRect();
        return { selector: node.id ? "#" + node.id : node.tagName.toLowerCase() + (node.className && typeof node.className === "string" ? "." + node.className.trim().split(/\s+/).join(".") : ""),
          width: Math.round(rect.width * 10) / 10, height: Math.round(rect.height * 10) / 10 };
      });
      const ratios = ["#start", "#chat-toggle", "#contrast", ".band h2"].flatMap(selector => {
        const node = document.querySelector(selector);
        if (!node || !visible(node)) return [];
        const rgba = color => color.match(/[\d.]+/g).map(Number);
        const fg = rgba(getComputedStyle(node).color);
        let parent = node, bg;
        while (parent) {
          const value = rgba(getComputedStyle(parent).backgroundColor);
          if (value.length < 4 || value[3] === 1) { bg = value; break; }
          if (value[3] !== 0) return [];
          parent = parent.parentElement;
        }
        if (!bg || fg.length > 3 && fg[3] !== 1) return [];
        const light = rgb => rgb.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4)
          .reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0);
        const values = [light(fg), light(bg)].sort((a, b) => b - a);
        return [{ selector, foreground: fg.slice(0, 3), background: bg.slice(0, 3),
          ratio: Math.round((values[0] + .05) / (values[1] + .05) * 100) / 100 }];
      });
      const violations = (await window.axe.run(document, { runOnly: { type: "rule", values: ["color-contrast"] } }))
        .violations.map(v => ({ id: v.id, nodes: v.nodes.map(n => ({ target: n.target, summary: n.failureSummary })) }));
      return { viewport: innerWidth, documentWidth: document.documentElement.scrollWidth,
        coarse: matchMedia("(pointer:coarse)").matches,
        controls: boxes.length, small44: boxes.filter(b => b.width < 44 || b.height < 44),
        small24: boxes.filter(b => b.width < 24 || b.height < 24), ratios, violations };
    });
    assert.ok(metrics.documentWidth <= metrics.viewport, `${game} at ${width}: horizontal overflow`);
    assert.deepEqual(metrics.violations, [], `${game} at ${width}: measurable text contrast`);
    if (game === "midway-de" && zoom === 1) {
      assert.deepEqual(metrics.small24, [], `Visible Midway controls at ${width} must reach 24 CSS pixels`);
      for (const selector of ["#reset", "#toggle-report-filters", "#toggle-aircraft-guide", "#toggle-map-notes", "#close-selection",
        "#chat-toggle", "#multi", "#zoom-in", "#zoom-out", ...(width <= 390 ? ["#previous", "#next"] : [])]) {
        const target = inner.locator(selector);
        await target.scrollIntoViewIfNeeded();
        const hit = await target.evaluate(node => {
          const r = node.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return { width: r.width, height: r.height, receivesCenter: top === node || node.contains(top) };
        });
        assert.ok(hit.width >= 24 && hit.height >= 24 && hit.receivesCenter, `${selector}: ${JSON.stringify(hit)}`);
        await target.focus();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Shift+Tab");
        assert.equal(await target.evaluate(node => document.activeElement === node && node.matches(":focus-visible")), true,
          `${selector} must have visible keyboard focus`);
      }
    }
    if (game.startsWith("midway-de") && (width <= 390 || metrics.coarse) && zoom === 1) {
      assert.deepEqual(metrics.small24, [], "Visible Midway controls must reach 24 CSS pixels");
      for (const selector of ["#toggle-report-filters", "#toggle-aircraft-guide", "#toggle-map-notes", "#close-selection", "#chat-toggle"]) {
        const target = inner.locator(selector);
        await target.scrollIntoViewIfNeeded();
        const box = await target.boundingBox();
        assert.ok(box.width >= 44 && box.height >= 44, selector + " must reach 44 CSS pixels");
        await target.click({ trial: true });
      }
    }
    results.push({ game, width, zoom, ...metrics });
    if (process.env.V03_OUTPUT) await page.locator("[data-demo-frame]").screenshot({
      path: path.join(process.env.V03_OUTPUT, `${game}-${width}-${zoom}x.png`) });
  }
  let client = frame(page);
  await client.locator("#language").selectOption("de");
  await client.locator("#fleet .base-button").first().click();
  await client.locator("#close-selection").waitFor();
  for (const width of [320, 390, 1440]) await measure("midway-de", client, width, 1);
  await measure("midway-de", client, 720, 1);
  await measure("midway-de", client, 1440, 2);
  await measure("midway-de-reset", client, 320, 1);
  page = players.pages()[1];
  client = frame(page);
  await client.locator("#language").selectOption("de");
  await client.locator("#fleet .base-button").first().click();
  await client.locator("#close-selection").waitFor();
  await measure("midway-de-touch", client, 1440, 1);
  page = players.pages()[0];
  await page.setViewportSize({ width: 1440, height: 900 });
  const air = await createAir(page, pilot);
  page = players.pages()[1];
  await myGames(page, pilot, [players.naval, air]);
  await reopen(page, pilot, air);
  client = frame(page);
  await client.locator(".viewport").waitFor();
  await client.locator("#language").selectOption("de");
  await client.locator("[data-unit-id]").first().click();
  for (const width of [320, 390, 1440]) await measure("air-de", client, width, 1);
  await measure("air-de", client, 720, 1);
  await measure("air-de", client, 1440, 2);
  await measure("air-de-reset", client, 320, 1);
  await client.locator("#contrast").click();
  await measure("air-de-contrast", client, 320, 1);
  if (process.env.V03_OUTPUT) fs.writeFileSync(path.join(process.env.V03_OUTPUT, "metrics.json"), JSON.stringify(results, null, 2));
  t.diagnostic(JSON.stringify(results));
});
