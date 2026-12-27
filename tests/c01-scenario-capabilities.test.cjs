"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { readCapabilities } = require("../server/scenario-capabilities.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { readModel } = require("../scripts/scenario-editor/shell-model.cjs");
const { render } = require("../scripts/scenario-editor/shell.cjs");
const { temporary, synthetic, variant } = require("./scenario-fixture.cjs");
const { source, midway, air, digests, copyLibrary, edit } = require("./e11-fixture.cjs");

const resolve = (library, singleId) => createCatalog({ library, singleId },
  { enableHistoricalPilot: singleId === air }).main.current;
const deployment = `scenarios/${midway}/deployment/units.json`;
const balance = `scenarios/${midway}/deployment/balance.json`;
const manifest = `scenarios/${midway}/scenario.json`;

test("C01 matches both validated revisions without changing either definition or the panel contract", () => {
  for (const id of [midway, air]) {
    const context = resolve(source, id);
    const before = structuredClone(context.scenario);
    const report = readCapabilities(context);
    const model = readModel(source, id);
    assert.deepEqual(report, model.capabilities);
    assert.deepEqual(readCapabilities(context), report);
    assert.deepEqual(context.scenario, before);
    assert.equal(definitionFor(context.scenario).sha256, digests[id]);
    assert.equal(model.baseDefinitionSha256, digests[id]);
    const html = render(model);
    const data = html.match(/id="editor-model">(.+?)<\/script>/s)[1];
    assert.ok(!Object.hasOwn(JSON.parse(data), "capabilities"));
    assert.deepEqual(report.variants.flatMap(v => v.modes).sort(), [...context.modes].sort());
  }
});

test("C01 uses the actual full and demo rosters, strike rules and pilot eligibility", () => {
  const context = resolve(source, midway);
  const [full, demo] = readCapabilities(context).variants;
  assert.deepEqual(full.modes, ["ai", "pvp"]);
  assert.deepEqual(demo.modes, ["demo"]);
  for (const report of [full, demo]) {
    const { features, experimental } = report;
    const state = context.engine.create({ demo: report === demo });
    assert.deepEqual(features.routes, Object.keys(state.flights));
    assert.deepEqual(features.fleet, Object.values(state.bases).filter(b => !b.island).map(b => b.id));
    assert.deepEqual(features.decks, Object.values(state.bases).filter(b => b.kind === "carrier").map(b => b.id));
    assert.ok(features.search.includes("akagi-katescout-1") && features.navalStrike.includes("akagi-katescout-1"));
    assert.ok(features.airfieldStrike.includes("akagi-val-1"));
    // Positive land coefficient, but on the wrong side for this objective.
    assert.ok(features.navalStrike.includes("yorktown-sbd-1") && !features.airfieldStrike.includes("yorktown-sbd-1"));
    assert.ok(!features.initialTransfer.includes("midway-pby-1"));
    assert.ok(features.patrol.includes("midway-buffalo-1"));
    assert.ok(!experimental.organization.includes("midway-buffalo-1"));
    assert.ok(!Object.hasOwn(features, "organization"));
  }
  assert.ok(full.features.search.includes("soryu-d4y-1"));
  assert.ok(!demo.features.search.includes("soryu-d4y-1"));
  assert.deepEqual([full.experimental.organization.length, demo.experimental.organization.length], [14, 6]);
});

test("C01 follows validated mode subsets, per-mode strength and deployment without hard-coded unit IDs", t => {
  const library = copyLibrary(temporary(t));
  edit(library, manifest, data => { data.modes = ["pvp", "demo"]; });
  edit(library, deployment, data => {
    const group = data.groups.find(g => g.id === "yorktown-wildcat-1");
    group.demoCount = 1;
    group.id = "renamed-fighter";
    data.groups = data.groups.filter(g => g.typeId !== "ww2-pacific.e13a");
    data.surface = data.surface.filter(b => b.id !== "tone" && b.id !== "chikuma");
  });
  const [full, demo] = readModel(library, midway).capabilities.variants;
  assert.deepEqual(full.modes, ["pvp"]);
  assert.ok(full.experimental.organization.includes("renamed-fighter"));
  assert.ok(!demo.experimental.organization.includes("renamed-fighter"));
  assert.ok(demo.features.patrol.includes("renamed-fighter"));
  for (const variant of [full, demo]) {
    assert.equal(variant.features.floatplanes, undefined);
    assert.equal(variant.features.cruisers, undefined);
  }
  edit(library, manifest, data => { data.modes = ["demo"]; });
  const model = readModel(library, midway);
  assert.deepEqual(model.capabilities.variants, [demo]);
  assert.doesNotMatch(render(model), /data-mode="full"|data-feature="cruisers"/);
  edit(library, manifest, data => { data.modes = ["local"]; });
  assert.throws(() => readModel(library, midway), /Invalid scenario modes/);
});

test("C01 tracks effective coefficients, overrides and absent capabilities, rejecting incompatible combinations", t => {
  const library = copyLibrary(temporary(t));
  edit(library, balance, data => {
    data.aircraft["ww2-pacific.zero"].fighter = 0;
    data.aircraft["ww2-pacific.wildcat"].fighter = 0;
    data.aircraft["ww2-pacific.val"].strike = 0;
    data.surface.carrierCapacity.akagi = 0;
  });
  edit(library, "units/air/pby.json", type => { delete type.capabilities.scout; });
  edit(library, deployment, data => {
    data.unitOverrides = { "ww2-pacific.buffalo": { fuel: 0 }, "ww2-pacific.akagi": { speed: 0 } };
  });
  for (const { features, experimental } of readModel(library, midway).capabilities.variants) {
    assert.deepEqual(experimental, {});
    assert.ok(!features.patrol.includes("akagi-zero-1"));
    assert.ok(!features.airfieldStrike.includes("akagi-val-1"));
    assert.ok(!features.navalStrike.includes("akagi-val-1"));
    assert.ok(!features.search.includes("midway-pby-1"));
    assert.ok(!features.initialTransfer.includes("midway-buffalo-1"));
    assert.ok(!features.fleet.includes("akagi") && !features.decks.includes("akagi"));
  }
  edit(library, "units/air/zero.json", type => { delete type.capabilities.fighter; });
  assert.throws(() => readModel(library, midway), /Invalid fighter coefficient/);
});

test("C01 uses the adapter for a renamed scenario, respecting the organization pilot boundary", t => {
  const library = variant(temporary(t), "renamed", 2, 3);
  const context = resolve(library, synthetic);
  for (const report of readCapabilities(context).variants) {
    assert.ok(report.features.navalStrike.length && report.features.patrol.length);
    assert.deepEqual(report.experimental, {});
  }
});

test("C01 ignores presentation layers and preserves the resolved counter profiles", t => {
  const library = copyLibrary(temporary(t));
  const before = readModel(library, midway);
  edit(library, `scenarios/${midway}/map.json`, data => { delete data.chart; });
  const after = readModel(library, midway);
  assert.notEqual(after.baseDefinitionSha256, before.baseDefinitionSha256);
  assert.deepEqual(after.capabilities, before.capabilities);
  assert.deepEqual(after.groups, before.groups);
  for (const id of [air, midway]) {
    const original = readModel(library, id);
    edit(library, `scenarios/${id}/deployment/units.json`, data => {
      (data.aircraft || data.groups)[0].historical.profileId = "us-army-air";
    });
    const changed = readModel(library, id);
    assert.notEqual(changed.baseDefinitionSha256, original.baseDefinitionSha256);
    const palettes = id === midway && resolve(library, id).scenario.colors?.counterPalettes;
    if (palettes) {
      // The counter theme overrides the resolved profile without changing its identity.
      const { face, ink } = palettes[original.groups[0].side + "Air"];
      for (const model of [original, changed]) {
        assert.equal(model.groups[0].face, face);
        assert.equal(model.groups[0].ink, ink);
      }
    } else assert.notEqual(changed.groups[0].face, original.groups[0].face);
    assert.deepEqual(changed.capabilities, original.capabilities);
  }
});

test("C01 reports both air seats independently of turn and ignores unused and foreign capabilities", t => {
  const library = copyLibrary(temporary(t));
  const baseline = readModel(library, air);
  const file = path.join(library, "units/air/unused.json");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, id: "unused", kind: "aircraft",
    capabilities: { scout: true, strike: true }, label: "UNUSED" }));
  assert.deepEqual(readModel(library, air), baseline);
  edit(library, "units/air/hurricane.json", type => { type.capabilities = { commit: true, strike: true }; });
  const { engine } = resolve(library, air);
  const room = engine.create("local");
  assert.deepEqual(engine.project(room, "raf").actions, []);
  const model = readModel(library, air);
  assert.deepEqual(model.capabilities.variants, [{ kind: "local", modes: ["local"],
    features: { commit: ["raf-504", "lw-kg76"] }, experimental: {} }]);
  const section = render(model).match(/<section id="editor-capabilities".*?<\/section>/s)[0];
  assert.doesNotMatch(section, /UNUSED|naval|carrier|cruiser|ships|decks|data-mode="demo"/i);
  edit(library, "units/air/hurricane.json", type => { type.capabilities = ["strike"]; });
  assert.throws(() => readModel(library, air), /Missing commit capability/);
  edit(library, "units/air/hurricane.json", type => { type.capabilities = { commit: false }; });
  assert.throws(() => readModel(library, air), /Missing commit capability/);
});
