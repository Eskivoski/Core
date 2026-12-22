"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { chartFlightFields, fixture, midway } = require("./scenario-fixture.cjs");

const output = process.env.B04_OUTPUT;
const baseline = process.env.B04_BASELINE;

async function scenes(t) {
  const server = await fixture(t);
  const cookie = await server.login("host");
  const rooms = [];
  for (const dense of [false, true]) for (const replay of [false, true]) {
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const { data: { epoch, revision } } = await server.request(api + "/estado", cookie);
    await server.request(api + "/orden", cookie, { epoch, revision, cmd: { kind: "ready" }, id: randomUUID() });
    rooms.push({ dense, replay, id });
  }
  await server.stop();
  for (const { id, dense, replay } of rooms) {
    const file = path.join(server.saves, id + ".bin");
    const save = v8.deserialize(fs.readFileSync(file));
    const s = save.state;
    s.time = 12;
    save.paused = true;
    save.pauseReason = "manual";
    Object.assign(s.bases.yorktown, { pos: dense ? { x: 274, y: 85 } : { x: 125, y: 94 }, deck: 82, disabledUntil: 22.25 });
    if (dense) {
      s.bases.hornet.pos = { x: 139, y: 103 };
      s.bases.enterprise.pos = { x: 137, y: 103 };
      Object.values(s.bases).filter(b => b.side === "jp").forEach((b, i) => { b.pos = { x: 125 + i * 2, y: 105 }; });
    }
    const parent = s.flights["yorktown-wildcat-1"];
    const child = { ...parent, id: parent.id + "d1", home: "hornet", base: "hornet",
      name: { ...parent.name, diverted: true }, initial: 6, count: 6 };
    s.flights[child.id] = child;
    parent.count = 7;
    Object.values(s.flights).forEach((g, i) => {
      if (!dense && g !== parent && g !== child) return;
      const pos = g === parent ? (dense ? { x: 105, y: 78 } : { x: 149, y: 106 }) :
        g === child ? (dense ? { x: 170, y: 114 } : { x: 152, y: 87 }) : { x: 137 + (i % 5) * 2, y: 99 + i % 4 };
      g.state = "air";
      g.order = null;
      g.elements = [{ id: g.id + "-1", group: g.id, status: "air", ...chartFlightFields(save, g), pos, heading: dense ? i * .38 : .8,
        count: g.count, fuel: 80, kind: "patrol", route: [], returning: false, engagement: dense && g === parent ? {} : null }];
    });
    if (dense) s.intel.us = {
      ship: { id: "ship", kind: "naval", label: "Crucero observado", unitType: "cruiser",
        pos: { x: 140, y: 101 }, live: false, seen: 10, heading: .2, source: "visual" },
      radar: { id: "radar", kind: "air", pos: { x: 142, y: 100 }, live: true, seen: 12, number: 7, source: "radar" }
    };
    if (replay) {
      const frame = {
        ...save.history[0], time: 12, ships: Object.values(s.bases),
        flights: Object.values(s.flights).map(g => ({ ...g, pos: g.elements[0]?.pos ?? null, heading: g.elements[0]?.heading ?? 0,
          airborne: g.elements.map(e => ({ ...e, engaged: Boolean(e.engagement) })) })),
        contacts: { us: Object.values(s.intel.us), jp: [] }
      };
      save.history = [frame, { ...frame, time: 13 }];
      s.phase = "end";
      s.time = 13;
      s.results = { winner: "draw", us: 20, jp: 20 };
    }
    fs.writeFileSync(file, v8.serialize(save));
  }
  await server.start();
  return { server, rooms, cookie: await server.login("host") };
}

// Observe the final canvas text, including stroke halos, independently of placement.
function observe() {
  const proto = CanvasRenderingContext2D.prototype;
  const border = proto.strokeRect;
  proto.strokeRect = function (...args) {
    border.apply(this, args);
    if (this.canvas.id === "map" && !window.background) {
      window.background = this.getImageData(0, 0, this.canvas.width, this.canvas.height).data;
    }
  };
  const fill = proto.fillText;
  proto.fillText = function (text, x, y, ...args) {
    if (this.canvas.id === "map" && window.ink) {
      const m = this.measureText(text);
      const { a, d, e, f } = this.getTransform();
      const halo = this.lineWidth / 2;
      const squeeze = args.length ? Math.min(1, args[0] / m.width) : 1;
      window.ink.push({ text, cx: a * x + e, cy: d * y + f, align: this.textAlign,
        x: a * (x - squeeze * m.actualBoundingBoxLeft - halo) + e,
        y: d * (y - m.actualBoundingBoxAscent - halo) + f,
        width: a * (squeeze * (m.actualBoundingBoxLeft + m.actualBoundingBoxRight) + halo * 2),
        height: d * (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent + halo * 2) });
    }
    return fill.call(this, text, x, y, ...args);
  };
}

function instrument(source) {
  return source.replace("function renderMap() {", "$& window.ink = []; window.cards = []; window.background = null;")
    .replace("function paintOperationalMarkers(furniture, symbolMetrics) {", "$& window.furniture = furniture;")
    .replace("function paintCounter(sprite, box, layout) {", "$& window.cards.push(sprite.bounds);")
    .replace("\n  localizePage();", `
  window.zoomTo = target => viewport.zoomWithButton(target / camera.zoom, resetZoom, renderMap);
  window.sample = () => {
    const { x, y, scale } = projection();
    const after = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    for (const l of ink.filter(l => l.text.includes("°"))) {
      l.covered = 0;
      for (let j = Math.floor(l.y); j < l.y + l.height; j++) {
        for (let i = Math.floor(l.x); i < l.x + l.width; i++) {
          const k = 4 * (j * canvas.width + i);
          if ([0, 1, 2].some(c => after[k + c] !== background[k + c])) l.covered++;
        }
      }
    }
    return { x, y, scale, zoom: camera.zoom, selected: [...selection], ink, furniture, cards,
      width: canvas.width, height: canvas.height, hash: MidwayIdentity.definition.sha256,
      marks: sprites.map(({ id, p, bounds, stack }) => ({ id, p, bounds,
        members: stack?.naval ? stack.members.map(member => member.id) : [] })) };
  };
  localizePage();`);
}

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// Invert the azimuthal equidistant projection at the actual margin. This
// checks both the formatted value and its location without using crossing().
function measure(view) {
  const { x, y, scale, ink, cards, furniture, width, height } = view;
  const left = Math.max(0, x), right = Math.min(width, x + 275 * scale);
  const top = Math.max(0, y), bottom = Math.min(height, y + 200 * scale);
  const coordinates = ink.filter(l => l.text.includes("°"));
  const labels = ink.filter(l => !coordinates.includes(l));
  const issues = [];
  const rad = Math.PI / 180, lat = 28.2 * rad;
  for (const [i, l] of coordinates.entries()) {
    const [, degrees, minutes, axis] = /^(\d+)°(?:(\d{2})′)? ([NO])$/.exec(l.text);
    const parallel = axis === "N";
    const east = l.cx > width / 2, south = l.cy > height / 2;
    const dx = l.align === "center" ? 0 : l.align === "right" ? 4 : -4;
    const px = parallel ? l.cx + (east ? 6 : -6) : l.cx + dx;
    function inverse(py) {
      const dx = (px - x) / scale - 137.5, dy = 100 - (py - y) / scale;
      const r = Math.hypot(dx, dy), c = r / 3440.065;
      return parallel ? Math.asin(Math.cos(c) * Math.sin(lat) + dy / r * Math.sin(c) * Math.cos(lat)) / rad :
        177 + 23 / 60 - Math.atan2(dx * Math.sin(c), r * Math.cos(lat) * Math.cos(c) - dy * Math.sin(lat) * Math.sin(c)) / rad;
    }
    const expected = Number(degrees) * 60 + Number(minutes || 0);
    const offsets = parallel ? [3, -12, -16] : [south ? 6 : -14];
    const error = Math.min(...offsets.map(d => Math.abs(inverse(l.cy + d) * 60 - expected)));
    if (error > .01 || !Number.isFinite(error)) issues.push([l.text, "wrong line", error]);
    if (l.x < left || l.y < top || l.x + l.width > right || l.y + l.height > bottom) issues.push([l.text, "clip"]);
    if (l.covered) issues.push([l.text, "painted over", l.covered]);
    for (const [kind, others] of Object.entries({ cards, furniture, text: labels, grid: coordinates.slice(0, i) })) {
      if (others.some(box => overlaps(l, box))) issues.push([l.text, kind]);
    }
  }
  return { coordinates: coordinates.length, issues };
}

test("Midway coordinates clear operational marks and follow the grid through zoom and pan",
  { skip: !process.env.CHROME_BIN }, async t => {
    const { chromium } = require("playwright");
    const { server, rooms, cookie } = await scenes(t);
    const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const errors = [], metrics = [];
    if (output) fs.mkdirSync(output, { recursive: true });
    const files = new Map(["game.js", "interface.js"].map(file => {
      const location = "interface/web/" + file;
      const cwd = path.join(__dirname, "..");
      const source = baseline ? execFileSync("git", ["show", baseline + ":" + location], { cwd, encoding: "utf8" }) :
        fs.readFileSync(path.join(cwd, location), "utf8");
      return ["/pilot/" + file, file === "game.js" ? instrument(source) : source];
    }));
    for (const [width, height] of [[320, 740], [390, 844], [1440, 900]]) {
      const touch = width < 600, near = touch ? 7 : 6;
      const context = await browser.newContext({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
        deviceScaleFactor: touch ? 2 : 1, locale: "es-ES", serviceWorkers: "block" });
      context.setDefaultTimeout(7500);
      await context.addCookies([{ name: cookie.split("=")[0], value: cookie.split("=")[1], url: server.origin }]);
      context.on("weberror", e => errors.push(e.error().message));
      await context.route("**/*", route => {
        const url = new URL(route.request().url());
        if (url.origin !== server.origin) return route.abort();
        const body = files.get(url.pathname);
        return body ? route.fulfill({ contentType: "text/javascript", body }) : route.continue();
      });
      await context.addInitScript(observe);
      const page = await context.newPage();
      const map = page.locator("#map");
      for (const { id, dense, replay } of rooms) {
        const capture = async label => {
          const key = [dense ? "dense" : "zoom", replay ? "replay" : "play", width, label].join("-");
          const view = await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => resolve(window.sample()))));
          metrics.push({ key, ...measure(view), ...view });
          if (output) await map.screenshot({ path: path.join(output, key + ".png") });
          return view;
        };
        await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
        await page.locator("#game-area").waitFor();
        await page.locator("#language").selectOption("es");
        if (replay) {
          await page.locator("#replay-toggle").click();
          await page.locator("#replay-controls").waitFor();
          await page.locator("#replay-view").selectOption(dense ? "all" : "us");
        }
        await page.waitForFunction(() => window.ink?.some(l => l.text === "Midway"));
        await capture("overview");
        const unit = dense ? "hornet" : "yorktown";
        await page.locator('#fleet button[data-key="' + unit + '"]').press("Enter");
        await page.waitForFunction(unit => window.sample().selected[0] === unit, unit);
        // Focusing the fleet list can scroll the map off a narrow screen.
        // Restore it before zoom and drag even when screenshots are disabled.
        await map.scrollIntoViewIfNeeded();
        for (const target of [2.99, 3.01, near - .01, near + .01]) {
          await page.evaluate(target => window.zoomTo(target), target);
          const view = await capture(target.toFixed(2));
          assert(Math.abs(view.zoom - target) < .00001);
          assert.deepEqual(view.selected, [unit]);
          assert(view.marks.some(m => m.bounds && (m.id === unit || m.members.includes(unit))));
          if (!dense && target > near) {
            assert.equal(view.ink.some(l => l.text === "Cubierta 10:15"), Boolean(baseline));
          }
        }
        const start = await page.evaluate(() => window.sample());
        const rect = await map.boundingBox();
        const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
        assert(await map.evaluate((canvas, { x, y }) => document.elementFromPoint(x, y) === canvas, { x, y }),
          `Map must receive the drag at (${x}, ${y}) in the ${width}px ${replay ? "replay" : "game"}`);
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 54, y - 41, { steps: 4 });
        await page.mouse.up();
        const moved = await capture("drag");
        assert(Math.abs(moved.x - start.x - 54) < 1 && Math.abs(moved.y - start.y + 41) < 1);
        assert.deepEqual(moved.selected, [unit]);
        await page.mouse.move(x - 20, y - 20);
        await page.mouse.down({ button: "right" });
        await page.mouse.move(x + 50, y + 30);
        await page.mouse.up({ button: "right" });
        const measured = await capture("measure");
        assert(measured.ink.filter(l => l.text.endsWith(" mn")).length >= 2);
      }
      await context.close();
    }
    if (output) fs.writeFileSync(path.join(output, "coordinates.json"), JSON.stringify({ chrome: browser.version(), metrics }, null, 2));
    assert.deepEqual(errors, []);
    const failures = metrics.filter(m => m.issues.length).map(({ key, issues }) => ({ key, issues }));
    t.diagnostic(failures.length + " of " + metrics.length + " views with collisions, clipping or alignment errors");
    const detail = metrics.find(m => m.key === "zoom-play-320-7.01");
    const overview = metrics.find(m => m.key === "dense-play-390-overview");
    if (baseline) {
      assert(detail.issues.some(([text, kind]) => text === "28° N" && kind === "cards"));
      for (const label of ["28° N", "178° O"]) assert(overview.issues.some(([text]) => text === label));
    } else {
      assert.deepEqual(failures, []);
      for (const view of metrics) {
        assert(view.coordinates > 0, view.key);
        const labels = view.ink.filter(l => l.text.includes("°"));
        assert.equal(new Set(labels.map(l => l.text)).size, labels.length);
      }
      assert(detail.ink.some(l => l.text === "28°15′ N"));
      assert(metrics.some(m => m.ink.some(l => l.text.endsWith(" N") && l.align === "right")));
      assert(overview.ink.some(l => l.text === "28° N"));
      assert(overview.ink.some(l => l.text === "178° O"));
    }
  });
