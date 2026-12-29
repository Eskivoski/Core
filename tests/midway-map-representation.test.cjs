"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { copyMidwayContent, library, localServer, midway, temporary } = require("./scenario-fixture.cjs");

const filename = "map-representation.json";
const scenarioPath = "scenarios/" + midway + "/";
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const range = (from, through, mode) => ({ from, through, mode });
const representation = families => ({ schemaVersion: 1, scenarioId: midway, families });
const synthetic = representation({
  naval: [range(1, 5, "icon"), range(6, 9, "counter")],
  land: [range(1, 5, "counter")],
  air: [range(6, 9, "counter")]
});
const published = representation({
  naval: [range(1, 9, "counter")], land: [range(1, 9, "icon")], air: [range(1, 9, "icon")]
});

test("Map representation loads independently of the exact simulation definition", t => {
  const root = copyMidwayContent(path.join(temporary(t), "library"));
  const file = path.join(root, scenarioPath, filename);
  const load = () => createCatalog({ library: root }).main.current;
  const legacy = load();
  const definition = legacy.format.metadata;
  assert.equal(legacy.scenario.mapRepresentation, undefined);
  assert.doesNotMatch(legacy.clientScript, /mapRepresentation/);

  write(file, synthetic);
  const configured = load();
  assert.deepEqual(configured.format.metadata, definition);
  assert.deepEqual(configured.scenario.mapRepresentation, {
    naval: [...Array(5).fill("icon"), ...Array(4).fill("counter")],
    land: [...Array(5).fill("counter"), ...Array(4).fill("icon")],
    air: [...Array(5).fill("icon"), ...Array(4).fill("counter")]
  });
  assert.match(configured.clientScript, /mapRepresentation/);
  write(file, { ...synthetic, symbolSizes: { icon: 18, counter: 40 } });
  const resized = load();
  assert.deepEqual(resized.format.metadata, definition);
  assert.match(resized.clientScript, /"mapSymbolSizes":\{"icon":18,"counter":40\}/);

  write(file, representation({ naval: [range(6, 9, "counter")] }));
  assert.equal(load().scenario.mapRepresentation.air, undefined);

  for (const [invalid, error] of [
    [{ ...synthetic, schemaVersion: 2 }, /Unsupported map representation schema/],
    [{ ...synthetic, scenarioId: "another-scenario" }, /scenario ID/],
    [null, /Invalid map representation/],
    [{ ...synthetic, symbolSizes: null }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { icon: 0 } }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { counter: "46" } }, /Invalid map symbol/],
    [{ ...synthetic, symbolSizes: { other: 12 } }, /Invalid map symbol/],
    [representation([]), /families/],
    [representation({ "Bad Family": [] }), /family/],
    [representation({ naval: [range(1, 5, "icon"), range(5, 9, "counter")] }), /Overlapping/],
    [representation({ land: [range(1, 9, "tile")] }), /mode/],
    [representation({ air: [range(6, 5, "icon")] }), /endpoints/],
    [representation({ naval: [range(0, 10, "icon")] }), /endpoints/]
  ]) {
    write(file, invalid);
    assert.throws(load, error);
  }
  fs.writeFileSync(file, "{");
  assert.throws(load, SyntaxError);
});

test("A room reopens with only the configured catalog and keeps its replay",
  async t => {
    const server = await localServer(t, { prepare({ root }) {
      const current = copyMidwayContent(path.join(root, "midway"));
      const catalogFile = path.join(root, "catalog.json");
      write(catalogFile, [{ id: midway, launchBase: "./", libraryDir: current }]);
      return { catalogFile };
    } });
    const cookie = await server.login("host");
    const { data: { id } } = await server.request("/pilot/api/partidas", cookie,
      { scenarioId: midway, mode: "ai", side: "us", speed: 4 }, 201);
    const api = "/pilot/api/partida/" + id;
    const state = () => server.request(api + "/estado", cookie).then(r => r.data);
    const config = () => server.request(api + "/midway-configuration.js", cookie).then(r => r.data);
    const order = async cmd => {
      const { epoch, revision } = await state();
      return server.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() });
    };
    const initial = await state();
    const expected = createCatalog({ library }).main.current.format.metadata;
    assert.deepEqual(initial.scenario, expected.scenario);
    assert.deepEqual(initial.definition, expected.definition);
    assert.doesNotMatch(await config(), /mapRepresentation/);
    await order({ kind: "ready" });
    await server.stop();

    const savedFile = path.join(server.saves, id + ".bin");
    const saved = v8.deserialize(fs.readFileSync(savedFile));
    saved.state.time = 419.75;
    fs.writeFileSync(savedFile, v8.serialize(saved));
    const bytes = fs.readFileSync(savedFile);
    write(path.join(server.root, "midway", scenarioPath, filename), published);
    await server.start();
    assert.deepEqual((await state()).definition, initial.definition);
    assert.deepEqual(fs.readFileSync(savedFile), bytes);
    assert.match(await config(), /"mapRepresentation":\{"naval":\["counter"/);
    await order({ kind: "pause", paused: true });
    for (let retry = 0; retry < 80 && (await state()).game.phase !== "end"; retry++) await delay(50);

    const replay = () => server.request(api + "/repeticion", cookie).then(r => r.data);
    const finished = await replay();
    assert.deepEqual(finished.definition, initial.definition);
    assert.ok(finished.frames.length > 1);
    await server.start();
    assert.deepEqual(await replay(), finished);
  });
