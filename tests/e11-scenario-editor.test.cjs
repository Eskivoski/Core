"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { readModel } = require("../scripts/scenario-editor/shell-model.cjs");
const { source, midway, air, digests, read, copyLibrary, edit, fixture } = require("./e11-fixture.cjs");

const deployment = id => `scenarios/${id}/deployment/units.json`;
const modelIn = html => JSON.parse(html.match(/<script type="application\/json" id="editor-model">(.+?)<\/script>/s)[1]);

test("E11 mirrors resolved counters, sides, source order and safe static images for both scenarios", () => {
  for (const id of [midway, air]) {
    const model = readModel(source, id);
    const naval = id === midway;
    const entries = JSON.parse(read(path.join(source, deployment(id))));
    const roster = naval ? entries.groups : entries.aircraft;
    const bases = naval ? entries.surface : JSON.parse(read(path.join(source, "scenarios", id, "map.json"))).bases;
    assert.equal(model.scenarioId, id);
    assert.equal(model.baseDefinitionSha256, digests[id]);
    assert.equal(model.family, naval ? "midway" : "air");
    assert.deepEqual(model.objectives, naval ?
      { fullMinutes: 420, demoMinutes: 360, airfieldVictoryTarget: "midway" } : { rounds: 4 });
    assert.deepEqual(model.balance, naval ? undefined : { pointsPerRound: 1 });
    assert.deepEqual(model.bases.map(b => b.id), bases.map(b => b.id));
    assert.deepEqual(model.groups.map(g => g.id), roster.map(g => g.id));
    const { defaults, profiles } = JSON.parse(read(path.join(source, "units/visual-profiles.json")));
    const palettes = naval && JSON.parse(read(path.join(source, "scenarios", id, "colors.json"))).counterPalettes;
    for (const [index, group] of model.groups.entries()) {
      const entry = roster[index];
      const { affiliation, designation, profileId = defaults[affiliation] } = entry.historical;
      const model = entry.typeId.split(".").pop() + ".json";
      const { id, typeId, base, count, demoCount } = entry;
      const side = bases.find(b => b.id === base).side;
      const { face, ink } = palettes?.[side === "jp" ? "jpAir" : "usAir"] ||
        (JSON.parse(read(path.join(source, "units/air", model))).colors ?? profiles[profileId]);
      const { label, silhouette } = group;
      assert.deepEqual(group, { id, typeId, base, side, affiliation, designation, label, face, ink, silhouette,
        ...(naval ? { count } : {}), ...(demoCount === undefined ? {} : { demoCount }) });
      assert.match(silhouette, /^data:image\/svg\+xml;base64,[\w+/]+=*$/);
      const svg = Buffer.from(silhouette.split(",")[1], "base64").toString();
      assert.match(svg, /^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" viewBox="-18 -18 36 36" fill="#\w{6}">(?:<path fill-rule="(?:evenodd|nonzero)" d="[MmLlHhVvCcSsQqTtZz\d .,-]+"\/>)+<\/svg>$/);
      assert.ok(svg.includes('fill="' + ink + '"'));
    }
    if (naval) {
      assert.equal(model.bases.find(b => b.id === "soryu").label, "Sōryū");
      assert.deepEqual(model.groups.filter(g => g.designation === "VF-3").map(g => g.count), [13, 12]);
      assert.ok(model.groups.some(g => g.demoCount > g.count));
    }
  }
});

test("E11 reads a private revision without passing Library markup, paths or additional metadata to the page", t => {
  const { root, core, panels, invoke } = fixture(t);
  const dir = copyLibrary(root);
  const out = fs.mkdtempSync(path.join(root, "Export "));
  const label = 'A & B </script><script>window.injected=true</script> "試"';
  edit(dir, "units/air/wildcat.json", unit => { unit.label = label; unit.privateNote = "EXCLUDED"; });
  edit(dir, `scenarios/${midway}/colors.json`, data => { delete data.counterPalettes; });
  edit(dir, deployment(midway), data => {
    data.groups.find(g => g.id === "yorktown-wildcat-1").historical.profileId = "us-army-air";
  });
  const image = path.join(dir, "units/air/silhouettes/wildcat.svg");
  fs.writeFileSync(image, '<svg onload="EXCLUDED"><path d="M1 2L3 4H5Z"/><script>EXCLUDED</script></svg>');
  edit(dir, deployment(air), data => data.aircraft.reverse());
  edit(dir, `scenarios/${air}/map.json`, map => {
    map.bases.push({ ...map.bases[0], id: "another-base", label });
  });
  for (const id of [midway, air]) {
    const file = path.join(out, id + ".html");
    const permissions = ["--permission", "--allow-fs-read=" + core, "--allow-fs-read=" + dir,
      "--allow-fs-read=" + out, "--allow-fs-write=" + out];
    const { stdout } = invoke([dir, id, file], 0, permissions);
    const html = read(file);
    const model = modelIn(html);
    const { sha256 } = createCatalog({ library: dir, singleId: id },
      { enableHistoricalPilot: id === air }).main.current.format.metadata.definition;
    assert.notEqual(sha256, digests[id]);
    assert.equal(model.baseDefinitionSha256, sha256);
    assert.ok(stdout.includes(sha256));
    for (const name of [core, panels, dir, out]) {
      assert.ok(!html.includes(name) && !html.includes(name.replaceAll("\\", "/")));
    }
    assert.doesNotMatch(html, /EXCLUDED|<script>window\.injected|(?:file|https?):\/\/|<script[^>]+src=|unsafe-inline|unsafe-eval/i);
    assert.match(html, /default-src 'none'; script-src .*; style-src .*; img-src data:; base-uri 'none'; form-action 'none'/);
    const blocks = [...html.matchAll(/<(style|script)>(.*?)<\/\1>/gs)];
    assert.equal(blocks.length, 4);
    for (const [, , text] of blocks) {
      assert.ok(html.includes("'sha256-" + createHash("sha256").update(text).digest("base64") + "'"));
    }
    if (id === midway) {
      const unit = model.groups.find(g => g.id === "yorktown-wildcat-1");
      assert.equal(unit.label, label);
      assert.equal(unit.face, "#48532c");
      assert.match(Buffer.from(unit.silhouette.split(",")[1], "base64").toString(), /d="M1 2L3 4H5Z"/);
    } else {
      assert.equal(model.groups[0].id, "lw-kg76");
      assert.equal(model.bases.at(-1).label, label);
    }
  }
});

test("E11 requires both selected script/style pairs and never reads the other family", t => {
  const { root, panels, invoke } = fixture(t);
  for (const [id, family, other] of [[midway, "midway", "air"], [air, "air", "midway"]]) {
    const file = path.join(root, id + ".html");
    for (const name of [family, "objectives", other]) {
      for (const ext of ["js", "css"]) {
        const panel = path.join(panels, name + "." + ext);
        const bytes = fs.readFileSync(panel);
        fs.unlinkSync(panel);
        if (name === other) {
          invoke([source, id, file]);
          assert.ok(!read(file).includes(bytes.toString().replace(/\r\n/g, "\n")));
          fs.unlinkSync(file);
        } else {
          assert.ok(invoke([source, id, file], 1).stderr.includes(path.basename(panel)));
          assert.ok(!fs.existsSync(file));
        }
        fs.writeFileSync(panel, bytes);
      }
    }
  }
});

test("E11 fails before output on wrong identities, incompatible sources, unsafe numbers or broken artwork", t => {
  const { root, invoke } = fixture(t);
  const dir = copyLibrary(root);
  const file = path.join(root, "invalid.html");
  assert.match(invoke(["--help"]).stdout, /LIBRARY_DIR SCENARIO_ID OUTPUT.html/);
  invoke([dir, air], 2);
  invoke([dir, air, file, "--pilot"], 2);
  for (const id of ["t05a-circuit", "test-aeronaval", "other", "../midway-1942"]) {
    assert.match(invoke([dir, id, file], 1).stderr, /Choose midway-1942/);
  }
  function reject(id, name, mutate, pattern) {
    edit(dir, name, mutate);
    assert.match(invoke([dir, id, file], 1).stderr, pattern);
    fs.copyFileSync(path.join(source, name), path.join(dir, name));
  }
  reject(air, `scenarios/${air}/scenario.json`, data => { data.ruleset = "aeronaval.midway"; }, /Unsupported ruleset/);
  reject(midway, `scenarios/${midway}/scenario.json`, data => { data.ruleset = "air.sector"; }, /Unsupported ruleset/);
  reject(air, deployment(air), data => { data.aircraft[0].base = "calais"; }, /Invalid group base/);
  reject(midway, deployment(midway), data => { delete data.groups[0].historical; }, /Missing Midway counter/);
  reject(midway, deployment(midway), data => { data.groups[0].count = 2 ** 53; }, /Unsafe Midway/);
  reject(midway, deployment(midway), data => { data.groups[0].demoCount = 2 ** 53; }, /Unsafe Midway/);
  reject(midway, `scenarios/${midway}/objectives.json`, data => { data.fullMinutes = 2 ** 53; }, /Unsafe Midway/);
  reject(midway, "units/air/wildcat.json", unit => { unit.label = {}; }, /Invalid Midway unit label/);
  if (JSON.parse(read(path.join(source, "units/visual-profiles.json"))).schemaVersion === 2) {
    reject(midway, "units/air/wildcat.json", unit => { unit.colors.ink = "url(a)"; }, /ink color/);
  } else reject(midway, "units/visual-profiles.json", data => { data.profiles["us-army-air"].ink = "url(a)"; }, /ink color/);
  for (const d of ["M1 2L3", "M0 1X5 6", "M0 1L1e999 2"]) {
    fs.writeFileSync(path.join(dir, "units/air/silhouettes/wildcat.svg"), `<svg><path d="${d}"/></svg>`);
    assert.match(invoke([dir, midway, file], 1).stderr, /Invalid aircraft path/);
  }
  fs.writeFileSync(path.join(dir, "units/air/silhouettes/hurricane.svg"), '<svg><script>alert()</script></svg>');
  invoke([dir, air, file], 1);
  assert.ok(!fs.existsSync(file));
});

test("E11 keeps outputs outside Library through aliases and opens new files exclusively", t => {
  const { root, invoke } = fixture(t);
  const dir = copyLibrary(root);
  const alias = path.join(root, "alias");
  fs.symlinkSync(dir, alias, process.platform === "win32" ? "junction" : "dir");
  for (const [input, target] of [[dir, dir], [dir, alias], [alias, dir]]) {
    const file = path.join(target, "new.html");
    assert.match(invoke([input, air, file], 1).stderr, /outside Library/);
    assert.ok(!fs.existsSync(file));
  }
  const file = path.join(root, "existing.html");
  fs.writeFileSync(file, "previous editor");
  assert.match(invoke([dir, midway, file], 1).stderr, /already exists/);
  assert.equal(read(file), "previous editor");
  assert.match(invoke([dir, air, file + ".json"], 1).stderr, /new \.html/);
});
