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
const pairedFormat = "eskivoski.midway.paired.v1";
const pairedInputs = {
  E01: "4eb246397a3057d37ceefef87472de819f95c11bc572dff8dad62fe99b55d4bc",
  E02: "ad58d721288f01e4d10b0bde2c518ab79371b2168b17efcb9d77ce120cb3379d"
};
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + "\n");

function verify(dir, digest, paired = false) {
  if (paired) assert.equal(digest, "95f4cb669fa8ada698a565a983196b2305f52a4c3c097ccafd6b66a86dd3bddf", "Unrecognized paired candidate");
  const root = directory(dir);
  const manifest = readManifest(root, digest);
  assert.equal(manifest.format, paired ? pairedFormat : format);
  assert.deepEqual(manifest.sources, paired ? pairedInputs : inputs);
  verifyTree(root, manifest.files);
  for (const [active, previous] of [["E01", "E02"], ["E02", "E01"]]) {
    const catalog = createCatalog(paired ? { library: path.join(root, active, "Library"), pairedEdition: active }
      : { file: path.join(root, active + ".json") });
    assert.deepEqual(catalog.main.current.format.metadata, manifest.editions[active]);
    assert.deepEqual(catalog.context(manifest.editions[previous]).format.metadata, manifest.editions[previous]);
  }
  return { manifestSha256: digest, files: Object.keys(manifest.files).length };
}

function build(first, second, destination, paired = false) {
  const sources = paired ? pairedInputs : inputs;
  const out = directory(destination, true);
  const entries = new Map(), repositories = {}, editions = {};
  for (const [edition, source] of [["E01", directory(first)], ["E02", directory(second)]]) {
    const rel = path.relative(source, out);
    assert.ok(path.isAbsolute(rel) || rel.startsWith(".." + path.sep), "Keep output outside sources");
    const { input, scenario, plan } = sourcePlan(source, sources[edition], true);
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
    if (!paired) entries.set(edition + ".json", encode([{ id: "midway-1942", launchBase: "./",
      libraryDir: edition + "/Library", previousLibraries: [previous + "/Library"] }]));
  }
  for (const key of ["Core", "Website"]) assert.deepEqual(repositories.E01[key], repositories.E02[key]);
  const files = Object.fromEntries([...entries.keys()].sort().map(key => [key, sha256(entries.get(key))]));
  const bytes = encode({ format: paired ? pairedFormat : format, sources, repositories, editions, files });
  const dir = newDestination(out);
  for (const [name, content] of entries) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    write(file, content);
  }
  write(path.join(dir, "manifest.json"), bytes);
  return verify(dir, sha256(bytes), paired);
}

module.exports = { verify };
if (require.main === module) {
  const [cmd, ...args] = process.argv.slice(2);
  const building = ["build", "build-pair"].includes(cmd);
  assert.ok((building && args.length === 3) || (["verify", "verify-pair"].includes(cmd) && args.length === 2),
    "Use build[-pair] E01_SOURCE E02_SOURCE OUT or verify[-pair] DIR SHA256");
  console.log(JSON.stringify((building ? build : verify)(...args, cmd.endsWith("-pair"))));
}
