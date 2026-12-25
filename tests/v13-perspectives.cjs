"use strict";

const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { wave11, g01 } = require("./v13-rooms.cjs");

// Finished replays are shared. Drive the real perspective selector to
// check that each roster follows the selected frame, even when times tie.
async function inspect({ room, frames, indices }) {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
  try {
    for (const [reader, seat] of [[wave11, "us"], [g01, "jp"]]) {
      await room.restart(reader);
      const before = room.bytes();
      const { origin } = room.p;
      const context = await browser.newContext({ locale: "en-US", serviceWorkers: "block",
        viewport: { width: 1440, height: 900 } });
      context.setDefaultTimeout(10000);
      const [name, value] = room.cookies[seat].split("=");
      await context.addCookies([{ name, value, url: origin }]);
      const issues = [];
      context.on("weberror", event => issues.push(event.error().message));
      await context.route("**/*", route => new URL(route.request().url()).origin === origin ?
        route.continue() : route.abort());
      const page = await context.newPage();
      page.on("request", req => {
        if (req.method() !== "GET" && !req.url().endsWith("/entrar")) issues.push(new URL(req.url()).pathname);
      });
      await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
      await page.locator("#replay-toggle").click();
      const track = page.locator("#replay-position");
      const perspective = page.locator("#replay-view");
      await track.waitFor();
      assert.equal(await perspective.inputValue(), seat);
      assert.equal(await track.getAttribute("max"), String(frames.length - 1));
      for (const side of ["us", "jp"]) {
        await perspective.selectOption(side);
        const bases = side === "us" ? ["yorktown", "hornet"] : ["akagi"];
        for (const toggle of await page.locator("#fleet .base-toggle").all()) {
          const base = (await toggle.getAttribute("data-key")).slice("expand-".length);
          if (await toggle.getAttribute("aria-expanded") !== String(bases.includes(base))) await toggle.click();
        }
        for (const index of indices) {
          await track.fill(String(index));
          assert.equal(await track.inputValue(), String(index));
          assert.equal(await page.locator('#fleet [data-faction]:not([data-faction="' + side + '"])').count(), 0);
          const displayed = await page.locator("#fleet .flight-button").evaluateAll(rows => rows.map(row => {
            const assignment = row.querySelector(".counter-assignment");
            // Wave 11 printed the full base name directly on the face.
            return [row.dataset.key, row.querySelector(".state").textContent.split(" ")[0],
              row.querySelector(".counter-part")?.textContent ?? "", assignment.title || assignment.textContent];
          }));
          const expected = frames[index].flights.filter(f => f.side === side && bases.includes(f.home)).map(f => {
            const { part, assignmentId } = f.counter;
            const base = assignmentId[0].toUpperCase() + assignmentId.slice(1);
            return [f.id, f.count + "/" + f.initial, part ? part.index + "/" + part.total : "", base];
          });
          assert.deepEqual(displayed.sort(), expected.sort(), side + " replay frame " + index);
        }
      }
      await context.close();
      assert.deepEqual(issues, []);
      assert.ok(room.bytes().equals(before), "Inspecting a perspective wrote to the save");
    }
  } finally {
    await browser.close();
  }
}

module.exports = { inspect };
