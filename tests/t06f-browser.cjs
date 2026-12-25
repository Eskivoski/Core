"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");

// Both the pilot and the exercise must use the same chart and artwork.
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { setup, first, second } = require("./fixtures/t06f/session.cjs");
const { instrument, sample } = require("./fixtures/t06f/canvas.cjs");

const output = process.env.T06F_OUTPUT;
const row = (page, id) => page.locator('#fleet button[data-key="' + id + '"]');
const read = async page => {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return page.evaluate(sample);
};

const rgb = hex => hex.slice(1).match(/../g).map(s => parseInt(s, 16));
const css = hex => "rgb(" + rgb(hex).join(", ") + ")";
const luminance = hex => rgb(hex).reduce((sum, channel, i) => {
  const x = channel / 255;
  return sum + [0.2126, 0.7152, 0.0722][i] * (x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
}, 0);

function checkCard(view, card, counter, base, part) {
  const { x, y, width, height, lines, shape, bounds } = card;
  const compact = height === 62;
  const [name, fraction] = lines;
  const narrow = view.width < 600;
  assert.ok(width >= (compact ? 68 : narrow ? 104 : 112));
  assert.ok(compact || height >= (narrow ? 100 : 108));
  const assignment = lines.at(-1);
  assert.deepEqual(lines.map(l => l.text), ["VF-3", part, base].filter(Boolean));
  assert.deepEqual(bounds, { x: x - 1, y: y - 1, width: width + 2, height: height + 5 });
  assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= view.width &&
    bounds.y + bounds.height <= view.height, "The complete face and relief must fit");
  for (const { id, bounds: b } of view.marks) if (b && id !== card.id) {
    assert.ok(bounds.x + bounds.width <= b.x || b.x + b.width <= bounds.x ||
      bounds.y + bounds.height <= b.y || b.y + b.height <= bounds.y, "Overlapping markers");
  }
  assert.equal(card.face, counter.profile.face.toLowerCase());
  assert.equal(card.silhouette, counter.profile.ink.toLowerCase());
  assert.ok(card.facePixels > width * height / 2);
  assert.ok((luminance(card.silhouette) + .05) / (luminance(card.face) + .05) >= 4.5);
  for (const l of lines) {
    assert.ok(l.horizontal && l.baseline === "alphabetic" && l.ink === card.silhouette);
    assert.ok(l.left >= x + 3 && l.right <= x + width - 3 && l.top >= y + 3 && l.bottom <= y + height - 2);
    assert.ok(l.pixels >= 25, "Missing visible ink for " + l.text);
    assert.match(l.font, /px Arial$/);
  }
  const font = l => Number(l.font.match(/(\d+)px/)[1]);
  assert.ok(font(name) >= (compact ? 13 : narrow ? 18 : 19) && font(assignment) >= (compact ? 13 : narrow ? 15 : 16));
  assert.ok(name.bottom < y + height / 3 && assignment.top > y + height * .65);
  if (part) {
    assert.equal(fraction.align, "right");
    assert.equal(fraction.y, name.y);
    assert.ok(font(fraction) >= (compact ? 12 : 15));
    assert.ok(fraction.left > x + width / 2 && fraction.left - name.right >= 3);
    const margin = x + width - fraction.right;
    assert.ok(fraction.top >= y + 4 && margin >= 4 && margin <= 10);
  }
  const minimum = compact ? 15 : 30;
  assert.ok(shape.count >= (compact ? 80 : 300) && shape.right - shape.left >= minimum &&
    shape.bottom - shape.top >= minimum && shape.above >= 2 && shape.below >= 2 &&
    shape.left > 3 && shape.right < width - 3, "Silhouette too small or touching a label");
}

function checkView(view, step, session, side) {
  const flights = step.units.map(({ ref, counter, elements }) => ({ id: ref.instanceId, count: elements.length, counter }));
  assert.deepEqual(view.flights, JSON.parse(JSON.stringify(flights)));
  assert.deepEqual(view.rows.map(r => r.id).sort(), flights.map(f => f.id).sort());
  if (side === "jp") {
    assert.ok(!view.marks.some(m => m.id === "yorktown" || m.id.includes("wildcat")));
    assert.equal(view.rows.length, 1);
    assert.equal(view.rows[0].part, "");
    assert.deepEqual(view.cards.find(c => c.id === flights[0].id)?.lines.map(l => l.text), ["A6M2", "Akagi"]);
    return;
  }
  assert.equal(view.wildcat, session.silhouette);
  assert.ok(!view.marks.some(m => m.id === "akagi" || m.id.includes("zero")));
  const vf = flights.filter(f => [first, second].includes(f.counter.entryId));
  const cards = view.cards.filter(c => c.lines[0]?.text === "VF-3");
  for (const c of view.cards) {
    if (c.lines.some(l => /^\d+\/\d+$/.test(l.text))) {
      assert.ok(vf.some(f => f.id === c.id && f.counter.part), "Unexpected fraction on the chart");
    }
  }
  assert.equal(cards.length, view.zoom < 3 ? 0 : vf.length);
  for (const { id, count, counter } of vf) {
    assert.deepEqual(counter.profile, session.profile);
    assert.equal(counter.affiliation, "us-navy-air");
    assert.equal(counter.originId, "yorktown");
    const part = counter.part ? counter.part.index + "/2" : "";
    const base = counter.assignmentId === "midway" ? "Midway" : "Yorktown";
    const label = ["VF-3", part && "Part " + counter.part.index + " of 2", "Assignment: " + base].filter(Boolean).join(" · ");
    const row = view.rows.find(r => r.id === id);
    const code = base === "Yorktown" ? "CV-5" : base;
    assert.deepEqual([row.title, row.part, row.base, row.count, row.aria], ["VF-3", part, code, String(count), label]);
    assert.ok(row.shape && row.stacked && row.ink === css(session.profile.ink) && row.face === css(session.profile.face));
    if (part) assert.ok(row.right >= 3 && row.top >= 3 && row.gap >= 2 && Math.abs(row.offset) <= 2);
    if (view.selected.includes(id)) {
      assert.equal(view.label, label);
      assert.match(view.detail, /Origin: Yorktown/);
    }
    assert.ok(view.marks.some(m => m.id === id && m.bounds));
    if (view.zoom < 3) continue;
    const card = cards.find(c => c.id === id);
    assert.ok(card, "Expected a chart counter for " + id);
    if (view.zoom < 6) assert.equal(card.height, 62);
    else if (id !== second) assert.ok(card.height >= 100);
    checkCard(view, card, counter, base, part);
  }
}

async function visit(browser, session, seat, width, height, metrics) {
  const { side, cookie, live, history, data } = seat;
  const touch = width < 600;
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1, locale: "en-US", serviceWorkers: "block" });
  context.setDefaultTimeout(7500);
  const errors = [];
  let snapshot = data.live[0], observing = true, confirmed;
  const targetOf = step => (step.units.find(u => u.parentId) ?? step.units[0]).ref.instanceId;
  const [name, value] = cookie.split("=");
  await context.addCookies([{ name, value, url: session.origin }]);
  context.on("weberror", e => errors.push(e.error().message));
  await context.route("**/*", async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== session.origin || req.method() !== "GET") {
      errors.push("Unexpected request: " + req.method() + " " + url.pathname);
      return route.abort();
    }
    if (url.pathname === session.api + "/estado") return route.fulfill({ json: snapshot });
    if (url.pathname === session.api + "/repeticion") return route.fulfill({ json: data.replay });
    if (!observing || url.pathname !== "/pilot/game.js") return route.continue();
    const response = await route.fetch();
    await route.fulfill({ response, body: instrument(await response.text()) });
  });
  const page = await context.newPage();
  const activate = locator => touch ? locator.tap() : locator.press("Enter");
  const map = page.locator("#map");
  const track = page.locator("#replay-position");
  const screenshot = () => map.screenshot({ scale: "css" });

  async function capture(label, step) {
    const view = await read(page);
    const file = width + "-" + label;
    checkView(view, step, session, side);
    if (side === "us" && (output || label === "play-confirmed")) {
      const png = await screenshot();
      if (label === "play-confirmed") confirmed = png;
      if (output) {
        const { wildcat, ...record } = view;
        metrics.push({ file, ...record });
        fs.writeFileSync(path.join(output, file + ".png"), png);
        if (["play-confirmed", "replay-confirmed", "replay-reunited"].includes(label)) {
          await page.locator(".map-shell").screenshot({ scale: "css", path: path.join(output, file + "-shell.png") });
        }
        if (["play-both", "play-reorganized", "play-reunited"].includes(label)) {
          await row(page, view.selected[0]).screenshot({ scale: "css", path: path.join(output, file + "-row.png") });
        }
      }
    }
    assert.deepEqual(errors, []);
    return view;
  }

  async function zoomRoundTrip(phase, step, before) {
    const steps = touch ? 3 : 2;
    for (let i = 0; i < steps; i++) await activate(page.locator("#zoom-out"));
    const compact = await capture(phase + "-compact", step);
    assert.ok(compact.zoom >= 3 && compact.zoom < 6);
    await activate(page.locator("#zoom-out"));
    const icons = await capture(phase + "-icons", step);
    assert.ok(icons.zoom < 3);
    for (let i = 0; i <= steps; i++) await activate(page.locator("#zoom-in"));
    const after = await capture(phase + "-back", step);
    assert.ok(Math.abs(after.zoom - before.zoom) < 1e-6);
    for (const view of [compact, icons, after]) {
      assert.deepEqual(view.selected, before.selected);
      assert.equal(view.frame, before.frame);
      assert.equal(view.version, before.version);
    }
    const card = after.cards.find(c => c.id === first);
    const position = { x: card.x + card.width / 2, y: card.y + card.height / 2 };
    if (touch) await map.tap({ position }); else await map.click({ position });
    assert.deepEqual((await read(page)).selected, [first]);
  }

  async function openChart() {
    await page.goto(session.url);
    await page.locator("#game-area").waitFor();
    await page.locator("#language").selectOption("en");
    const start = live[0].units[0].ref.instanceId;
    await activate(row(page, start));
    // The nine-step viewport first reaches the counter threshold at step five from overview.
    for (let i = 0; i < 5; i++) await activate(page.locator("#zoom-in"));
    await activate(page.locator("#map-center"));
    if (observing) await capture("play-opening-compact", live[0]);
    for (let i = 5; i < (touch ? 8 : 7); i++) await activate(page.locator("#zoom-in"));
  }

  try {
    await openChart();
    for (const [i, step] of live.entries()) {
      snapshot = data.live[i];
      await page.waitForFunction(version => window.t06f().version === version, i);
      const target = targetOf(step);
      await row(page, target).waitFor();
      await activate(row(page, target));
      const view = await capture("play-" + step.label, step);
      assert.deepEqual(view.selected, [target]);
      if (step.label === "confirmed") await zoomRoundTrip("play", step, view);
    }
    snapshot = data.end;
    await page.locator("#replay-toggle").waitFor();
    await activate(page.locator("#replay-toggle"));
    await page.locator("#replay-controls").waitFor();
    assert.equal(await track.getAttribute("max"), String(data.replay.frames.length - 1));
    assert.equal(await page.locator("#replay-view").inputValue(), side);
    for (const [i, step] of (history || live).entries()) {
      if (i) await track.press("ArrowRight");
      const target = targetOf(step);
      await activate(row(page, target));
      const view = await capture("replay-" + step.label, step);
      assert.equal(view.frame, i);
      assert.deepEqual(view.selected, [target]);
      if (step.label === "confirmed") await zoomRoundTrip("replay", step, view);
    }
    // The full-view option can only inspect the frames supplied to this seat.
    await page.locator("#replay-view").selectOption("all");
    checkView(await read(page), (history || live).at(-1), session, side);
    await page.locator("#replay-view").selectOption(side);
    if (side === "us") {
      await track.press("Home");
      await track.press("ArrowRight");
      await activate(row(page, first));
      const rewind = await capture("replay-rewind", history[1]);
      assert.equal(rewind.frame, 1);

      // Same input and camera, with the original game.js served directly.
      observing = false;
      const index = live.findIndex(step => step.label === "confirmed");
      snapshot = data.live[index];
      await openChart();
      await activate(row(page, targetOf(live[index])));
      assert.equal(await page.evaluate(() => typeof window.t06f), "undefined");
      const control = await screenshot();
      if (output) fs.writeFileSync(path.join(output, width + "-control.png"), control);
      assert.ok(control.equals(confirmed), "Instrumentation changed the confirmed chart PNG");
    }
  } finally {
    await context.close();
    assert.deepEqual(errors, []);
  }
}

test("T06F renders recovered Midway subdivisions on the live chart and replay",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const session = await setup(t, { legacyPresentation: true });
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const metrics = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    for (const [width, height] of [[390, 844], [1440, 900], [320, 740]]) {
      for (const seat of Object.values(session.seats)) {
        await t.test(width + " / " + seat.side, () => visit(browser, session, seat, width, height, metrics));
      }
    }
    if (output) fs.writeFileSync(path.join(output, "measurements.json"),
      JSON.stringify({ chrome: browser.version(), sha256: session.sha256, metrics }, null, 2));
  });
