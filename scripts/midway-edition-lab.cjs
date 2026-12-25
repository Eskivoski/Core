"use strict";

// External build tool. Neither the production runtime nor its installer accepts this format.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { newDestination, readManifest, sha256, verifyTree, write } = require("./pilot-release.cjs");
const { directory, sourcePlan, read } = require("./midway-release.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");

const inputs = {
  E01: "66db2d401a842f8edf7dba8a28460f7f7c932a6a628557004277325856d8fab7",
  E02: "426de1e04ad457e418abc70f92744edb80fa187f8be1cffb4d5769ed156d4df8"
};
const format = "eskivoski.midway.edition-lab.v1";
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

function verify(dir, digest) {
  const root = directory(dir);
  const manifest = readManifest(root, digest);
  assert.equal(manifest.format, format);
  assert.deepEqual(manifest.sources, inputs);
  verifyTree(root, manifest.files);
  for (const [active, previous] of [["E01", "E02"], ["E02", "E01"]]) {
    const catalog = createCatalog({ file: path.join(root, active + ".json") });
    assert.deepEqual(catalog.main.current.format.metadata, manifest.editions[active]);
    assert.deepEqual(catalog.context(manifest.editions[previous]).format.metadata, manifest.editions[previous]);
  }
  return { manifestSha256: digest, files: Object.keys(manifest.files).length };
}

function build(first, second, destination) {
  const out = directory(destination, true);
  const entries = new Map(), repositories = {}, editions = {};
  for (const [edition, source] of [["E01", directory(first)], ["E02", directory(second)]]) {
    const rel = path.relative(source, out);
    assert.ok(path.isAbsolute(rel) || rel.startsWith(".." + path.sep), "Keep output outside sources");
    const { input, scenario, plan } = sourcePlan(source, inputs[edition], true);
    assert.equal(scenario.scenario.version, edition === "E01" ? 4 : 5);
    repositories[edition] = input.repositories;
    editions[edition] = scenario;
    for (const [name, key] of plan) {
      const file = name.startsWith("Library/") ? edition + "/" + name : name;
      const bytes = read(source, input.files, key);
      if (entries.has(file)) assert.ok(entries.get(file).equals(bytes), "Different shared file " + file);
      entries.set(file, bytes);
    }
    const previous = edition === "E01" ? "E02" : "E01";
    entries.set(edition + ".json", encode([{ id: "midway-1942", launchBase: "./",
      libraryDir: edition + "/Library", previousLibraries: [previous + "/Library"] }]));
  }
  for (const key of ["Core", "Website"]) assert.deepEqual(repositories.E01[key], repositories.E02[key]);
  const files = Object.fromEntries([...entries.keys()].sort().map(key => [key, sha256(entries.get(key))]));
  const bytes = encode({ format, sources: inputs, repositories, editions, files });
  const dir = newDestination(out);
  for (const [name, content] of entries) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    write(file, content);
  }
  write(path.join(dir, "manifest.json"), bytes);
  return verify(dir, sha256(bytes));
}

module.exports = { verify };
if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  assert.ok((cmd === "build" && args.length === 3) || (cmd === "verify" && args.length === 2),
    "Use build E01_SOURCE E02_SOURCE OUT or verify DIR SHA256");
  console.log(JSON.stringify(cmd === "build" ? build(...args) : verify(...args)));
}
