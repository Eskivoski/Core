"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { serialize } = require("node:v8");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const { library, midway, synthetic, temporary, variant, fixture } = require("./scenario-fixture.cjs");

const script = path.resolve(__dirname, "../scripts/check-scenario-revisions.cjs");
const marker = "sensitive-test-value";
const unknown = "9".repeat(64);
const entry = (libraryDir, ...previousLibraries) => ({ id: midway, launchBase: "./", libraryDir, previousLibraries });
const name = index => index.toString(16).padStart(24, "0") + ".bin";

function snapshot(root) {
  const files = fs.readdirSync(root, { recursive: true }).sort();
  return files.map(file => {
    const full = path.join(root, file);
    return [file, fs.statSync(full).isFile() ? fs.readFileSync(full) : null];
  });
}

function setup(t) {
  const root = temporary(t);
  const saves = path.join(root, marker);
  fs.mkdirSync(saves);
  const file = path.join(root, "catalog.json");
  const write = (...entries) => fs.writeFileSync(file, JSON.stringify(entries));
  const save = (index, bytes) => fs.writeFileSync(path.join(saves, name(index)), bytes);
  function copy(tag, source) {
    for (const dir of ["units", "scenarios"]) {
      fs.cpSync(path.join(source, dir), path.join(root, tag, dir), { recursive: true });
    }
  }
  function run(status, flags = [], allowed = ["*"]) {
    const before = snapshot(root);
    const child = spawnSync(process.execPath, ["--permission", ...allowed.map(dir => "--allow-fs-read=" + dir),
      script, file, saves, ...flags], { encoding: "utf8", env: { LIBRARY_DIR: library } });
    assert.deepEqual(snapshot(root), before);
    assert.doesNotMatch(child.stdout + child.stderr, /sensitive-test-value|[a-f0-9]{24}\.bin/);
    assert.equal(child.status, status, child.stderr + child.stdout);
    if (status === 2) return assert.match(child.stderr, /CATALOG_FILE SAVES_DIR/);
    assert.equal(child.stderr, "");
    const report = JSON.parse(child.stdout);
    assert.equal(report.ok, status === 0);
    assert.equal(report.recovered + report.failed, report.rooms.length);
    return report;
  }
  write(entry());
  return { root, file, saves, write, save, copy, run };
}

function room(index, directory = library, singleId = midway) {
  const { engine, format } = createCatalog({ library: directory, singleId }).main.current;
  const { rng, ...state } = engine.create({ human: "us", computerSide: "jp", demo: true });
  return { id: name(index).slice(0, -4), activeAt: 1, mode: "demo", hostSide: "us",
    seats: { us: { hash: marker } }, players: { us: marker }, chat: [marker],
    state, history: [], ...format.metadata };
}

test("every scenario uses the exact archived definition even with identical manifest versions", t => {
  const p = setup(t);
  const old = variant(p.root, "old", 2, 2);
  variant(p.root, "new", 2, 3);
  const first = room(1);
  const second = room(2, old, synthetic);
  p.save(1, serialize(first));
  p.save(2, serialize(second));
  const other = { id: synthetic, launchBase: "test/", libraryDir: "new" };
  p.write(entry(), { ...other, previousLibraries: ["old"] });
  const result = p.run(0, ["--require", second.definition.sha256]);
  assert.deepEqual(result.rooms.map(r => r.resolved), [first.definition.sha256, second.definition.sha256]);
  assert.notEqual(result.roots[1].sha256, result.roots[2].sha256);
  p.write(entry(), other);
  const missing = p.run(1);
  assert.equal(missing.recovered, 1);
  assert.deepEqual(missing.rooms[1], { format: "versioned", required: second.definition.sha256,
    error: "missing-definition" });
  assert.deepEqual(p.run(1, ["--current", unknown, "--require", unknown]).errors,
    ["unexpected-current", "missing-required-" + unknown]);
});

test("a matching hash cannot mask partial headers, wrong IDs, bad state or invalid replay history", t => {
  const p = setup(t);
  const changes = [
    r => delete r.saveVersion, r => delete r.historyVersion, r => delete r.definition,
    r => r.definition = { sha256: marker }, r => r.scenario = { id: marker },
    r => r.saveVersion = 2, r => r.historyVersion = 2, r => r.id = marker,
    r => delete r.state.bases.akagi, r => r.history.push({ text: marker }),
    r => r.definition = { ...r.definition, extra: marker }
  ];
  for (const [i, change] of changes.entries()) {
    const data = room(i);
    change(data);
    p.save(i, serialize(data));
  }
  const bytes = serialize(room(20));
  p.save(20, Buffer.concat([bytes, bytes]));
  p.save(21, bytes.subarray(0, 10));
  p.save(22, serialize(null));
  p.save(23, serialize(room(23)));
  fs.mkdirSync(path.join(p.saves, name(24)));
  fs.writeFileSync(path.join(p.saves, marker + ".bin"), marker);
  fs.writeFileSync(path.join(p.saves, name(25) + ".tmp"), marker);
  fs.writeFileSync(path.join(p.saves, "unrelated.sqlite"), marker);
  const result = p.run(1);
  assert.equal(result.recovered, 1);
  assert.equal(result.failed, changes.length + 6);
  assert.equal(result.rooms.filter(r => r.error === "incompatible").length, changes.length);
  assert.equal(result.rooms.filter(r => r.error === "invalid-binary").length, 3);
  assert.ok(result.rooms.some(r => r.error === "not-regular"));
  assert.equal(result.rooms.filter(r => r.error === "invalid-name").length, 2);
  assert.ok(result.rooms.every(r => !r.error || !r.resolved));
});

test("failed root or route validation never produces a partial recovery", t => {
  const p = setup(t);
  p.save(0, serialize(room(0)));
  p.copy("clone", library);
  p.write(entry(library, "clone"));
  assert.equal(p.run(1).roots[1].error, "duplicate-definition");
  p.write(entry(), entry());
  assert.equal(p.run(1).errors[0], "invalid-roots");
  p.write(entry(), { id: synthetic, launchBase: "api/", libraryDir: variant(p.root, "alt", 2, 2) });
  assert.equal(p.run(1).errors[0], "reserved-or-duplicate-route");
  fs.writeFileSync(path.join(p.root, "clone", "scenarios", midway, "map.json"), marker);
  p.write(entry(library, "clone", marker));
  const broken = p.run(1);
  assert.deepEqual(broken.roots.map(r => r.error), [undefined, "invalid", "missing"]);
  assert.equal(broken.rooms[0].error, "catalog-unavailable");
  assert.equal(broken.recovered, 0);
  assert.equal(broken.current, undefined);
  assert.equal(broken.ic004, undefined);
  p.write(entry(marker));
  assert.equal(p.run(1).roots[0].error, "missing");
  fs.writeFileSync(p.file, marker);
  assert.deepEqual(p.run(1).errors, ["catalog-invalid"]);
  fs.unlinkSync(p.file);
  assert.deepEqual(p.run(1).errors, ["catalog-missing"]);
});

test("missing, empty and unreadable inputs fail closed without leaking paths or creating files", t => {
  const p = setup(t);
  p.run(2, ["--current", marker]);
  p.run(2, ["--current", unknown, "--current", unknown]);
  assert.deepEqual(p.run(1).errors, ["no-saves"]);
  fs.rmdirSync(p.saves);
  assert.deepEqual(p.run(1).errors, ["saves-missing"]);
  fs.mkdirSync(p.saves);
  p.save(0, serialize(room(0)));
  const core = path.resolve(__dirname, "..");
  assert.deepEqual(p.run(1, [], [core, library, p.file]).errors, ["saves-read-error"]);
  assert.deepEqual(p.run(1, [], [core, library, p.saves]).errors, ["catalog-read-error"]);
  p.copy("denied", library);
  p.write(entry("denied"));
  assert.equal(p.run(1, [], [core, p.file, p.saves]).roots[0].error, "read-error");
});

const candidate = process.env.M04_LIBRARY_DIR;
const original = process.env.M05_ORIGINAL_LIBRARY;
test("IC 004 and three real Core saves survive activation and rollback without a single byte changing",
  { skip: !(original && candidate && process.env.MIDWAY_LEGACY_SERVER) }, async t => {
    const p = setup(t);
    const server = await fixture(t, { legacy: true });
    const demo = { mode: "demo", side: "us", speed: 4 };
    const hashes = {
      old: "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31",
      base: "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd",
      chart: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de"
    };
    async function capture(route, token) {
      const { data: { id } } = await server.request(route + "/api/partidas", token, demo, 201);
      await server.stop();
      fs.copyFileSync(path.join(server.saves, id + ".bin"), path.join(p.saves, id + ".bin"));
    }
    await capture("/old");
    for (const [tag, source] of Object.entries({ old: original, base: library, chart: candidate })) {
      p.copy(tag, source);
      fs.writeFileSync(path.join(server.root, "catalog.json"), JSON.stringify([entry(path.resolve(source))]));
      await server.start();
      await capture("/pilot", await server.login("host"));
    }
    for (const [current, previous, legacy] of [
      ["chart", ["base", "old"], "base"], ["base", ["chart", "old"], "base"], ["chart", ["old", "base"], "old"]
    ]) {
      p.write(entry(current, ...previous));
      const result = p.run(0, ["--current", hashes[current], "--ic004", hashes[legacy], "--require", hashes.old]);
      assert.equal(result.recovered, 4);
      assert.deepEqual(result.roots.map(r => r.sha256), [current, ...previous].map(tag => hashes[tag]));
      for (const row of result.roots) {
        assert.deepEqual(row.recovered, { versioned: 1, unversioned: Number(row.sha256 === hashes[legacy]) });
      }
      const versioned = result.rooms.filter(r => r.format === "versioned");
      assert.deepEqual(versioned.map(r => r.resolved).sort(), Object.values(hashes).sort());
      assert.ok(versioned.every(r => r.required === r.resolved));
      assert.equal(result.rooms.find(r => r.format === "unversioned").resolved, hashes[legacy]);
      t.diagnostic(JSON.stringify(result));
    }
    assert.deepEqual(p.run(1, ["--ic004", hashes.base]).errors, ["unexpected-ic004"]);
    p.write(entry("chart"));
    const failed = p.run(1);
    assert.equal(failed.ic004, null);
    assert.equal(failed.recovered, 1);
    assert.deepEqual(failed.rooms.filter(r => r.error).map(r => r.error).sort(),
      ["missing-definition", "missing-definition", "missing-ic004"]);

    const fresh = setup(t);
    fresh.write(entry(path.resolve(candidate)));
    fresh.save(0, serialize(room(0, candidate)));
    assert.equal(fresh.run(0).ic004, null);
    assert.deepEqual(fresh.run(1, ["--ic004", hashes.base]).errors, ["unexpected-ic004"]);
  });
