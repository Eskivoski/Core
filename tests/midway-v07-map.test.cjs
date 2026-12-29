"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { createMapPreview, createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { serverOperations, replayPayload } = require("../scripts/measure-midway-rooms.cjs");
const { library, midway, temporary, copyMidwayContent } = require("./scenario-fixture.cjs");

const catalog = createCatalog({ library });
const e01 = catalog.main.current;
const preview = createMapPreview(library);
const M = preview.engine;
const anchor = { x: 192.5, y: 140 };
const ops = serverOperations();
const command = ops.mapAction(() => preview);

test("canvas clicks survive anchored zoom, pan and server course commands at all corners and the anchor",
  { skip: !process.env.CHROME_BIN }, async t => {
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1100, height: 850 } });
    await page.setContent('<canvas width="826" height="604"></canvas>');
    const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8").replaceAll("\r\n", "\n");
    const engine = read("engine/modules/aeronaval/midway-engine.js")
      .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
    await page.addScriptTag({ content: [preview.clientScript, engine, read("engine/modules/aeronaval/flight-operations.js"),
      read("interface/web/engine.js"), read("interface/web/v07/camera.js").replaceAll("export ", "")].join("\n") });
    const info = await page.evaluate(() => {
      const canvas = document.querySelector("canvas");
      const view = createCamera(canvas);
      view.resize(Midway.MAP);
      window.view = view;
      canvas.onclick = event => { window.pick = view.projection().from(view.cursor(event)); };
      canvas.onwheel = event => view.zoomAt(2, view.cursor(event));
      return [Midway.MAP, Midway.PATROL_RADIUS, typeof Midway.start];
    });
    assert.deepEqual(info, [M.MAP, M.PATROL_RADIUS, "undefined"]);
    const state = M.create();
    M.start(state);
    function check(p, expected) {
      assert.ok(M.distance(p, expected) < 1e-9);
      const cmd = { kind: "course", ids: ["hornet"], route: [p] };
      assert.equal(command({ state }, "us", cmd), true);
      assert.deepEqual(state.bases.hornet.route, [p]);
    }
    const targets = [{ x: 0, y: 0 }, { x: 385, y: 0 }, { x: 0, y: 280 }, { x: 385, y: 280 }, anchor];
    for (const target of targets) {
      const { x, y } = await page.evaluate(p => {
        view.reset();
        window.fit = view.projection().scale;
        const pixel = view.projection().to(p);
        const rect = document.querySelector("canvas").getBoundingClientRect();
        return { x: pixel.x + rect.left, y: pixel.y + rect.top };
      }, target);
      await page.mouse.move(x, y);
      await page.evaluate(({ x, y }) => document.querySelector("canvas").dispatchEvent(
        new PointerEvent("click", { clientX: x, clientY: y })), { x, y });
      check(await page.evaluate(() => window.pick), target);
      await page.mouse.wheel(0, -120);
      await page.waitForFunction(() => view.projection().scale > fit);
      const dx = target.x ? 4 : -4, dy = target.y ? 5 : -5;
      await page.evaluate(({ dx, dy }) => {
        view.pan(dx, dy);
        window.pick = null;
      }, { dx, dy });
      await page.evaluate(({ x, y }) => document.querySelector("canvas").dispatchEvent(
        new PointerEvent("click", { clientX: x, clientY: y })), { x: x + dx, y: y + dy });
      check(await page.evaluate(() => window.pick), target);
    }
    // Fractional CSS transforms introduce sub-pixel rounding at exact edges.
    for (const width of [697, 214]) {
      const picks = await page.evaluate(({ targets, width }) => {
        const canvas = document.querySelector("canvas");
        canvas.width = width;
        canvas.height = width === 697 ? 753 : 275;
        canvas.style.cssText = "transform-origin:top left;transform:translate(89.125px,13.375px) scale(.83)";
        view.reset();
        view.resize(Midway.MAP);
        const rect = canvas.getBoundingClientRect();
        canvas.onpointerup = canvas.onclick;
        return targets.map(p => {
          const pixel = view.projection().to(p);
          canvas.dispatchEvent(new PointerEvent("pointerup", {
            clientX: rect.left + pixel.x * rect.width / canvas.width,
            clientY: rect.top + pixel.y * rect.height / canvas.height
          }));
          return window.pick;
        });
      }, { targets: [...targets, { x: -0.000001, y: 100 }], width });
      targets.forEach((p, i) => check(picks[i], p));
      assert.equal(command({ state }, "us", { kind: "course", ids: ["hornet"], route: [picks.at(-1)] }), false);
    }
  });

test("only the offline preview loads the 6/5 map and resolved deployment", () => {
  const { manifest, map, units, balance, colors, deployment } = preview.scenario;
  assert.equal(manifest.version, 6);
  assert.equal(manifest.rulesVersion, 5);
  assert.equal(preview.definition.sha256, "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2");
  assert.equal(catalog.definitionInfo(preview.definition.sha256), undefined);
  assert.throws(() => createSimulation(preview.scenario), /Unsupported ruleset or version/);
  assert.equal(preview.restore, undefined);
  assert.equal(preview.format, undefined);
  assert.throws(() => { preview.scenario.deployment.surface[0].start.range++; }, TypeError);
  assert.throws(() => { M.ZONES.us.inner++; }, TypeError);
  assert.deepEqual(M.MAP, { width: 385, height: 280 });
  assert.deepEqual(map.anchor, anchor);
  assert.deepEqual(M.ZONES, {
    jp: { axis: Math.PI, half: Math.PI / 4, inner: 91, outer: 161 },
    us: { axis: 0, half: Math.PI / 4, inner: 91, outer: 161 }
  });
  assert.deepEqual(map.chart, e01.scenario.map.chart);
  assert.deepEqual(colors, e01.scenario.colors);
  const { flightProfiles, surface, ...sharedBalance } = balance;
  const { carrierCapacity, carrierCapacityUnit, ...sharedSurface } = surface;
  assert.equal(carrierCapacityUnit, "aircraft");
  assert.equal(Object.keys(carrierCapacity).length, 7);
  assert.deepEqual({ ...sharedBalance, surface: { ...sharedSurface,
    carrierCapacity: e01.scenario.balance.surface.carrierCapacity } }, e01.scenario.balance);
  assert.equal(Object.keys(flightProfiles).length, 16);
  assert.deepEqual(units, e01.scenario.units);
  assert.equal(M.RADAR, e01.engine.RADAR);
  assert.equal(M.TYPES.pby.fuel, 700);
  assert.equal(e01.engine.TYPES.pby.fuel, 360);
  assert.equal(deployment.groups.length, 57);
  assert.equal(deployment.groups.reduce((n, g) => n + g.count, 0), 566);
  assert.doesNotMatch(preview.clientScript, /aiFormations|stationLane|jp-divided|openingSearch/);
});

test("preview rejects mixed revisions, misplaced ships, malformed plans and invalid openings before play", t => {
  const root = copyMidwayContent(temporary(t));
  const folder = path.join("scenarios", midway, "v07");
  fs.cpSync(path.join(library, folder), path.join(root, folder), { recursive: true });
  function rejected(file, edits, message) {
    const target = path.join(root, folder, file);
    const original = fs.readFileSync(target, "utf8");
    for (const edit of edits) {
      const data = JSON.parse(original);
      edit(data);
      fs.writeFileSync(target, JSON.stringify(data));
      assert.throws(() => createMapPreview(root), message);
    }
    fs.writeFileSync(target, original);
  }
  rejected("scenario.json", [
    m => { m.version = 5; m.rulesVersion = 4; },
    m => { m.version = 4; m.rulesVersion = 3; },
    m => { m.deployment.file = "deployment/units.json"; }
  ], /preview identity/);
  rejected("map.json", [m => m.anchor.y++, m => m.zones.jp.outer++, m => m.zones.us.axisDegrees++], /preview/);
  const ship = (d, id) => d.surface.find(b => b.id === id);
  rejected("deployment/units.json", [
    d => { ship(d, "akagi").start.range = 90.999999; },
    d => { ship(d, "yorktown").start.range = 161.000001; },
    d => { ship(d, "tone").demo.range = 90.999999; },
    d => { ship(d, "hornet").start.fraction = 1.000001; },
    d => ship(d, "midway").fixed.x++,
    d => d.aiFormations.jp[1].lanes.pop(),
    d => { delete d.groups.find(g => g.openingPatrol).openingPatrol; },
    d => { delete d.groups.find(g => g.openingSearch).openingSearch; },
    d => { d.groups.find(g => g.openingSearch).firstLaunchAt = 29; },
    d => { d.groups.find(g => g.openingSearch).openingSearch.range = 82; },
    d => { d.groups.find(g => g.openingPatrol).openingPatrol.fraction = -0.01; }
  ], /deployment sector|map anchor|AI formations|opening/);
  rejected("deployment/units.json", [
    d => { delete d.groups[0].draftName; },
    d => { d.groups[0].draftName.section = 0; },
    d => { d.groups[0].draftName.qualifier = "unknown"; }
  ], /historical air group name/);
});

test("the server accepts each sector boundary, rejects all adjacent exteriors and restores the original setup", () => {
  const state = M.create();
  const room = { state, ready: {} };
  for (const [side, id] of [["jp", "akagi"], ["us", "yorktown"]]) {
    const initial = state.bases[id].pos;
    const deploy = pos => command(room, side, { kind: "deploy", id, pos });
    for (const fraction of [0, 1]) {
      for (const range of [91, 161]) assert.ok(deploy(M.sectorPoint(side, fraction, range)));
    }
    const last = state.bases[id].pos;
    for (const [fraction, range] of [[.5, 90.999999], [.5, 161.000001], [-.000001, 120], [1.000001, 120]]) {
      assert.equal(deploy(M.sectorPoint(side, fraction, range)), false);
      assert.deepEqual(state.bases[id].pos, last);
    }
    assert.ok(command(room, side, { kind: "restoreDeployment" }));
    assert.deepEqual(state.bases[id].pos, initial);
  }
  assert.ok(command(room, "us", { kind: "patrolSetup", id: "midway-pby-1", field: "bearing", pos: { x: 192.5, y: 0 } }));
  assert.ok(command(room, "us", { kind: "patrolSetup", id: "midway-pby-1", field: "heading", pos: { x: 192.5, y: 0 } }));
  const { pos, aim } = M.patrolStart(state.flights["midway-pby-1"]);
  assert.deepEqual(pos, { x: 192.5, y: 115.5 });
  assert.deepEqual(aim, { x: 192.5, y: 0 });
});

test("demo uses four explicit positions, also for the computer, and PvP does not reposition either fleet", () => {
  const demo = { akagi: [.7, 98], kaga: [.6, 100.8], tone: [.85, 91], yorktown: [.3, 102.2] };
  for (const human of ["us", "jp"]) {
    const state = M.create({ human, computerSide: M.other(human), demo: true });
    const seed = state.randomState;
    assert.equal(Object.keys(state.bases).length, 5);
    assert.deepEqual(state.bases.midway.pos, anchor);
    for (const [id, [fraction, range]] of Object.entries(demo)) {
      const ship = state.bases[id];
      assert.deepEqual(ship.pos, M.sectorPoint(ship.side, fraction, range));
      assert.ok(M.inZone(ship.side, ship.pos));
    }
    const before = Object.values(state.bases).map(b => b.pos);
    assert.ok(M.restoreDeployment(state));
    assert.ok(M.start(state));
    assert.deepEqual(Object.values(state.bases).map(b => b.pos), before);
    assert.equal(state.randomState, seed);
  }
  const state = M.create();
  const start = structuredClone(state.bases);
  const seed = state.randomState;
  assert.ok(M.start(state));
  assert.deepEqual(state.bases, start);
  assert.equal(state.randomState, seed);
});

test("stored NM points survive reload, including the E01 server replay and offline preview state", () => {
  assert.equal(e01.format.metadata.definition.sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
  assert.deepEqual(e01.engine.MAP, { width: 275, height: 200 });
  for (const context of [e01, preview]) {
    const { engine } = context;
    const center = context === e01 ? { x: 137.5, y: 100 } : anchor;
    const state = engine.create({ human: "us" });
    const pos = engine.sectorPoint("us", .436, context === e01 ? 99.123 : 147.123);
    const route = [center, { x: engine.MAP.width, y: engine.MAP.height }];
    assert.ok(engine.deploy(state, state.bases.hornet, pos));
    assert.ok(engine.start(state));
    assert.ok(engine.setCourses(state, "us", ["hornet"], route));
    const { rng, ...saved } = state;
    if (context === preview) {
      // Only a state round trip in memory. Never produce a candidate room file.
      const copy = v8.deserialize(v8.serialize(saved));
      const fresh = createMapPreview(library);
      fresh.engine.attachRandom(copy);
      assert.deepEqual(copy.bases.hornet.pos, pos);
      assert.deepEqual(copy.bases.hornet.route, route);
      assert.deepEqual(copy.bases.midway.pos, center);
      assert.deepEqual(copy.flights["midway-pby-1"].elements, state.flights["midway-pby-1"].elements);
      continue;
    }
    const room = { ...context.format.metadata, state: saved, history: [], id: "1".repeat(24),
      mode: "pvp", hostSide: "us", seats: { us: {} }, activeAt: 1 };
    ops.capture(catalog.context)(room);
    const copy = v8.deserialize(v8.serialize(room));
    catalog.recover(copy, copy.id);
    assert.deepEqual(copy.state.bases.hornet.pos, pos);
    assert.deepEqual(copy.state.bases.hornet.route, route);
    const { ships } = replayPayload(ops, catalog, copy).frames[0];
    assert.deepEqual(ships.find(b => b.id === "midway").pos, center);
    assert.deepEqual(ships.find(b => b.id === "hornet").route, route);
    assert.deepEqual(ships.find(b => b.id === "hornet").pos, pos);
  }
});
