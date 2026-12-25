"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../interface/web/interface.js"), "utf8");
const { createMapViewport, mapScaleBar, midwayVisualGroups, hoverContacts } =
  vm.runInNewContext(source + "\nEskivoskiInterface");

const ship = (id, x, side = "us", y = 0) => ({ id, side, pos: { x, y }, hp: 100, route: [] });
const frame = ships => ({ ships, flights: [], contacts: { us: [], jp: [] } });

test("Hover neighborhoods use visible reports of one family and never return underlying units", () => {
  const report = (id, x, percent) => ({ id, enemy: "jp", contactKind: "naval", bounds: {}, p: { x, y: 1 },
    symbol: { name: "Vessel", percent }, unit: { name: "Hidden carrier" } });
  const a = report("a", 0, 31), b = report("b", 44, 80), c = report("c", 88, 14), d = report("d", 132, 90);
  const markers = [d, a, b, c, { ...report("unpainted", 30, 50), bounds: null },
    { ...report("air", 40, 100), contactKind: "air" }, { ...report("us", 43, 82), enemy: "us" }];
  const group = (target, width) => Array.from(hoverContacts(markers, target, { width }));
  assert.deepEqual(group(a, 100), [b.symbol, a.symbol, c.symbol]);
  assert.deepEqual(group(d, 100), [d.symbol]);
  assert.deepEqual(group(a, 90), [a.symbol]);
});
const zoomOut = (viewport, redraw) => viewport.zoomByStep(-1, () => {
  viewport.reset();
  redraw();
}, redraw);

// Derive the comparison from the same API MAPA can use, without a canvas renderer.
function compareZooms(state, width, height, perspective, dimensions) {
  const view = createMapViewport({ width, height }, dimensions);
  const levels = [];
  function sample() {
    const projection = view.projection();
    const scaleBar = mapScaleBar(projection);
    const groups = midwayVisualGroups(state, { perspective, projection, width, height, scaleBar });
    const ids = groups.flatMap(({ memberIds }) => memberIds);
    assert.equal(new Set(ids).size, ids.length);
    assert.ok(groups.every(group => group.side === perspective));
    return { level: view.zoomLevel(), zoom: view.camera.zoom, bar: scaleBar.miles,
      radius: scaleBar.miles * 0.45, groups };
  }
  levels.push(sample());
  for (let i = 1; i < 9; i++) view.zoomByStep(1, () => view.reset(), () => levels.push(sample()));
  assert.deepEqual(levels.map(({ level }) => level), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  for (let i = 7; i >= 0; i--) zoomOut(view, () => assert.deepEqual(sample(), levels[i]));
  assert.equal(view.zoomLevel(), 1);
  return levels;
}

test("Visual groups choose the densest free neighborhood and break ties by instance ID", () => {
  const ships = [ship("A", -80), ship("B", -40), ship("C", 0), ship("D", 38), ship("E", 76)];
  const options = { perspective: "us", projection: { scale: 1, to: p => ({ x: p.x + 120, y: p.y }) },
    width: 240, height: 100, scaleBar: { miles: 100, width: 100 } };
  const expected = [
    { side: "us", family: "naval", centerId: "B", memberIds: ["A", "B", "C"] },
    { side: "us", family: "naval", centerId: "D", memberIds: ["D", "E"] }
  ];
  for (const units of [ships, ships.toReversed()]) {
    const groups = midwayVisualGroups(frame(units), options);
    assert.deepEqual(structuredClone(groups), expected);
  }

  const boundary = frame([ship("A", 0), ship("B", 45), ship("C", 45.01, "us", 46)]);
  assert.deepEqual(structuredClone(midwayVisualGroups(boundary, options)).map(g => g.memberIds), [["A", "B"], ["C"]]);
  assert.equal(midwayVisualGroups(boundary, { ...options, radiusPercent: 44 }).length, 3);
  assert.throws(() => midwayVisualGroups(boundary, { ...options, radiusPercent: -1 }), /Invalid group radius/);

  const alreadyRepresented = new Set(["B", "C"]);
  assert.deepEqual(structuredClone(midwayVisualGroups(frame(ships), { ...options, representedIds: alreadyRepresented }))
    .map(g => g.memberIds), [["D", "E"], ["A"]]);
  assert.deepEqual([...alreadyRepresented], ["B", "C"]);
});

test("The active perspective excludes offscreen units, hidden contacts and repeat IDs", () => {
  const state = frame([
    ship("US", 10), ship("US", 10), ship("JP", 10, "jp"), ship("Edge", 100), ship("Outside", -1),
    { ...ship("Sunk", 12), hp: 0 }, { ...ship("Island", 12), island: true }
  ]);
  state.flights.push(
    { id: "Air", side: "us", state: "air", pos: { x: 10, y: 0 } },
    { id: "Ground", side: "us", state: "ready", pos: { x: 10, y: 0 } }
  );
  state.contacts.jp.push({ id: "Hidden", kind: "naval", pos: { x: 10, y: 0 } });
  state.contacts.us.push({ id: "Reported", kind: "air", pos: { x: 10, y: 0 } });
  const options = { projection: { scale: 1, to: p => p }, width: 100, height: 100 };
  for (const [perspective, expected] of [["us", ["Air", "US"]], ["jp", ["JP"]], ["all", ["JP", "Air", "US"]]]) {
    assert.deepEqual(Array.from(midwayVisualGroups(state, { ...options, perspective }), g => g.memberIds[0]), expected);
  }
  assert.equal(midwayVisualGroups(state, options).length, 0);
});

test("Two perspectives retrace all nine levels on desktop and a narrow map", () => {
  const dimensions = { width: 540, height: 480 };
  const makeSide = (side, positions) => positions.map((x, i) => ship(side.toUpperCase() + (i + 1), 270 + x, side, 240));
  const state = frame([...makeSide("us", [-42, -26, -8, 8, 27, 44]), ...makeSide("jp", [-36, -21, 0, 20, 35])]);
  state.operationalGroups = [{ side: "us", memberIds: ["US1", "US2"] }];
  state.taskForces = [{ side: "jp", memberIds: ["JP1", "JP2"], route: [{ x: 300, y: 225 }] }];
  state.ships[0].route.push({ x: 258, y: 244 });
  const before = structuredClone(state);
  const table = [];
  for (const [width, height] of [[697, 678], [374, 281]]) {
    for (const perspective of ["us", "jp"]) {
      const levels = compareZooms(state, width, height, perspective, dimensions);
      assert.ok(levels[0].groups.some(g => g.memberIds.length > 1));
      assert.ok(levels.at(-1).groups.every(g => g.memberIds.length === 1));
      table.push({ width, height, perspective, levels });
    }
  }
  assert.deepEqual(state, before);
  if (process.env.VISUAL_GROUPS_OUTPUT) fs.writeFileSync(process.env.VISUAL_GROUPS_OUTPUT, JSON.stringify(table, null, 2));
});

test("Plotted aircraft use the configured radius and count neither hidden flights nor sightings", () => {
  const state = frame([ship("Carrier", 55)]);
  state.contacts.us.push({ id: "Sighting", kind: "air", pos: { x: 55, y: 1 } });
  const point = (id, x, side = "us") => ({ unit: { id, side }, position: { x, y: 1 } });
  const options = { perspective: "us", projection: { scale: 1, to: p => p },
    width: 110, height: 100, scaleBar: { miles: 100, width: 100 },
    airMarkers: [point("A", 10), point("B", 55), point("C", 100), point("Offscreen", 111), point("Enemy", 55, "jp")] };
  for (const [radiusPercent, expected] of [[45, [["A", "B", "C"]]], [44, [["A"], ["B"], ["C"]]]]) {
    const groups = midwayVisualGroups(state, { ...options, radiusPercent }).filter(group => group.family === "air");
    assert.deepEqual(structuredClone(groups).map(g => g.memberIds), expected);
    if (radiusPercent === 45) assert.equal(groups[0].centerId, "B");
  }
});
