"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, midway, temporary, copyMidwayContent, localServer } = require("./scenario-fixture.cjs");

const air = "battle-of-britain-1940";
const theme = "scenarios/" + midway + "/colors.json";
const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const options = { skip: !fs.existsSync(path.join(library, theme)) };
const config = context => JSON.parse(context.clientScript.slice("const MidwayUnitConfiguration = ".length, -2));

function example(t) {
  const root = copyMidwayContent(temporary(t));
  const load = () => createCatalog({ library: root }).main.current;
  function edit(file, change) {
    const target = path.join(root, file);
    const data = read(target);
    change(data);
    fs.writeFileSync(target, JSON.stringify(data));
  }
  return { root, load, edit };
}

test("Unit and scenario colors preserve the published simulation fingerprints", options, () => {
  const current = createCatalog({ library }).main.current;
  const britain = createCatalog({ library, singleId: air }, { enableHistoricalPilot: true }).main.current;
  if (current.scenario.manifest.version === 4) {
    assert.equal(current.format.metadata.definition.sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
  }
  assert.equal(britain.format.metadata.definition.sha256, "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75");
  const units = new Map(fs.globSync("units/*/*.json", { cwd: library }).map(file => {
    const model = read(path.join(library, file));
    return [model.id, model.colors];
  }));
  for (const { scenario } of [current, britain]) {
    for (const { typeId, profile } of scenario.counters.values()) {
      const { face, ink } = units.get(typeId);
      assert.deepEqual({ face: profile.face, ink: profile.ink }, { face, ink });
      assert.ok(!Object.hasOwn(scenario.units[typeId], "colors"));
    }
  }
});

test("Changing one model affects both of its affiliations and no sibling or hidden contact", options, t => {
  const { load, edit } = example(t);
  const original = load();
  const colors = { face: "#011223", ink: "#123456", map: "#010203", panel: "#abcdef" };
  edit("units/air/wildcat.json", unit => { unit.colors = colors; });
  edit("units/naval/akagi.json", unit => { unit.colors.face = "#987654"; });
  const changed = load();
  for (const id of ["yorktown-wildcat-1", "midway-wildcat-1"]) {
    assert.deepEqual(changed.scenario.counters.get(id).profile,
      { id: "us-naval-air", face: colors.face, ink: colors.ink });
  }
  for (const [id, counter] of original.scenario.counters) {
    if (counter.key !== "wildcat" && id !== "akagi") assert.deepEqual(changed.scenario.counters.get(id), counter);
  }
  assert.equal(changed.scenario.counters.get("akagi").profile.face, "#987654");
  assert.deepEqual(config(changed).unitColors.wildcat, { map: colors.map, panel: colors.panel });
  assert.deepEqual(config(changed).surfacePalettes, config(original).surfacePalettes);
  assert.ok(!changed.clientScript.includes("#987654"));
});

test("Scenario palettes change independently of the save definition", options, t => {
  const { load, edit } = example(t);
  const original = load();
  edit(theme, data => {
    data.ui.bg = "#203040";
    data.standard.ocean = "#010203";
    data.strong.reef.fill = "#abc";
    data.canvas.radar = "#abc8";
    data.counterPalettes = {
      usAir: { face: "#102e48", ink: "#f0f5f2" },
      jpAir: { face: "#123d38", ink: "#f0f5f2" },
      surface: { face: "#f2ecdc", ink: "#193446" }
    };
  });
  const changed = load();
  assert.deepEqual(changed.format.metadata, original.format.metadata);
  const { colors } = config(changed);
  assert.equal(colors.ui.bg, "#203040");
  assert.equal(colors.standard.ocean, "#010203");
  assert.equal(colors.strong.reef.fill, "#abc");
  assert.equal(colors.canvas.radar, "#abc8");
  assert.equal(colors.counterPalettes.jpAir.face, "#123d38");
});

test("Missing palettes, foreign scenario IDs and CSS expressions are rejected before serving", options, t => {
  const { root, load, edit } = example(t);
  const file = path.join(root, theme);
  const bytes = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert.throws(load, /Missing scenario colors/);
  for (const change of [
    data => { data.scenarioId = air; },
    data => { delete data.strong.land.stroke; },
    data => { data.ui.bg = "red;display:none"; },
    data => { data.canvas.radar = "rgba(256,0,0,.1)"; },
    data => { data.ui.extra = "#fff"; }
  ]) {
    fs.writeFileSync(file, bytes);
    edit(theme, change);
    assert.throws(load, /color/i);
  }
  fs.writeFileSync(file, bytes);
  edit("units/air/wildcat.json", unit => { unit.colors.map = "url(a)"; });
  assert.throws(load, /map color/);
  edit("units/air/wildcat.json", unit => { delete unit.colors; });
  assert.throws(load, /face color/);
});

test("Chrome paints model colors and both chart palettes from a private Library",
  { skip: options.skip || !process.env.CHROME_BIN }, async t => {
    const { root, edit } = example(t);
    edit(theme, data => {
      data.ui.bg = "#203040";
      data.standard.ocean = "#010203";
      data.strong.ocean = "#050607";
      data.counterPalettes = {
        usAir: { face: "#102e48", ink: "#f0f5f2" },
        jpAir: { face: "#123d38", ink: "#f0f5f2" },
        surface: { face: "#801234", ink: "#fedeab" }
      };
    });
    edit("units/naval/yorktown.json", unit => {
      unit.colors = { face: "#010203", ink: "#ffffff", map: "#391235", panel: "#abcdef" };
    });
    const server = await localServer(t, { prepare({ root: dir }) {
      const catalogFile = path.join(dir, "catalog.json");
      fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: root }]));
      return { catalogFile };
    } });
    const host = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", host,
      { scenarioId: midway, mode: "ai", side: "us", speed: 1 }, 201);
    const browser = await require("playwright").chromium.launch({ executablePath: process.env.CHROME_BIN });
    t.after(() => browser.close());
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const [name, value] = host.split("=");
    await page.context().addCookies([{ name, value, url: server.origin }]);
    await page.goto(server.origin + "/pilot/partida/" + id + "?scenarioId=" + midway);
    await page.locator("#game-area").waitFor();
    const card = page.locator('.base-button[data-key="yorktown"] .unit-counter');
    await card.waitFor({ state: "attached" });
    assert.deepEqual(await card.evaluate(node => {
      const css = getComputedStyle(node);
      return ["--bg", "--unit-color", "--counter-face", "--counter-ink"].map(key => css.getPropertyValue(key).trim());
    }), ["#203040", "#abcdef", "#801234", "#fedeab"]);
    const pixels = () => page.locator("#map").evaluate(canvas => {
      const { width, height } = canvas;
      const { data } = canvas.getContext("2d").getImageData(0, 0, width, height);
      const counts = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const rgb = data[i] * 65536 + data[i + 1] * 256 + data[i + 2];
        if (rgb === 0x010203) counts[0]++;
        if (rgb === 0x050607) counts[1]++;
        if (rgb === 0x391235) counts[2]++;
      }
      return counts;
    });
    const [ocean, contrast, ship] = await pixels();
    assert.ok(ocean > 10000 && !contrast && ship > 0, JSON.stringify({ ocean, contrast, ship }));
    await page.locator("#map-contrast").click();
    const [normal, strong] = await pixels();
    assert.ok(!normal && strong > 10000);
  });
