"use strict";

// Offline only. One JSON row per match, in seed order. Nothing is installed
// in the catalog and no room, HTML or media bytes are read by this sweep.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { loadScenario } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { createMapPreview } = require("../server/adapters/midway-1942/simulation.cjs");

const seeds = [1642, 7, 28, 13, 42, 371, 1942, 2026, 627, 91];
const factors = ["candidate", "size", "forces", "range", "policy", "individual"];
const simulation = require.resolve("../server/adapters/midway-1942/simulation.cjs");
const engine = require.resolve("../engine/modules/aeronaval/midway-engine.js");

// Compile detached copies of two local modules. Fail on missing or ambiguous
// anchors instead of silently measuring a duplicate of the baseline.
function detached(file, from, to, load = createRequire(file)) {
  const source = fs.readFileSync(file, "utf8");
  assert.equal(source.split(from).length, 2, from);
  const local = { exports: {} };
  compileFunction(source.replace(from, to), ["module", "require"], { filename: file })(local, load);
  return local.exports;
}

function fixtures(library = process.env.LIBRARY_DIR || path.join(__dirname, "../../Library")) {
  const preview = createMapPreview(library);
  const e01 = loadScenario(library, "midway-1942");
  assert.equal(preview.definition.sha256, "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2");
  assert.equal(definitionFor(e01).sha256, "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279");
  return function fixture(factor) {
    assert.ok(factors.includes(factor));
    if (factor === "candidate") return preview.engine;
    const input = structuredClone(preview.scenario);
    const { deployment, balance } = input;
    let factory = require(engine);
    if (factor === "size") {
      input.map = e01.map;
      deployment.placementScale = 1;
      deployment.openingPatrolRadius /= 1.4;
      for (const ship of deployment.surface) {
        const original = e01.deployment.surface.find(b => b.id === ship.id);
        for (const key of ["fixed", "start", "demo"]) if (ship[key]) ship[key] = original[key];
      }
      for (const g of deployment.groups) {
        if (g.openingSearch) g.openingSearch = e01.deployment.groups.find(v => v.id === g.id).openingSearch;
      }
    } else if (factor === "forces") {
      for (const g of deployment.groups) {
        const original = e01.deployment.groups.find(v => v.id === g.id);
        assert.equal(g.demoCount, original.demoCount);
        g.count = original.count;
      }
    } else if (factor === "range") {
      // Convert the E01 medium cruise budget to NM. Keep candidate speeds,
      // burn, altitude, reserve and recovery semantics.
      for (const [id, profile] of Object.entries(balance.flightProfiles)) {
        const { speed, fuel } = e01.units[id];
        profile.fuelNm = speed * .75 * fuel / 60;
      }
    } else if (factor === "policy") {
      factory = detached(engine, "const splitRaids = configuration.rulesVersion === 5;", "const splitRaids = false;");
    } else if (factor === "individual") {
      // Split only the roll key. Keep pre-impact staging, proportional draws
      // (even for one member), cruiser passes and strike eligibility fixed.
      factory = detached(engine, "JSON.stringify([g.side, g.package ?? g.id, b.id])",
        "JSON.stringify([g.side, g.package ?? g.id, b.id, e.id])");
    }
    const load = createRequire(simulation);
    const build = detached(simulation, "module.exports = { createSimulation, createMapPreview };",
      "module.exports = buildSimulation;", id => load.resolve(id) === engine ? factory : load(id));
    return build(input).engine;
  };
}

// A single, deliberately simple opponent. Only friendly groups, friendly
// facilities, chart geometry and the seat's own live tracks inform orders.
function oppose(M, s) {
  const side = s.human;
  const mine = Object.values(s.flights).filter(g => g.side === side);
  const live = M.known(s, side).filter(c => c.live);
  const scouts = mine.filter(g => M.TYPES[g.type].scout);
  for (const base of Object.values(s.bases)) {
    if (base.side !== side || !M.facility(s, base)) continue;
    const ready = mine.filter(g => g.base === base.id && g.state === "ready" && !g.order);
    if (!ready.length) continue;
    const send = (groups, order) => M.order(s, side, groups.map(g => g.id), order);
    const nearest = kind => live.filter(c => c.kind === kind)
      .sort((a, b) => M.distance(base.pos, a.pos) - M.distance(base.pos, b.pos))[0];
    for (const g of ready.filter(g => scouts.includes(g))) {
      const sector = M.ZONES[M.other(side)];
      const lane = (scouts.indexOf(g) + .5) / scouts.length;
      send([g], { kind: "search", route: [M.sectorPoint(M.other(side), lane, sector.outer * .9)] });
    }
    const fighters = ready.filter(g => M.TYPES[g.type].fighter);
    const threat = nearest("air");
    if (fighters.length && threat) send([fighters.shift()], { kind: "intercept", target: threat.id });
    const target = nearest("naval")?.id ?? (side === "jp" ? "midway" : null);
    if (target) {
      const attack = { kind: "attack", target };
      const strike = ready.filter(g => M.TYPES[g.type].strike && !scouts.includes(g) &&
        M.validOrder(s, g, attack) && M.flightEstimate(s, g, attack)?.returnMargin > 0);
      if (strike.length) {
        const ids = send(strike, attack);
        if (fighters.length && ids.length) send([fighters.shift()], { kind: "escort", target: ids[0] });
      }
    }
    if (fighters.length && !mine.some(g => g.base === base.id && g.order?.kind === "patrol")) {
      send([fighters[0]], { kind: "patrol" });
    }
  }
}

const contact = new Set(["evShipRadar", "evShipSighted", "evRadar", "evAircraftSighted"]);
const strike = new Set(["evStrike", "evStrikeDestroyedBase", "evStrikeSunk"]);
const sum = (items, value) => items.reduce((n, item) => n + value(item), 0);

function sample(M, { seed, demo, human, active, factor }) {
  const ai = M.other(human);
  const s = M.create({ human, computerSide: ai, demo });
  s.randomState = seed;
  assert.ok(M.start(s));
  const bases = Object.values(s.bases);
  const closed = {};
  const minutes = demo ? 360 : 420;
  for (let step = 0; s.phase === "play"; step++) {
    assert.ok(step < minutes * 4);
    if (active && step % 16 === 0) oppose(M, s);
    M.tick(s);
    assert.equal(s.time, (step + 1) / 4);
    for (const b of bases) {
      if ((b.island || b.kind === "carrier") && !M.facility(s, b)) closed[b.id] ??= s.time;
    }
  }
  assert.equal(s.phase, "end");
  const waves = s.audit.filter(a => a.waveAA).map(({ time, result, waveAA: w }) => {
    const arriving = sum(w.members, m => m.count);
    const lost = sum(w.members, m => m.lost);
    assert.equal(lost, Math.min(arriving, result));
    if (factor === "individual") assert.equal(w.members.length, 1);
    return { time, ...w, arriving, lost };
  });
  const sides = {};
  for (const side of ["jp", "us"]) {
    const reports = s.reports.filter(r => r.side === side);
    const events = key => reports.filter(r => r.key === key);
    const attacks = waves.filter(w => w.side === side);
    const intercepts = events("evIntercept");
    const opponent = bases.filter(b => b.side !== side && b.kind === "carrier");
    const assigned = s.audit.filter(a => a.side === side && a.kind === "order");
    sides[side] = {
      orders: assigned.length, contact: reports.find(r => contact.has(r.key))?.time ?? null,
      firstIntercept: intercepts[0]?.time ?? null, intercepts: intercepts.length,
      strikes: reports.filter(r => strike.has(r.key)).length, rolls: attacks.length,
      arriving: sum(attacks, w => w.arriving), aa: sum(attacks, w => w.lost),
      cruiser: side === "us" ? sum(events("evCruiserAA"), r => r.args[2]) : 0,
      hits: sum(reports.filter(r => strike.has(r.key)), r => r.args[2]),
      carrierDamage: sum(opponent, b => 100 - b.hp),
      diversions: events("evDivert").length, fuel: sum(events("evFuelLoss"), r => r.args[1])
    };
  }
  assert.equal(sides[human].orders > 0, active);
  const island = s.bases.midway;
  return { factor, seed, demo, human, active, ai, minutes: s.time, ...s.results,
    closed, closedTime: island.closedTime, installations: island.installations,
    sunk: bases.filter(b => !b.island && b.hp <= 0).map(b => b.id), sides, waves };
}

if (require.main === module) {
  const build = fixtures();
  const selected = process.argv.slice(2);
  for (const factor of selected.length ? selected : factors) {
    const M = build(factor);
    for (const seed of seeds) for (const demo of [true, false]) {
      for (const human of ["us", "jp"]) for (const active of [false, true]) {
        console.log(JSON.stringify(sample(M, { seed, demo, human, active, factor })));
      }
    }
  }
}

module.exports = { seeds, factors, fixtures, sample };
