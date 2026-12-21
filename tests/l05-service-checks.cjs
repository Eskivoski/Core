"use strict";

const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { definition, service } = require("./fixtures/l05/service.cjs");

const hash = data => createHash("sha256").update(data).digest("hex");

test("Runtime rehearsal rejects bad paths, the wrong definition and altered bytes before booting Core", async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "l05-checks-"));
  const runtime = path.join(temp, "runtime");
  const scratch = path.join(temp, "scratch");
  const original = { ...process.env };
  t.after(() => {
    for (const key of ["TMP", "TEMP", "TMPDIR", "MIDWAY_RUNTIME_DIR", "MIDWAY_RUNTIME_SHA256"]) {
      if (original[key] === undefined) delete process.env[key];
      else process.env[key] = original[key];
    }
    fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5 });
  });

  const entry = "Core/server/midway-service.cjs";
  const script = 'require("node:fs").writeFileSync("started", "unexpected");';
  const manifest = JSON.stringify({ format: "eskivoski.midway.runtime.v1",
    scenario: { definition: { sha256: definition } }, files: { [entry]: hash(script) } });
  fs.mkdirSync(scratch);
  fs.mkdirSync(path.join(runtime, "Core/server"), { recursive: true });
  fs.mkdirSync(path.join(runtime, "Website"));
  fs.writeFileSync(path.join(runtime, entry), script);
  fs.writeFileSync(path.join(runtime, "manifest.json"), manifest);

  async function reject(dir, workspace, reason) {
    process.env.MIDWAY_RUNTIME_DIR = dir;
    process.env.TMP = process.env.TEMP = process.env.TMPDIR = workspace;
    await assert.rejects(service(() => assert.fail("Unexpected service start")), reason);
    assert.equal(fs.existsSync(path.join(runtime, "started")), false);
    assert.deepEqual(fs.readdirSync(scratch), []);
  }

  await reject("runtime", scratch, /absolute path/);
  await reject(runtime, runtime, /outside the installation/);
  process.env.MIDWAY_RUNTIME_SHA256 = hash("wrong");
  await reject(runtime, scratch, /Unexpected runtime manifest digest/);
  const wrongDefinition = JSON.parse(manifest);
  wrongDefinition.scenario.definition.sha256 = hash(definition);
  const wrongManifest = JSON.stringify(wrongDefinition);
  fs.writeFileSync(path.join(runtime, "manifest.json"), wrongManifest);
  process.env.MIDWAY_RUNTIME_SHA256 = hash(wrongManifest);
  await reject(runtime, scratch, /Unexpected Midway definition/);
  fs.writeFileSync(path.join(runtime, "manifest.json"), manifest);
  process.env.MIDWAY_RUNTIME_SHA256 = hash(manifest);
  fs.appendFileSync(path.join(runtime, entry), "\n");
  await reject(runtime, scratch, /Unexpected runtime files or bytes/);
  assert.equal(fs.readFileSync(path.join(runtime, entry), "utf8"), script + "\n");
});
