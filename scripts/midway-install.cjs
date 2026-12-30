"use strict";

const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual, parseArgs } = require("node:util");

const tools = path.dirname(__dirname);
const verifier = path.join(__dirname, "midway-release.cjs");
const fail = message => { throw new Error(message); };
const stat = file => fs.lstatSync(file, { bigint: true, throwIfNoEntry: false });
const identity = info => info && [info.dev, info.ino, info.birthtimeNs].join(":");

function directory(dir) {
  const info = stat(dir);
  if (!info?.isDirectory() || info.isSymbolicLink()) fail("Expected an independent directory");
  return identity(info);
}

function checkParents(dir) {
  for (let current = dir; ; current = path.dirname(current)) {
    directory(current);
    if (path.dirname(current) === current) break;
  }
  if (path.relative(dir, fs.realpathSync.native(dir))) fail("Use the canonical directory path");
}

function absolute(value) {
  const root = path.parse(value).root;
  const parts = value.slice(root.length).split(path.sep === "\\" ? /[\\/]/ : "/");
  if (!path.isAbsolute(value) || parts.some(part => part === "." || part === "..") ||
      (process.platform === "win32" && (!/^[a-z]:[\\/]$/i.test(root) ||
        parts.some(part => /:|[. ]$/.test(part))))) fail("Use absolute local paths without dot segments");
  return path.resolve(value);
}

function separate(a, b) {
  const relative = path.relative(a, b);
  return path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep);
}

function emptyTarget(out) {
  if (!stat(out)) return undefined;
  const id = directory(out);
  if (fs.readdirSync(out).length) fail("Destination is occupied");
  return id;
}

function verify(dir, sha256, phase) {
  checkParents(__dirname);
  const info = stat(verifier);
  if (!info?.isFile() || info.nlink !== 1n) fail("Missing or linked trusted Midway verifier");
  const result = spawnSync(process.execPath, [verifier, "verify", "--dir", dir, "--sha256", sha256], {
    cwd: tools, encoding: "utf8", windowsHide: true, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, NODE_PATH: "", NODE_OPTIONS: "" }
  });
  let receipt;
  try { receipt = JSON.parse(result.stdout); } catch { /* Treat invalid output as failure. */ }
  if (result.error || result.status !== 0 || receipt?.manifestSha256 !== sha256) {
    fail("Midway verification failed during " + phase);
  }
  // An explicit 6/5 installation must never silently stage a 4/3-only package.
  // L03 has checked the complete identity and both resolved definitions.
  if (process.env.MIDWAY_V07_RULES === "1" && !receipt.scenarioV07) {
    fail("Missing verified Midway 6/5 definition during " + phase);
  }
}

// L03 owns the inventory and byte policy. Observe filesystem identity as
// well so that even a same-byte replacement during a copy stops promotion.
function snapshot(root) {
  checkParents(root);
  const entries = new Map();
  function visit(relative) {
    const file = path.join(root, relative);
    const info = stat(file);
    if (!info || info.isSymbolicLink() ||
        !(info.isDirectory() || (info.isFile() && info.nlink === 1n))) fail("Linked or special entry");
    entries.set(relative, {
      id: identity(info), directory: info.isDirectory(),
      size: info.size, modified: info.mtimeNs, changed: info.ctimeNs
    });
    if (info.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(relative, name));
    }
  }
  visit("");
  return entries;
}

function unchanged(root, before) {
  if (!isDeepStrictEqual(snapshot(root), before)) fail("Tree changed during installation");
}

function copy(source, staged, entries, owned) {
  for (const [relative, entry] of entries) {
    const target = path.join(staged, relative);
    if (entry.directory) {
      fs.mkdirSync(target, { mode: 0o700 });
      owned.set(relative, directory(target));
      continue;
    }
    const input = path.join(source, relative);
    const fd = fs.openSync(input, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      const current = fs.fstatSync(fd, { bigint: true });
      if (!current.isFile() || current.nlink !== 1n || identity(current) !== entry.id) {
        fail("Source changed during copy");
      }
      const output = fs.openSync(target, "wx", 0o600);
      try {
        owned.set(relative, identity(fs.fstatSync(output, { bigint: true })));
        fs.writeFileSync(output, fs.readFileSync(fd));
      } finally {
        fs.closeSync(output);
      }
    } finally {
      fs.closeSync(fd);
    }
  }
}

// Check parents before children. Remove children before parents. A foreign
// addition prevents rmdir and remains available for manual recovery.
function discard(root, owned) {
  const paths = [];
  for (const [relative, id] of owned) {
    const file = path.join(root, relative);
    const info = stat(file);
    if (!info) continue;
    if (identity(info) !== id || info.isSymbolicLink()) fail("Cannot safely clean changed installation");
    paths.push({ file, directory: info.isDirectory() });
  }
  for (const item of paths.reverse()) {
    if (item.directory) fs.rmdirSync(item.file);
    else fs.unlinkSync(item.file);
  }
}

function install(source, out, digest) {
  if (![undefined, "0", "1"].includes(process.env.MIDWAY_V07_RULES)) fail("Invalid MIDWAY_V07_RULES");
  if (!/^[a-f0-9]{64}$/.test(digest)) fail("Expected the external manifest SHA-256");
  const parent = path.dirname(out);
  checkParents(source);
  checkParents(parent);
  if (stat(out)) checkParents(out);
  for (const [a, b] of [[source, out], [source, tools], [out, tools]]) {
    if (!separate(a, b) || !separate(b, a)) fail("Source, destination and tools must be disjoint");
  }
  const original = emptyTarget(out);
  const parentId = directory(parent);
  const before = snapshot(source);
  verify(source, digest, "source preflight");
  unchanged(source, before);
  checkParents(parent);
  if (directory(parent) !== parentId) fail("Destination parent changed");

  const temp = fs.mkdtempSync(path.join(parent, ".midway-install-"));
  const tempId = directory(temp);
  const staged = path.join(temp, "ready");
  const saved = path.join(temp, "empty");
  let parked = false;
  let published = false;
  let complete = false;
  const owned = new Map();
  function checkWorkspace() {
    checkParents(parent);
    if (directory(parent) !== parentId || directory(temp) !== tempId) fail("Workspace changed");
  }
  try {
    copy(source, staged, before, owned);
    const prepared = snapshot(staged);
    verify(staged, digest, "staging");
    unchanged(source, before);
    verify(source, digest, "source recheck");
    unchanged(source, before);
    unchanged(staged, prepared);
    checkWorkspace();
    if (emptyTarget(out) !== original) fail("Destination changed during installation");

    // Windows cannot rename over an empty directory. Keep it for rollback.
    if (original) {
      fs.renameSync(out, saved);
      parked = true;
      if (emptyTarget(saved) !== original) fail("Destination changed during promotion");
    }
    fs.renameSync(staged, out);
    published = true;
    const installed = snapshot(out);
    verify(out, digest, "destination");
    unchanged(out, installed);
    unchanged(source, before);
    checkWorkspace();
    if (directory(out) !== owned.get("")) fail("Installed directory changed");
    complete = true;
    return { manifestSha256: digest };
  } finally {
    checkWorkspace();
    if (!complete) {
      try {
        discard(published ? out : staged, owned);
      } catch {
        if (!fs.readdirSync(temp).length) fs.rmdirSync(temp);
        fail("Cleanup blocked by changed files or permissions. Inspect destination and staging area");
      }
    }
    if (parked) {
      if (directory(saved) !== original) fail("Original directory changed");
      if (complete) fs.rmdirSync(saved);
      else {
        if (stat(out)) fail("Cannot safely restore original directory");
        fs.renameSync(saved, out);
      }
    }
    fs.rmdirSync(temp);
  }
}

function main(args) {
  const options = Object.fromEntries(["source", "out", "sha256"].map(key => [key, { type: "string", multiple: true }]));
  const { values } = parseArgs({ options, args });
  for (const key of Object.keys(options)) {
    if (values[key]?.length !== 1 || !values[key][0]) fail("Supply --" + key + " exactly once");
  }
  return install(absolute(values.source[0]), absolute(values.out[0]), values.sha256[0]);
}

try {
  console.log(JSON.stringify(main(process.argv.slice(2))));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
