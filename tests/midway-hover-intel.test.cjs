"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { library, fixture, midway } = require("./scenario-fixture.cjs");
const contactColors = require(path.join(library, 'scenarios/midway-1942/colors.json')).contacts;

test("Mouse previews follow only the current seat's plotted intelligence without intercepting clicks",
  { skip: !process.env.CHROME_BIN }, async t => {
    const server = await fixture(t);
    const host = await server.login("host");
    const rooms = {};
    for (const side of ["us", "jp"]) {
      const { data: { id } } = await server.request("/pilot/api/partidas", host,
        { scenarioId: midway, mode: "ai", side, speed: 1 }, 201);
      rooms[side] = id;
      const api = "/pilot/api/partida/" + id;
      const { data: { epoch, revision } } = await server.request(api + "/estado", host);
      await server.request(api + "/orden", host, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    }
    await server.stop();
    for (const [side, id] of Object.entries(rooms)) {
      const file = path.join(server.saves, id + ".bin");
      const save = v8.deserialize(fs.readFileSync(file));
      save.paused = true;
      save.pauseReason = "manual";
      save.state.time = 60;
      const intel = save.state.intel[side] = {};
      function sighting(id, kind, x, y, age, details) {
        intel[id] = { id, kind, pos: { x, y }, seen: 60 - age, source: "visual", live: false,
          velocity: { x: 0, y: 0 }, heading: 0, ...details };
      }
      const us = side === "us";
      sighting(us ? "akagi" : "yorktown", "naval", 107, 145, 2, { unitType: "carrier", label: us ? "Akagi" : "Yorktown" });
      sighting(us ? "kaga" : "enterprise", "naval", 126, 145, 13, { observedClass: "carrier" });
      sighting(us ? "tone" : "hornet", "naval", 145, 145, 25, { observedClass: "vessel" });
      sighting("stale", "naval", 126, 145, 30, { label: "Expired ship" });
      sighting("remote", "naval", 225, 175, 3, { label: "Distant ship" });
      sighting("flight-a", "air", 110, 63, 4, { unitType: us ? "zero" : "wildcat",
        label: us ? "Zero" : "Wildcat", airGroup: "same-report" });
      sighting("flight-b", "air", 113, 63, 6, { airGroup: "same-report", source: "radar" });
      sighting("unknown", "air", 125, 63, 21, { source: "radar" });
      fs.writeFileSync(file, v8.serialize(save));
    }
    await server.start();
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const context = await browser.newContext({ locale: "es", viewport: { width: 1440, height: 900 } });
    const [name, value] = (await server.login("host")).split("=");
    await context.addCookies([{ name, value, url: server.origin }]);
    await context.route(url => url.origin !== server.origin, route => route.abort());
    await context.route("**/game.js", async route => {
      const response = await route.fetch();
      const body = (await response.text()).replace("function renderMap() {", `
        window.reportPoint = icon => sprites.find(s => s.symbol?.icon === icon && s.bounds)?.p;
        window.expiryPreview = () => {
          const original = game.time;
          try {
            game.time += 30;
            renderMap();
            return { hidden: mapPreview.hidden, text: mapPreview.textContent };
          } finally {
            game.time = original;
            renderMap();
          }
        };
        function renderMap() {`);
      await route.fulfill({ response, body });
    });
    const output = process.env.PREVIEW_OUTPUT;
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [side, id] of Object.entries(rooms)) {
      const page = await context.newPage();
      const errors = [];
      page.setDefaultTimeout(4500);
      page.on("pageerror", e => errors.push(e.message));
      await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
      await page.locator("#language").selectOption("es");
      await page.locator("#tab-contacts").click();
      const preview = page.locator("#map-preview");
      const map = page.locator("#map");
      const shot = kind => output && page.locator(".map-viewport").screenshot({
        path: path.join(output, side + "-" + kind + "-intel.png") });
      const hover = async icon => {
        const position = await page.evaluate(icon => window.reportPoint(icon), icon);
        assert.ok(position, icon);
        await map.hover({ position });
        await preview.waitFor();
        return position;
      };
      const us = side === "us";
      const cv = await hover("cvContact");
      assert.equal(await preview.evaluate(el => getComputedStyle(el).pointerEvents), "none");
      assert.deepEqual(await preview.locator(".preview-row span").allTextContents(),
        [us ? "Akagi" : "Yorktown", "Portaaviones", "Buque"]);
      assert.deepEqual(await preview.locator("small").allTextContents(), ["93%", "57%", "17%"]);
      assert.equal(await preview.evaluate(el => el.style.getPropertyValue("--ink")), contactColors[us ? "jp" : "us"].ink);
      assert.doesNotMatch(await preview.innerHTML(), /Expired|Distant|Kaga|Enterprise|Tone|Hornet|TF |Oleada/i);
      const opacities = await preview.locator("svg").evaluateAll(icons => icons.map(s => Number(getComputedStyle(s).opacity)));
      assert.ok(opacities[0] > opacities[1] && opacities[1] > opacities[2]);
      await shot("naval");
      await map.click({ position: cv });
      await preview.waitFor({ state: "hidden" });
      assert.match(await page.locator("#contact-detail").innerText(), /Portaaviones · 57% de vigencia/);
      assert.ok(await page.locator("#stack-picker").isHidden());
      await hover("aircraftContact");
      assert.deepEqual(await preview.locator(".preview-row span").allTextContents(),
        [us ? "Zero" : "Wildcat", "Desconocido"]);
      assert.deepEqual(await preview.locator("small").allTextContents(), ["87%", "30%"]);
      assert.equal(await preview.locator("svg.unknown").count(), 1);
      await shot("air");
      await page.mouse.down({ button: "right" });
      await preview.waitFor({ state: "hidden" });
      await page.mouse.up({ button: "right" });
      await page.mouse.move(0, 0);
      await hover("cvContact");
      assert.deepEqual(await page.evaluate(() => window.expiryPreview()), { hidden: true, text: "" });
      await page.mouse.move(0, 0);
      assert.deepEqual(errors, []);
      await page.close();
    }
  });
