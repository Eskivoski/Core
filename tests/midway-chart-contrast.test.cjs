"use strict";

const assert = require("node:assert/strict");
const { randomUUID, createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { fixture, midway } = require("./scenario-fixture.cjs");

const output = process.env.B07_OUTPUT;
const key = "midway-chart-contrast";

async function rooms(t) {
  const server = await fixture(t);
  const cookie = await server.login("host");
  const urls = {}, files = {};
  for (const name of ["us", "jp", "replay"]) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: name === "jp" ? "jp" : "us", speed: 4 }, 201);
    urls[name] = "/pilot/partida/" + id + "?scenarioId=" + midway;
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    files[name] = path.join(server.saves, id + ".bin");
  }
  await server.stop();
  for (const [name, file] of Object.entries(files)) {
    const save = v8.deserialize(fs.readFileSync(file));
    save.paused = true;
    save.pauseReason = "manual";
    const s = save.state;
    s.time = 12;
    Object.assign(s.bases.yorktown, { pos: { x: 125, y: 94 }, deck: 82, disabledUntil: 22.25 });
    s.bases.hornet.pos = { x: 139, y: 103 };
    s.bases.akagi.pos = { x: 151, y: 98 };
    // Force a real crossing independently of counter size and screen width.
    const patrol = Object.values(s.flights).find(g => g.side === "us" && g.state === "air");
    for (const element of patrol.elements) element.pos = { ...s.bases.yorktown.pos };
    s.events.us.unshift({ key: "evHitClosed", args: ["Yorktown", 1], side: "us", unit: "yorktown", time: 12 });
    if (name === "replay") {
      const first = { ...save.history[0], time: 12, ships: Object.values(s.bases) };
      save.history = [first, { ...first, time: 13 }];
      Object.assign(s, { phase: "end", time: 13, results: { winner: "draw", us: 20, jp: 20 } });
    }
    fs.writeFileSync(file, v8.serialize(save));
  }
  await server.start();
  return { urls, server, cookie: await server.login("host") };
}

// Observe the renderer without changing its inputs or replacing any drawing operations.
function instrument(source) {
  return source.replace("function drawMarkers(furniture, placed, ordered, guides, visible, coordinates) {", `$&
    paintOrder = new Map();
    for (const sprite of visible) {
      if (!sprite.draw) continue;
      const draw = sprite.draw;
      sprite.draw = () => {
        paintOrder.set(sprite, paintOrder.size);
        draw();
      };
    }`).replace("function renderMap() {", `
  const fillText = ctx.fillText;
  let labels, paintOrder;
  ctx.fillText = function (text, x, y, ...args) {
    const m = this.measureText(text);
    // Counter labels are drawn in local coordinates and may be condensed.
    // Compare their projected bounds with the chart's coordinate labels.
    const { a, d, e, f } = this.getTransform();
    const sx = a * (m.width && args[0] ? Math.min(1, args[0] / m.width) : 1);
    x = x * a + e;
    y = y * d + f;
    labels.push({ text, x, y, font: this.font,
      left: Math.floor(x - sx * m.actualBoundingBoxLeft), top: Math.floor(y - d * m.actualBoundingBoxAscent),
      right: Math.ceil(x + sx * m.actualBoundingBoxRight), bottom: Math.ceil(y + d * m.actualBoundingBoxDescent) });
    return fillText.apply(this, arguments);
  };
  window.chartSample = () => ({
    camera, labels, selected: [...selection], draft, mode, marked, reportFilter, replayView, replayIndex, replayCursor,
    time: (replayFrame() ?? game).time, width: canvas.width, height: canvas.height,
    marks: sprites.map(sprite => {
      const { id, kind, p, bounds, unit, airOverlay, onAnchor } = sprite;
      return { id, kind, p, bounds, profile: unit?.counter?.profile, family: sprite.family,
        airOverlay, onAnchor, order: paintOrder.get(sprite) };
    }),
    description: mapView.textContent, heading: $("map-mode").textContent, urgent: $("urgent-text").textContent,
    fleet: $("fleet").innerText, contacts: $("contacts").innerText, feedback: $("feedback").textContent
  });
  $&
    labels = [];`);
}

function sample() {
  const state = window.chartSample();
  const map = document.querySelector("#map");
  const ctx = map.getContext("2d");
  // Include antialiasing. Compare the darkest rendered pixel of each label
  // with the most frequent background pixel in its padded rectangle.
  function luminance(rgb) {
    return [.2126, .7152, .0722].reduce((sum, weight, i) => {
      const x = ((rgb >> (16 - 8 * i)) & 255) / 255;
      return sum + weight * (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    }, 0);
  }
  const ratios = state.labels.filter(l => l.text.includes("°") || (l.x === 18 && l.y === map.height - 9))
    .map(({ text, left, top, right, bottom }) => {
      const { data } = ctx.getImageData(left - 1, top - 1, right - left + 2, bottom - top + 2);
      const counts = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const rgb = data[i] * 65536 + data[i + 1] * 256 + data[i + 2];
        counts.set(rgb, (counts.get(rgb) ?? 0) + 1);
      }
      const background = [...counts].sort((a, b) => b[1] - a[1])[0][0];
      const dark = Math.min(...[...counts.keys()].map(luminance));
      return { text, ratio: (luminance(background) + .05) / (dark + .05) };
    });
  // The face and its ink come from Library. Only the rim may change.
  const faces = state.marks.filter(m => m.profile && m.bounds?.height >= 67).map(({ id, bounds, profile }) => {
    const { x, y, width, height } = bounds;
    const { data } = ctx.getImageData(Math.ceil(x + 6), Math.ceil(y + 6), width - 12, height - 15);
    const counts = { face: 0, ink: 0 };
    const face = parseInt(profile.face.slice(1), 16), ink = parseInt(profile.ink.slice(1), 16);
    for (let i = 0; i < data.length; i += 4) {
      const rgb = data[i] * 65536 + data[i + 1] * 256 + data[i + 2];
      if (rgb === face) counts.face++;
      if (rgb === ink) counts.ink++;
    }
    return { id, ...counts };
  });
  return { state, ratios, faces, image: map.toDataURL(), messages: window.chartMessages };
}

function checkLayout({ marks, width, height, labels }, side) {
  const ids = marks.map(m => m.id);
  assert.equal(ids.includes("akagi"), side !== "us");
  assert.equal(ids.includes("yorktown"), side !== "jp");
  const bounded = marks.filter(mark => mark.bounds);
  let airCrossings = 0;
  for (const [index, first] of bounded.entries()) {
    const a = first.bounds;
    assert(a.x >= 0 && a.y >= 0 && a.x + a.width <= width && a.y + a.height <= height, first.id);
    for (const second of bounded.slice(index + 1)) {
      const b = second.bounds;
      if (a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y) continue;
      const pair = first.id + " / " + second.id;
      // Separate ships may overlap, including opposing fleets in the combined replay.
      if (first.family === "naval" && second.family === "naval") {
        assert(first.onAnchor && second.onAnchor, pair);
        assert.notEqual(first.order, second.order, pair);
        continue;
      }
      assert(first.airOverlay || second.airOverlay, "Unexpected overlap: " + pair);
      if (first.airOverlay && second.airOverlay) {
        assert(first.onAnchor && second.onAnchor, pair);
        continue;
      }
      const [air, below] = first.airOverlay ? [first, second] : [second, first];
      assert(air.onAnchor && air.order > below.order, "Air should paint over the crossing at its anchor: " + pair);
      airCrossings++;
    }
  }
  const coords = labels.filter(l => l.text.includes("°"));
  assert(coords.length);
  for (const a of coords) {
    assert(a.left >= 0 && a.top >= 0 && a.right <= width && a.bottom <= height);
    for (const b of labels) if (a !== b) {
      assert(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
    }
  }
  return airCrossings;
}

test("Midway chart contrast changes only the presentation in play and replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { urls, server, cookie } = await rooms(t);
    // Repeated pixel reads can switch Chrome from GPU to software between
    // captures. Keep one rasterizer throughout the exact PNG comparison.
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN,
      args: ["--disable-accelerated-2d-canvas"] });
    t.after(() => browser.close());
    const errors = [], metrics = [];
    if (output) fs.mkdirSync(output, { recursive: true });

    for (const [width, height] of [[390, 844], [1440, 900], [320, 740]]) {
      const touch = width < 600;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
        deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
      await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
      context.on("weberror", e => errors.push(e.error().message));
      await context.route("**/*", async route => {
        const req = route.request(), url = new URL(req.url());
        if (url.origin !== server.origin || req.method() !== "GET") {
          errors.push(req.method() + " " + url.pathname);
          return route.abort();
        }
        if (url.pathname !== "/pilot/game.js") return route.continue();
        const response = await route.fetch();
        await route.fulfill({ response, body: instrument(await response.text()) });
      });
      if (width === 320) await context.addInitScript(() => {
        Object.defineProperty(window, "localStorage", { get() { throw new DOMException("Blocked", "SecurityError"); } });
      });
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      const button = page.locator("#map-contrast");
      const open = async name => {
        await page.goto(server.origin + urls[name]);
        await button.waitFor();
        await page.evaluate(() => {
          window.chartMessages = [];
          const observer = new MutationObserver(records => {
            for (const record of records) for (const child of record.addedNodes) {
              if (child.textContent) window.chartMessages.push(child.textContent);
            }
          });
          for (const el of document.querySelectorAll("#map-status,#urgent-text,#feedback")) {
            observer.observe(el, { childList: true, subtree: true });
          }
        });
      };
      const toggle = async enabled => {
        if (touch) await button.tap();
        else await button.press(enabled ? "Space" : "Enter");
        assert.equal(await button.getAttribute("aria-pressed"), String(enabled));
        if (!touch) assert(await button.evaluate(b => b.matches(":focus-visible") && b === document.activeElement));
        const { nodes } = await cdp.send("Accessibility.getFullAXTree");
        const name = await button.getAttribute("aria-label");
        const control = nodes.find(n => n.role.value === "button" && n.name.value === name);
        assert.equal(control.properties.find(p => p.name === "pressed").value.value, String(enabled));
      };
      async function compare(scene, side) {
        const file = width + "-" + scene;
        // Allow the previous zoom or perspective announcement to settle.
        await page.waitForTimeout(300);
        await page.evaluate(() => { window.chartMessages.length = 0; });
        const read = async mode => {
          const { state, ratios, faces, image, messages } = await page.evaluate(sample);
          assert.deepEqual(messages, []);
          const airCrossings = checkLayout(state, side);
          for (const face of faces) assert(face.face > 0 && face.ink > 0, face.id);
          const data = Buffer.from(image.split(",")[1], "base64");
          if (output) {
            fs.writeFileSync(path.join(output, file + "-" + mode + ".png"), data);
            if (mode !== "restored") await page.locator(".map-shell").screenshot({
              scale: "css", path: path.join(output, file + "-" + mode + "-shell.png")
            });
          }
          return { state, ratios, faces, airCrossings, hash: createHash("sha256").update(data).digest("hex") };
        };
        const before = await read("standard");
        await toggle(true);
        const after = await read("high");
        assert.deepEqual(after.state, before.state);
        assert.deepEqual(after.faces, before.faces);
        assert.equal(after.airCrossings, before.airCrossings);
        assert.notEqual(after.hash, before.hash);
        for (const [i, { ratio, text }] of after.ratios.entries()) {
          assert(ratio > before.ratios[i].ratio && ratio >= 4.5, JSON.stringify({ file, text, ratio, before: before.ratios[i] }));
        }
        await toggle(false);
        await page.waitForTimeout(250);
        const restored = await read("restored");
        assert.deepEqual(restored, before);
        metrics.push({ file, standard: before.ratios, high: after.ratios, faces: after.faces, original: before.hash,
          restored: restored.hash, highHash: after.hash, zoom: before.state.camera.zoom, markers: before.state.marks.length,
          airCrossings: before.airCrossings });
        return before.state;
      }

      await open("us");
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      for (const [lang, text] of Object.entries({ es: "Contraste", de: "Kontrast", "zh-CN": "对比度",
        "pt-BR": "Contraste", en: "Contrast" })) {
        await page.locator("#language").selectOption(lang);
        assert.equal(await button.innerText(), "");
        assert.equal(await button.locator('svg[aria-hidden="true"]').count(), 1);
        assert((await button.getAttribute("aria-label")).toLowerCase().includes(text.toLowerCase()));
        assert(await button.evaluate(b => {
          const rect = b.getBoundingClientRect();
          return b.title === b.ariaLabel && rect.width >= 44 && rect.height >= 44 && rect.left >= 0 &&
            rect.right <= innerWidth && rect.right <= b.nextElementSibling.getBoundingClientRect().left &&
            document.documentElement.scrollWidth <= innerWidth;
        }));
      }
      const select = id => page.locator('#fleet button[data-key="' + id + '"]').press("Enter");
      const zoom = async n => {
        for (let i = 0; i < n; i++) await page.locator("#zoom-in").press("Enter");
      };
      await select("yorktown");
      const overview = await compare("overview", "us");
      assert(overview.urgent);
      await zoom(touch ? 7 : 6);
      await page.locator("#map-center").press("Enter");
      const detail = await compare("detail", "us");
      assert.deepEqual(detail.selected, ["yorktown"]);
      assert(detail.labels.some(l => l.text === "Yorktown"));
      assert(detail.labels.some(l => l.text === "TF 17"));
      await page.locator('#actions [data-key="route"]').press("Enter");
      await page.locator("#map").click({ position: { x: 60, y: 70 } });
      await page.mouse.move(0, 0);
      assert.equal((await compare("draft", "us")).draft.length, 1);
      await toggle(true);
      if (!touch) {
        await page.keyboard.down("Enter");
        await page.keyboard.down("Enter");
        await page.keyboard.up("Enter");
        assert.equal(await button.getAttribute("aria-pressed"), "false");
        await toggle(true);
      }
      if (width !== 320) assert.deepEqual(await page.evaluate(() => ({ ...localStorage })),
        { "midway-language": "en", [key]: "true" });
      await open("jp");
      assert.equal(await button.getAttribute("aria-pressed"), String(width !== 320));
      if (width !== 320) await toggle(false);
      await select("akagi");
      await zoom(4);
      await compare("japan", "jp");
      await open("replay");
      assert.equal(await button.getAttribute("aria-pressed"), "false");
      await page.locator("#replay-toggle").press("Enter");
      await page.locator("#replay-position").waitFor();
      await page.locator("#replay-position").press("ArrowRight");
      await zoom(4);
      for (const side of ["us", "jp", "all"]) {
        await page.locator("#replay-view").selectOption(side);
        await select(side === "jp" ? "akagi" : "yorktown");
        const state = await compare("replay-" + side, side);
        assert.equal(state.replayView, side);
        assert.equal(state.replayIndex, 1);
      }
      await context.close();
      assert.deepEqual(errors, []);
    }
    const overviewCrossings = metrics.filter(m => m.file.endsWith("-overview")).reduce((sum, m) => sum + m.airCrossings, 0);
    assert(overviewCrossings > 0, "The overview should exercise aircraft crossing the lower layer");
    t.diagnostic(overviewCrossings + " overview crossings checked in standard, high contrast and restored views");
    if (output) fs.writeFileSync(path.join(output, "contrast.json"),
      JSON.stringify({ chrome: browser.version(), metrics }, null, 2));
  });
