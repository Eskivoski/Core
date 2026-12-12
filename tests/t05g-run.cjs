"use strict";

const { chromium } = require("playwright");
const { bridge } = require("./fixtures/t05g/bridge.cjs");

async function run() {
  const cleanups = [];
  let browser;
  try {
    const { origin, participant, fixture } = await bridge({ after: fn => cleanups.push(fn) });
    browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: false });
    const pages = [];
    for (const client of [fixture.blair, fixture.alex]) {
      const page = await participant(browser, client, { viewport: null });
      pages.push(page);
      await page.goto(origin);
    }
    console.log("Local rehearsal at " + origin + ". Close either window to stop both sessions.");
    await Promise.race(pages.map(page => page.waitForEvent("close", { timeout: 0 })));
  } finally {
    await browser?.close();
    for (const clean of cleanups) await clean();
  }
}

run().catch(() => {
  console.error("Could not run the local rehearsal. Check the Library and browser settings.");
  process.exitCode = 1;
});
