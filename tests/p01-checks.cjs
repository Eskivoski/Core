"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { cli, midway, fixture, fingerprint, playtest } = require("./fixtures/p01/session.cjs");

function reject({ env }, args, message) {
  const result = spawnSync(process.execPath, [cli, ...args], {
    env, input: "", timeout: 30000, windowsHide: true, encoding: "utf8"
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout);
  assert.doesNotMatch(result.stdout, /Play: /);
  assert.match(result.stderr, message);
}

function draft(t) {
  const inputs = fixture(t);
  const library = path.join(inputs.root, "prepared Library");
  fs.cpSync(inputs.library, library, { recursive: true });
  const scenario = path.join(library, "scenarios", midway);
  function edit(name, changes) {
    const file = path.join(scenario, name + ".json");
    fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file)), ...changes }));
  }
  return { ...inputs, library, edit };
}

test("P01 requires explicit inputs and opt-ins and keeps scratch outside both sources", t => {
  const inputs = fixture(t);
  const { library, website } = inputs;
  reject(inputs, [], /Usage/);
  reject(inputs, [library, website, "--grouping"], /requires --organization/);
  reject(inputs, [library, website, "--data-dir", inputs.temp], /Unknown option/);
  for (const dir of [library, website]) {
    reject({ env: { ...inputs.env, TEMP: dir, TMP: dir, TMPDIR: dir } },
      [library, website], /outside Core, Library and Website/);
  }
});

test("P01 rejects extra scenarios, missing PvP and invalid content before serving a URL", t => {
  const inputs = draft(t);
  const { library, website, edit } = inputs;
  const args = [library, website];
  const extra = path.join(library, "scenarios", "other");
  fs.mkdirSync(extra);
  reject(inputs, args, /Expected only scenarios/);
  fs.rmdirSync(extra);
  edit("scenario", { modes: ["demo"] });
  reject(inputs, args, /two players/);
  edit("scenario", { modes: ["demo", "pvp"] });
  edit("objectives", { fullMinutes: 0 });
  reject(inputs, args, /Invalid scenario time limits/);
});

test("P01 cleans up incomplete staging and rejects links to unrelated data", t => {
  const inputs = fixture(t);
  const { root, library, website } = inputs;
  const partial = path.join(root, "broken Website");
  fs.mkdirSync(partial);
  fs.copyFileSync(path.join(website, "index.html"), path.join(partial, "index.html"));
  reject(inputs, [library, partial], /policies.html/);
  fs.cpSync(website, partial, { recursive: true });
  fs.symlinkSync(inputs.temp, path.join(partial, "assets", "private"), "junction");
  reject(inputs, [library, partial], /independent files/);
});

test("P01 keeps a prepared definition and private site on restart, then shuts down on EOF",
  { timeout: 60000 }, async t => {
    const inputs = draft(t);
    const { library, edit } = inputs;
    const original = fingerprint(library);
    edit("objectives", { fullMinutes: 400, demoMinutes: 300 });
    assert.notEqual(fingerprint(library), original);
    await playtest(t, inputs, ["--organization"], async p => {
      for (const name of ["catalog.json", "access.json", "p1.json", "auth.key", "saves/profiles-and-invitations.sqlite",
        "scripts/stage-pilot.cjs", "library/scenarios/" + midway + "/scenario.json"]) {
        assert.equal((await fetch(p.home + name)).status, 404);
      }
      const post = (route, data, cookie = "") => fetch(p.base + "api/" + route, {
        method: "POST", headers: { "Content-Type": "application/json", "X-Midway": "1", Cookie: cookie },
        body: JSON.stringify(data)
      });
      const verify = (email, token) => post("access/email/verify", { email, token });
      assert.equal((await verify("other@example.test", "123456")).status, 400);
      assert.equal((await verify("host@example.test", "999999")).status, 400);
      const login = await verify("host@example.test", "123456");
      assert.equal(login.status, 200);
      const cookie = login.headers.get("set-cookie").split(";")[0];
      const created = await post("partidas", { scenarioId: midway, mode: "pvp", speed: 1, side: "us" }, cookie);
      assert.equal(created.status, 201);
      const { id } = await created.json();
      const state = await (await fetch(p.base + "api/partida/" + id + "/estado", { headers: { Cookie: cookie } })).json();
      assert.equal(state.definition.sha256, p.expected);
      assert.ok(state.game.organization);
      assert.equal(state.game.operationalGroups, undefined);
      edit("objectives", { fullMinutes: 401 });
      await p.restart();
      assert.notEqual(fingerprint(library), p.expected);
      const config = await (await fetch(p.base + "midway-configuration.js")).text();
      assert.ok(config.includes(p.expected));
      assert.match(config, /"fullMinutes":400,"demoMinutes":300/);
    }, "eof");
  });
