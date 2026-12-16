"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");

const windows = process.platform === "win32";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");

function requireFile(file, entry = fs.lstatSync(file)) {
  if (!entry.isFile() || entry.nlink !== 1) throw new Error("Expected an independent regular file: " + file);
  return entry;
}

function requireDirectory(directory) {
  if (!fs.lstatSync(directory).isDirectory()) throw new Error("Expected an unlinked directory: " + directory);
}

// Inspect each component before normalizing ".." or following a junction.
function location(input, kind) {
  const root = path.parse(input).root;
  if (windows && root && !/^[a-z]:[\\/]$/i.test(root)) throw new Error("Use a local drive path");
  const parts = input.slice(root.length).split(windows ? /[\\/]/ : "/").filter(Boolean);
  for (const part of parts) {
    if (windows && part !== "." && part !== ".." &&
        (/[. ]$|:/.test(part) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part))) {
      throw new Error("Unsafe path component: " + part);
    }
  }
  const name = kind === "directory" ? null : parts.pop();
  if (kind !== "directory" && (!name || name === "." || name === "..")) throw new Error("Missing file or directory name");
  let directory = root || process.cwd();
  for (const part of parts) {
    directory = path.join(directory, part);
    requireDirectory(directory);
  }
  directory = fs.realpathSync.native(directory);
  if (kind === "directory") return directory;
  const file = path.join(directory, name);
  if (kind === "proposal") {
    requireFile(file);
    return fs.realpathSync.native(file);
  }
  if (fs.lstatSync(file, { throwIfNoEntry: false })) throw new Error("Destination already exists: " + file);
  return file;
}

function contains(root, child) {
  const relative = path.relative(root, child);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function locations(source, proposal, target) {
  const library = location(source, "directory");
  const file = location(proposal, "proposal");
  const destination = location(target, "new");
  if (contains(library, file) || contains(library, destination) || contains(destination, library) ||
      contains(destination, file)) throw new Error("Use separate, non-overlapping paths outside the source Library");
  return { library, file, destination };
}

// Core's definition intentionally ignores formatting, unused data and some
// presentation details. Track the working tree separately by bytes. A
// single-scenario source excludes other scenario trees before any traversal.
function inventory(root, skipGit = false, scenarioId) {
  const entries = new Map();
  function visit(relative) {
    const directory = path.join(root, relative);
    requireDirectory(directory);
    for (const name of fs.readdirSync(directory)) {
      if (skipGit && !relative && name === ".git") continue;
      if (scenarioId && relative === "scenarios/" && name !== scenarioId) continue;
      const key = relative + name;
      const file = path.join(root, key);
      const entry = fs.lstatSync(file);
      if (entry.isDirectory()) {
        entries.set(key, null);
        visit(key + "/");
      } else {
        requireFile(file, entry);
        entries.set(key, hash(fs.readFileSync(file)));
      }
    }
  }
  visit("");
  return entries;
}

function readData(root, entries, key) {
  if (!entries.get(key)) throw new Error("Missing design file: " + key);
  const file = path.join(root, key);
  const entry = requireFile(file);
  if (!windows && (entry.mode & 0o111)) throw new Error("Executable design file: " + key);
  const bytes = fs.readFileSync(file);
  if (hash(bytes) !== entries.get(key)) throw new Error("Source changed: " + key);
  return bytes;
}

// Remove only our own paths. An unexpected entry must survive a rollback
// without preventing cleanup of unrelated files in the other directories.
function rollback(destination, created) {
  let failure;
  const paths = [["", null], ...created];
  for (const [key, digest] of paths.reverse()) {
    const file = path.join(destination, key);
    try {
      if (digest === null) fs.rmdirSync(file);
      else fs.unlinkSync(file);
    } catch (error) {
      if (error.code !== "ENOENT") failure ??= error;
    }
  }
  return failure;
}

// mkdir and wx are exclusive even on systems where rename replaces a target.
// Register each file before writing so a short write can also be rolled back.
function writeCopy(destination, files, verify) {
  const created = new Map();
  function makeDirectory(key) {
    if (created.has(key)) return;
    const parent = path.posix.dirname(key);
    if (parent !== ".") makeDirectory(parent);
    fs.mkdirSync(path.join(destination, key), { mode: 0o700 });
    created.set(key, null);
  }
  fs.mkdirSync(destination, { mode: 0o700 });
  try {
    for (const [key, bytes] of files) {
      makeDirectory(path.posix.dirname(key));
      const descriptor = fs.openSync(path.join(destination, key), "wx", 0o600);
      try {
        created.set(key, hash(bytes));
        fs.writeFileSync(descriptor, bytes);
      } finally {
        fs.closeSync(descriptor);
      }
    }
    if (!isDeepStrictEqual(inventory(destination), created)) throw new Error("Design copy byte check failed");
    return verify();
  } catch (error) {
    const failure = rollback(destination, created);
    if (failure) throw new Error(error.message + ". Incomplete cleanup: " + failure.message);
    throw error;
  }
}

module.exports = { locations, inventory, readData, writeCopy };
