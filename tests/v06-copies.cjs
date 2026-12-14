"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");

// Independent expectations for the two reviewed source exports. No Git
// checkout, packaging or deployment is performed by this test.
const pins = {
  V06_PREVIOUS: {
    Core: ["7b11a51d0d1d8b005d289b8fa7fd3721c43ef9a9", "b24faa4951db39248cfe656c4d60d4079619c9193340a85dc3a904e3328e35e9"],
    Website: ["4abb15cff5705537bfc53bd14e5bd922f83cec33", "7a972ccf50e8b6b179406e689753beaae6c689510c6ce0b85b2fa556fd227dc6"],
    Library: ["86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88", "313593ae7b0cbd92fcf75decd086f81ab1de3fb9af819e2f1f5dc686b7b4baa3"]
  },
  V06_CANDIDATE: {
    Core: ["1e32482190e807b40f20a97e59e6e9efd043c59e", "767cbde3e152f196eaa60433ad5a54c94a29e2f21e4e5cf9ca8f4734cf3b969f"],
    Website: ["efa1728231949df006fd959ad082a982ca4023a8", "8fb0931e6f6729520a02315483c1c3a2547ee720c14453d88a8083c03a912421"],
    Library: ["6ab9810c555171619bfdcbc914edb0526456d0c6", "797d3d91ac8c9e83295e5e22f2cec2bd75495e2d85d8a246381c66b604013b8d"]
  }
};

const read = file => JSON.parse(fs.readFileSync(file, "utf8"));
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

function inventory(root) {
  const files = Object.create(null);
  function visit(name) {
    const file = path.join(root, name);
    const stat = fs.lstatSync(file);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(file)) visit(name ? name + "/" + child : child);
    } else {
      assert.ok(stat.isFile() && stat.nlink === 1, "Expected independent regular files");
      files[name] = sha(fs.readFileSync(file));
    }
  }
  visit("");
  return files;
}

function digest(files) {
  return sha(Object.keys(files).sort().map(key => key + "\0" + files[key] + "\n").join(""));
}

function exportRoot(key) {
  assert.ok(process.env[key], "Set " + key + " to a verified pilot export (see docs/v06-rollback.md)");
  const root = path.resolve(process.env[key]);
  const relative = path.relative(fs.realpathSync(root), fs.realpathSync(os.tmpdir()));
  assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
    "Keep temporary data outside both exports");
  return root;
}

function release(key) {
  const root = fs.realpathSync(exportRoot(key));
  assert.deepEqual(fs.readdirSync(root).sort(), ["Core", "Library", "Website", "manifest.json"]);
  const file = path.join(root, "manifest.json");
  assert.ok(fs.lstatSync(file).isFile(), "Missing manifest file");
  const bytes = fs.readFileSync(file);
  const manifest = JSON.parse(bytes);
  assert.equal(manifest.schema, 1, "Expected pilot manifest schema 1");
  const source = {};
  for (const [repo, [commit, hash]] of Object.entries(pins[key])) {
    assert.equal(manifest.repositories?.[repo]?.commit, commit, key + " " + repo + " commit");
    source[repo] = path.join(root, repo);
    assert.equal(digest(inventory(source[repo])), hash, key + " " + repo + " content");
  }
  return { ...source, manifest: sha(bytes) };
}

// Invoke only the trusted checkout's V05 verifier. Its receipt covers the
// full inventory and the externally pinned manifest, including Git IDs.
function verifiedExport(key) {
  const root = exportRoot(key);
  const manifest = process.env[key + "_SHA256"];
  assert.ok(/^[a-f0-9]{64}$/.test(manifest), "Set " + key + "_SHA256 to the trusted manifest SHA-256");
  const tool = require.resolve("../scripts/pilot-release.cjs");
  const result = spawnSync(process.execPath, [tool, "verify", "--dir", root, "--sha256", manifest],
    { encoding: "utf8", timeout: 30000, windowsHide: true });
  assert.ifError(result.error);
  assert.equal(result.status, 0, key + " failed V05 verification: " + result.stderr.trim());
  const { manifestSha256, fileCount } = JSON.parse(result.stdout);
  assert.equal(manifestSha256, manifest);
  const bytes = fs.readFileSync(path.join(root, "manifest.json"));
  assert.equal(sha(bytes), manifest);
  const { scenarios, repositories } = JSON.parse(bytes);
  const source = { root, manifest, fileCount, scenarios, repositories };
  for (const name of ["Core", "Website", "Library"]) source[name] = path.join(root, name);
  return source;
}

// The receipt lives with the test controller, never inside the copy being
// assessed. Include private bindings and SQLite, not just discoverable games.
const required = ["access.json", "auth.key", "p1.json", "circuit.json", "air.json",
  "saves/profiles-and-invitations.sqlite"];

function verify({ root, files, rooms }) {
  const expected = [...required, ...rooms.map(room => room.file)].sort();
  assert.ok(same(Object.keys(files).sort(), expected), "Unexpected or incomplete stopped inventory");
  assert.ok(same(inventory(root), files), "Copy does not match stopped inventory");
}

function copy(snapshot, root, rooms = snapshot.rooms) {
  verify(snapshot);
  const files = Object.create(null);
  fs.mkdirSync(root, { mode: 0o700 });
  for (const name of [...required, ...rooms.map(room => room.file)]) {
    const target = path.join(root, name);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(snapshot.root, name), target, fs.constants.COPYFILE_EXCL);
    files[name] = snapshot.files[name];
  }
  const result = { root, files, rooms };
  verify(result);
  return result;
}

function holdAir(snapshot, root) {
  const rooms = snapshot.rooms.filter(room => !room.file.startsWith("saves/historical-air/"));
  assert.ok(rooms.length < snapshot.rooms.length);
  return copy(snapshot, root, rooms);
}

function reunite(latest, held, root) {
  verify(held);
  for (const room of held.rooms) {
    const current = latest.rooms.find(item => item.id === room.id);
    if (room.file.startsWith("saves/historical-air/")) assert.ok(!current, "Conflicting room");
    else assert.equal(current?.file, room.file, "Lost compatible room");
  }
  const result = copy(latest, root);
  for (const room of held.rooms) {
    if (!room.file.startsWith("saves/historical-air/")) continue;
    const file = path.join(root, room.file);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.copyFileSync(path.join(held.root, room.file), file, fs.constants.COPYFILE_EXCL);
    result.files[room.file] = held.files[room.file];
    result.rooms = [...result.rooms, room];
  }
  verify(result);
  return result;
}

module.exports = { read, inventory, digest, release, verifiedExport, verify, copy, holdAir, reunite };
