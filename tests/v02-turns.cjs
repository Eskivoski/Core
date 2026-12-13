"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { deserialize } = require("node:v8");
const { fixture, current, previous, air, circuit, hashes, roots, pin, home, read, write, same, zoom } =
  require("./v02-fixture.cjs");

// An otherwise valid release with the same manifest identity. Reopening
// by scenario name or version alone would silently change the rules.
function changed(root, { libraryDir, id }) {
  const next = path.join(root, "next");
  const scenario = "scenarios/" + id;
  for (const dir of ["units", scenario]) {
    fs.cpSync(path.join(libraryDir, dir), path.join(next, dir), { recursive: true });
  }
  const file = path.join(next, scenario, id === air ? "deployment/balance.json" : "objectives.json");
  const data = read(file);
  if (id === air) data.pointsPerRound++;
  else data.route.reverse();
  write(file, data);
  return next;
}

const move = (actor, target) => ({ actor, order: target ? { action: "advance", target } : { action: "circle" } });
const commit = (actor, sectorId) => ({ actor, order: {
  action: "commit", unitId: actor === "lw" ? "lw-kg76" : "raf-504", sectorId
} });
const circuitOrders = [move("luna", "nube"), move("sol"), move("luna", "arco"), move("sol", "nube")];
const airOrders = [
  commit("lw", "london"), commit("raf", "london"), commit("lw", "kent"), commit("raf", "london"),
  commit("lw", "london"), commit("raf", "kent"), commit("lw", "kent"), commit("raf", "kent")
];
function publicLog(id, orders) {
  if (id === circuit) return orders;
  const rows = [];
  for (let i = 0; i + 1 < orders.length; i += 2) {
    const { sectorId: lw } = orders[i].order;
    const { sectorId: raf } = orders[i + 1].order;
    rows.push({ round: rows.length + 1, winner: raf === lw ? "raf" : "lw",
      lw: { unitId: "lw-kg76", sectorId: lw, designation: "KG 76" },
      raf: { unitId: "raf-504", sectorId: raf, designation: "504 Sqn" } });
  }
  return rows;
}

for (const [label, serverFile, scenarioId, libraryDir] of [
  ["previous circuit", previous, circuit, roots.previousCircuit],
  ["current circuit", current, circuit, roots.circuit],
  ["historical air", current, air, roots.current]
]) test("V02 " + label + " recovers private turns and the public log for both participants", async t => {
  const historical = scenarioId === air;
  pin(libraryDir, hashes[scenarioId], scenarioId);
  const launchBase = historical ? "britain/" : "circuit/";
  const base = "/pilot/" + launchBase;
  const query = "?scenarioId=" + scenarioId;
  const route = { id: scenarioId, launchBase, libraryDir };
  const entries = [home(serverFile === current ? roots.current : roots.m04), route];
  const p = await fixture(t, entries, { serverFile });
  const alternate = { ...route, libraryDir: changed(p.root, route) };
  const missing = [home(roots.current), alternate];
  const restored = [home(roots.current), { ...alternate, previousLibraries: [historical ? roots.current : roots.circuit] }];
  const host = await p.login("host");
  const guest = await p.login("one");
  const outsider = await p.login("other");
  const cookies = historical ? { raf: host, lw: guest } : { luna: host, sol: guest };
  const pathFor = (id, op) => base + "api/partida/" + id + "/" + op + query;
  const open = async (id, cookie, status) => (await p.request(pathFor(id, "estado"), cookie, undefined, status)).data;
  const trials = [];

  async function observe(id, orders) {
    const views = {};
    for (const [seat, cookie] of Object.entries(cookies)) {
      const { epoch, ...view } = await open(id, cookie);
      assert.equal(view.seat, seat);
      assert.equal(view.roomId, id);
      assert.equal(view.scenario.id, scenarioId);
      assert.equal(view.definition.sha256, hashes[scenarioId]);
      assert.equal(view.saveVersion, 1);
      assert.equal(view.historyVersion, 1);
      assert.equal(view.revision, orders.filter(event => event.actor === seat).length);
      assert.doesNotMatch(JSON.stringify(view), /supabase:|"players"|"seats"|"secret"|"pending"|"resolved"|"frames"/);
      const { game } = view;
      same(game.history, publicLog(scenarioId, orders), "Unexpected public log for " + seat);
      if (historical) {
        assert.ok(game.units.length && game.units.every(unit => unit.side === seat));
        assert.ok(game.bases.length && game.bases.every(unit => unit.side === seat));
        assert.ok(game.actions.every(action => game.units.some(unit => unit.id === action.unitId)));
        if (game.phase === "finished") assert.equal(game.winner, "draw");
      } else {
        assert.deepEqual(game.aircraft.find(unit => unit.id !== seat).actions, []);
        if (game.phase === "finished") assert.equal(game.result.winner, "luna");
      }
      assert.equal(game.phase, orders.length === (historical ? 8 : 4) ? "finished" : "play");
      // Neither turn-based adapter offers a Midway replay.
      await p.request(pathFor(id, "repeticion"), cookie, undefined, 404);
      views[seat] = view;
    }
    await open(id, outsider, 403);
    return views;
  }

  async function produce(sequence) {
    const { data: { id } } = await p.request(base + "api/partidas" + query, host, { scenarioId, mode: "local" }, 201);
    const relative = path.join(historical ? "historical-air" : "circuit", id + ".bin");
    const file = path.join(p.saves, relative);
    const orders = [];
    for (const event of sequence) {
      const cookie = cookies[event.actor];
      const { epoch, revision } = await open(id, cookie);
      await p.request(pathFor(id, "orden"), cookie, { epoch, revision, order: event.order });
      orders.push(event);
      if (orders.length !== 3 && orders.length !== sequence.length) continue;
      const saved = p.preserve(file);
      const raw = deserialize(fs.readFileSync(saved.source));
      same(raw.history, orders, "Private order sequence changed");
      if (historical && orders.length === 3) assert.equal(raw.state.pending.sectorId, event.order.sectorId);
      const baseline = await observe(id, orders);
      assert.ok(fs.readFileSync(file).equals(fs.readFileSync(saved.source)));
      trials.push({ saved, relative, id, orders: orders.slice(), baseline });
    }
  }

  await produce(historical ? airOrders : circuitOrders);
  if (historical) await produce([...airOrders.slice(0, 2), commit("lw", "london")]);
  await p.stop();

  // An unsupported catalog and nested storage must never be reported as
  // a successful pilot check by the standard root-only inventory.
  const scan = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
    require.resolve("../scripts/check-scenario-revisions.cjs"), path.join(p.root, "catalog.json"), p.saves],
  { encoding: "utf8" });
  assert.equal(scan.status, 1);
  const report = JSON.parse(scan.stdout);
  assert.deepEqual(report.rooms, []);
  assert.ok(report.errors.includes("invalid-roots") && report.errors.includes("no-saves"));

  const waiting = [];
  for (const { id, saved, relative, orders, baseline } of trials) {
    const checkMissing = await p.boot(saved, relative, missing);
    for (const cookie of Object.values(cookies)) {
      assert.deepEqual(await open(id, cookie, 404), { error: "missing" });
      await p.request(pathFor(id, "orden"), cookie, {}, 404);
      assert.deepEqual((await p.request("/pilot/api/partidas", cookie)).data.games, []);
    }
    checkMissing();
    const check = await p.boot(saved, relative, restored);
    const actual = await observe(id, orders);
    same(actual, baseline, "Recovery changed a participant view or the log");
    if (historical && orders.length === 3) {
      const { roomId, ...visible } = actual.raf;
      waiting.push(visible);
    }
    if (serverFile === current) {
      await zoom(p, host, base + "partida/" + id + query, scenarioId);
      same(await observe(id, orders), baseline, "Zoom changed a participant view or the log");
    }
    check();
    t.diagnostic("Saved orders: " + orders.length + " / public entries: " + publicLog(scenarioId, orders).length);
  }
  if (historical) {
    assert.equal(waiting.length, 2);
    same(waiting[0], waiting[1], "Different pending sectors changed the recovered RAF view");
  }
  for (const { saved } of trials) saved.check();
});
