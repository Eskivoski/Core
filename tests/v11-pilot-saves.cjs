"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test } = require("node:test");
const { isDeepStrictEqual: same } = require("node:util");
const { deserialize, serialize } = require("node:v8");

const script = path.resolve(__dirname, "../scripts/check-pilot-saves.cjs");
const verifier = path.resolve(__dirname, "../scripts/pilot-release.cjs");
const marker = "sensitive-test-value";
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));
const pins = {
  V11_SIX: "cd6c175b7095b0ea0b9a21337ab46b2441b195135eb30ce152a3fbefccf28df5",
  V11_SEVEN: "51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0",
  V11_EIGHT: "d6fbd54fbb902801c00c359961dc680c2425906d22295c405f951b3ebbb5df66"
};

function verified(key) {
  assert.ok(process.env[key], "Set " + key + " to a V05 export (docs/v11-pilot-saves.md)");
  const root = fs.realpathSync(process.env[key]);
  const relative = path.relative(root, fs.realpathSync(os.tmpdir()));
  assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
    "Keep temporary data outside both exports");
  const sha256 = pins[key];
  const result = execFileSync(process.execPath, [verifier, "verify", "--dir", root, "--sha256", sha256]);
  assert.equal(JSON.parse(result).manifestSha256, sha256);
  return { root, sha256, Core: path.join(root, "Core"), Website: path.join(root, "Website"),
    Library: path.join(root, "Library") };
}

function snapshot(root) {
  return fs.readdirSync(root, { recursive: true }).sort().map(key => {
    const file = path.join(root, key);
    const stat = fs.lstatSync(file);
    return [key, stat.nlink, stat.isFile() ? fs.readFileSync(file) : null];
  });
}

test("V11 checks disposable stopped copies against verified pilot readers", async t => {
  const six = verified("V11_SIX");
  const seven = verified("V11_SEVEN");
  const eight = verified("V11_EIGHT");
  t.after(() => {
    verified("V11_SIX");
    verified("V11_SEVEN");
    verified("V11_EIGHT");
  });
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "v11-"));
  const at = name => path.join(scratch, name);
  t.after(() => fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 }));

  // Use the fixed wave 8 helpers, independent of changes to the V06 rehearsal.
  const pilot = require(path.join(eight.Core, "tests/v06-pilot.cjs"));
  const { inventory, digest, read, copy, holdAir } = require(path.join(eight.Core, "tests/v06-copies.cjs"));
  const { midway, circuit, air } = pilot;
  const previous = pilot.stage(six, scratch, false);
  const current = pilot.stage(eight, scratch, true);
  fs.mkdirSync(at("wave7"));
  const middle = pilot.stage(seven, at("wave7"), true);
  const initial = await pilot.start(t, previous);
  const baseline = await pilot.stop(initial, []);
  const { server } = initial;

  // Save a standard room with the same accounts and key, then create the
  // organized PvP, circuit and pending air rooms from a fresh baseline.
  const plain = await pilot.reopen(server, { ...current, disableOrganization: true }, copy(baseline, at("plain")));
  const { id } = await plain.request("host", "/pilot/api/partidas?scenarioId=" + midway,
    { scenarioId: midway, mode: "demo", side: "us", speed: 1 }, 201);
  await server.stop();
  const standard = "saves/" + id + ".bin";
  const standardFile = path.join(plain.root, standard);
  assert.equal(deserialize(fs.readFileSync(standardFile)).saveVersion, 1);

  async function mixed(target, name) {
    const p = await pilot.reopen(server, target, copy(baseline, at(name)));
    const naval = await pilot.create(p, midway);
    await pilot.play(p, naval, "host", { kind: "organization", action: "split", from: "yorktown-wildcat-1", count: 2 });
    const race = await pilot.create(p, circuit);
    await pilot.play(p, race, "host", { action: "circle" });
    const battle = await pilot.create(p, air);
    await pilot.play(p, battle, "one");
    const stopped = await pilot.stop(p, [naval, race, battle]);
    assert.ok(deserialize(pilot.bytes(stopped, battle)).state.pending);
    return { stopped, naval, race, battle };
  }
  const { stopped, naval, race, battle } = await mixed(current, "writer");
  const complete = copy(stopped, at(marker)).root;
  fs.copyFileSync(standardFile, path.join(complete, standard));
  const checksum = root => digest(inventory(root));
  const expected = checksum(complete);
  const sensitive = [marker, scratch, "supabase:", "@example.test", "sectorId", "unitId", id,
    naval.id, race.id, battle.id, fs.readFileSync(path.join(complete, "auth.key"), "utf8")];

  function run(status, { root = complete, target = eight, catalog = current.catalogFile, receipt = expected,
    historical = "on", circuit = "on", organization = "on", extra = [] } = {}) {
    const before = snapshot(root);
    const child = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*", "--allow-child-process",
      "--disable-warning=PERM0002", script, "--target", target.root, "--sha256", target.sha256,
      "--snapshot", root, "--inventory-sha256", receipt, "--catalog", catalog,
      "--circuit", circuit, "--historical", historical, "--organization", organization, ...extra],
    { encoding: "utf8", env: {}, timeout: 30000 });
    assert.ok(same(snapshot(root), before), "Stopped files or directories changed");
    const output = child.stdout + child.stderr;
    assert.ok(!sensitive.some(value => output.includes(value)), "Leaked private data");
    assert.equal(child.status, status, output);
    if (status === 2) return assert.match(child.stderr, /--inventory-sha256/);
    assert.equal(child.stderr, "");
    const report = JSON.parse(child.stdout);
    assert.equal(report.ok, status === 0);
    assert.equal(report.rooms.length, report.failed + report.recovered);
    if (report.rooms.length) assert.ok(report.unchanged);
    return report;
  }

  await t.test("wave 8 reads all four rooms and wave 6 loses only the pending air room", t => {
    const currentReport = run(0);
    assert.equal(currentReport.readerWave, 8);
    assert.equal(currentReport.recovered, 4);
    assert.deepEqual(currentReport.rooms.map(r => [r.family, r.format]).sort(),
      [[midway, "1/1"], [midway, "2/2"], [circuit, "1/1"], [air, "1/1"]].sort());
    const rollback = { target: six, catalog: previous.catalogFile, historical: "off" };
    const result = run(1, rollback);
    assert.equal(result.readerWave, 6);
    assert.equal(result.recovered, 3);
    assert.deepEqual(result.rooms.filter(r => r.error),
      [{ family: air, index: 0, format: "1/1", error: "unsupported-family" }]);
    t.diagnostic("Wave 8 " + JSON.stringify(currentReport));
    t.diagnostic("Wave 6 " + JSON.stringify(result));
    const subset = holdAir(stopped, at("restricted"));
    assert.equal(run(0, { ...rollback, root: subset.root, receipt: digest(subset.files) }).recovered, 2);
    assert.deepEqual(run(1, { target: six }).errors, ["unsupported-family"]);
  });

  await t.test("wave 7 also recovers the complete wave 8 inventory", t => {
    const report = run(0, { target: seven, catalog: middle.catalogFile });
    assert.equal(report.readerWave, 7);
    assert.equal(report.recovered, 4);
    t.diagnostic("Wave 7 " + JSON.stringify(report));
  });

  await t.test("the HTTP rehearsal confirms the offline decision on separate copies", async () => {
    await assert.rejects(pilot.reopen(server, previous, copy(stopped, at("return"))),
      { message: "Unavailable: " + air + "/raf, " + air + "/lw" });
    const compatible = await pilot.reopen(server, middle, copy(stopped, at("compatible")));
    await pilot.stop(compatible, stopped.rooms);
    const recovered = await pilot.reopen(server, current, copy(stopped, at("recovered")));
    await pilot.stop(recovered, stopped.rooms);
  });

  await t.test("organization and both opt-ins are explicit, with no silent catalog fallback", () => {
    const standardOnly = run(1, { organization: "off" });
    assert.equal(standardOnly.recovered, 3);
    assert.deepEqual(standardOnly.rooms.filter(r => r.error).map(r => [r.format, r.error]),
      [["2/2", "organization-disabled"]]);
    assert.deepEqual(run(1, { circuit: "off" }).errors, ["catalog-switch-mismatch"]);
    const catalog = at("base.json");
    write(catalog, read(current.catalogFile).slice(0, 1));
    const base = run(1, { circuit: "off", historical: "off", catalog });
    assert.deepEqual(base.rooms.filter(r => r.error).map(r => [r.family, r.error]),
      [[circuit, "family-disabled"], [air, "family-disabled"]]);
    assert.deepEqual(run(1, { catalog: at("missing") }).errors, ["invalid-catalog"]);
    run(2, { extra: ["--organization", "on"] });
    run(2, { historical: "auto" });
    run(2, { receipt: marker });
  });

  await t.test("same versions need exact definitions in the combined target catalog", async () => {
    const changed = pilot.alternate(current, scratch, false);
    const entries = read(changed.catalogFile);
    entries[0].libraryDir = at("old-midway");
    fs.cpSync(eight.Library, entries[0].libraryDir, { recursive: true });
    const file = path.join(entries[0].libraryDir, "scenarios", midway, "deployment/balance.json");
    const balance = read(file);
    balance.surface.initialHull++;
    write(file, balance);
    write(changed.catalogFile, entries);
    assert.deepEqual(run(1, { catalog: changed.catalogFile }).errors, ["unexpected-current-definition"]);
    const prior = (await mixed(changed, "archived")).stopped;
    const trial = { root: copy(prior, at("archive-copy")).root, receipt: digest(prior.files) };
    assert.deepEqual(run(1, trial).rooms.map(r => r.error), Array(3).fill("missing-definition"));
    const catalog = at("combined.json");
    const restored = read(current.catalogFile).map((entry, i) => ({ ...entry, previousLibraries: [entries[i].libraryDir] }));
    write(catalog, restored);
    assert.deepEqual(run(0, { ...trial, catalog }).rooms.map(r => r.definition), Array(3).fill("archive"));
    const recovered = await pilot.reopen(server, { ...current, catalogFile: catalog }, copy(prior, at("archive-http")));
    await pilot.stop(recovered, prior.rooms);
    restored[0].previousLibraries.push(at(marker + "-missing"));
    write(catalog, restored);
    assert.deepEqual(run(1, { catalog }).errors, ["invalid-catalog"]);
  });

  await t.test("a digest alone cannot authorize an unknown runtime", () => {
    const root = at("modified");
    fs.cpSync(eight.root, root, { recursive: true });
    const target = { root, sha256: eight.sha256 };
    const relative = "Core/server/scenario-catalog.cjs";
    fs.appendFileSync(path.join(root, relative), '\nconsole.log("' + marker + '");\n');
    assert.deepEqual(run(1, { target }).errors, ["unverified-target"]);
    const file = path.join(root, "manifest.json");
    const manifest = read(file);
    manifest.files[relative] = inventory(root)[relative];
    write(file, manifest);
    target.sha256 = inventory(root)["manifest.json"];
    assert.deepEqual(run(1, { target }).errors, ["unreviewed-reader"]);
    assert.deepEqual(run(1, { target: { ...six, sha256: eight.sha256 } }).errors, ["unverified-target"]);
  });

  function damaged(name, damage, repin = false) {
    const root = at(name);
    fs.cpSync(complete, root, { recursive: true });
    const file = key => path.join(root, key);
    const mutate = (key, change) => {
      const room = deserialize(fs.readFileSync(file(key)));
      change(room);
      fs.writeFileSync(file(key), serialize(room));
    };
    damage(file, mutate);
    return run(1, { root, receipt: repin ? checksum(root) : expected });
  }

  await t.test("the independent receipt catches a missing family and a different valid checkpoint", () => {
    assert.deepEqual(damaged("omitted", file => fs.rmSync(file("saves/historical-air"), { recursive: true })).errors,
      ["inventory-mismatch"]);
    assert.deepEqual(damaged("stale", (_, mutate) => mutate(standard, room => room.activeAt--)).errors,
      ["inventory-mismatch"]);
    assert.deepEqual(damaged("empty", file => {
      for (const key of [standard, naval.file, race.file, battle.file]) fs.unlinkSync(file(key));
    }, true).errors, ["no-saves"]);
    for (const [i, key] of ["auth.key", "access.json", "p1.json", "saves/profiles-and-invitations.sqlite",
      "circuit.json", "air.json"].entries()) {
      assert.deepEqual(damaged("missing-" + i, file => fs.unlinkSync(file(key)), true).errors, ["missing-private-data"]);
    }
  });

  await t.test("unexpected or shared entries never disappear from the decision", () => {
    for (const [i, dir] of ["", "saves", "saves/circuit", "saves/historical-air"].entries()) {
      assert.deepEqual(damaged("extra-" + i, file => fs.mkdirSync(file(path.join(dir, marker)))).errors, ["unexpected-entry"]);
    }
    assert.deepEqual(damaged("temporary", file => fs.writeFileSync(file(race.file + ".tmp"), marker)).errors,
      ["unexpected-entry"]);
    assert.deepEqual(damaged("linked", file => fs.linkSync(file(standard), file("saves/" + "a".repeat(24) + ".bin"))).errors,
      ["unsafe-file"]);
    assert.deepEqual(damaged("collision", file => fs.copyFileSync(file(standard), file("saves/circuit/" + id + ".bin"))).errors,
      ["duplicate-room"]);
    const misplaced = damaged("misplaced", file => fs.renameSync(file(race.file), file("saves/" + race.id + ".bin")), true);
    assert.equal(misplaced.rooms.find(row => row.error).error, "wrong-location-or-scenario");
  });

  // Even if damage predates the receipt, fail structural and reader checks.
  await t.test("truncation, trailing bytes, unknown formats and partial headers block recovery", () => {
    const broken = damaged("bytes", (file, mutate) => {
      fs.truncateSync(file(standard), 8);
      fs.appendFileSync(file(battle.file), marker);
      mutate(naval.file, room => delete room.historyVersion);
      mutate(race.file, room => room.id = marker);
    }, true);
    assert.deepEqual(broken.rooms.map(r => r.error).sort(),
      ["invalid-binary", "invalid-binary", "unsupported-format", "id-mismatch"].sort());
    const versions = damaged("versions", (_, mutate) => {
      mutate(standard, room => { delete room.saveVersion; delete room.historyVersion; delete room.definition; });
      mutate(naval.file, room => room.organization = false);
      mutate(race.file, room => room.historyVersion = 2);
      mutate(battle.file, room => room.saveVersion = room.historyVersion = 3);
    }, true);
    assert.deepEqual(versions.rooms.map(r => r.error).sort(),
      ["missing-or-invalid-definition", ...Array(3).fill("unsupported-format")]);
  });

  await t.test("a weak target reader cannot override the V02 checks", () => {
    const root = at("weak");
    fs.cpSync(plain.root, root, { recursive: true });
    const trial = { root, target: six, catalog: previous.catalogFile, historical: "off", organization: "off" };
    assert.equal(run(0, { ...trial, receipt: checksum(root) }).recovered, 1);
    const file = path.join(root, standard);
    const room = deserialize(fs.readFileSync(file));
    room.state.results = { winner: marker };
    fs.writeFileSync(file, serialize(room));
    const { createCatalog } = require(path.join(six.Core, "server/scenario-catalog.cjs"));
    createCatalog({ library: six.Library }).recover(room, room.id);
    const result = run(1, { ...trial, receipt: checksum(root) });
    assert.equal(result.rooms[0].error, "recovery-rejected");
  });

  await t.test("recovery checks replay, seat revisions, identity, access and expiry", () => {
    const history = damaged("history", (_, mutate) => {
      mutate(standard, room => room.state.results = { winner: marker });
      mutate(naval.file, room => room.history[1].flights.pop());
      mutate(race.file, room => room.history[0].actor = marker);
      mutate(battle.file, room => room.state.pending.sectorId = marker);
    }, true);
    assert.deepEqual(history.rooms.map(r => r.error), Array(4).fill("recovery-rejected"));
    const seats = damaged("seats", (_, mutate) => {
      mutate(standard, room => room.activeAt = 1);
      mutate(naval.file, room => delete room.players);
      mutate(race.file, room => room.seats.luna.revision++);
      mutate(battle.file, room => room.seats.lw.hash = "0".repeat(64));
    }, true);
    assert.deepEqual(seats.rooms.map(r => r.error).sort(),
      ["retention-expired", "invalid-seats", "invalid-seat-revision", "invalid-seat-binding"].sort());
    const denied = damaged("denied", file => {
      const access = read(file("access.json"));
      access.accounts[read(file("circuit.json")).sol].subscriptions[circuit].status = "revoked";
      write(file("access.json"), access);
      const { raf, lw } = read(file("air.json"));
      write(file("air.json"), { raf: lw, lw: raf });
    }, true);
    assert.deepEqual(denied.rooms.filter(r => r.error).map(r => r.error), ["access-unavailable", "invalid-seats"]);
    const secret = damaged("secret", file => fs.writeFileSync(file("auth.key"), "b".repeat(64)), true);
    assert.deepEqual(secret.rooms.filter(r => r.error).map(r => r.error), Array(2).fill("invalid-seat-binding"));
    assert.deepEqual(damaged("sqlite", file => fs.truncateSync(file("saves/profiles-and-invitations.sqlite"), 0), true).errors,
      ["invalid-invitation-store"]);
    const quota = damaged("quota", file => {
      const db = new DatabaseSync(file("saves/profiles-and-invitations.sqlite"));
      try { db.exec("DELETE FROM sponsored_invitations"); } finally { db.close(); }
    }, true);
    assert.deepEqual(quota.rooms.filter(r => r.error).map(r => r.error), ["invitation-mismatch"]);
  });
});
