"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const v8 = require("node:v8");
const { test } = require("node:test");
const { digest } = require("../server/authorization/policy.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");

const library = process.env.LIBRARY_DIR || path.resolve(__dirname, "../../Library");
const scenarioId = "midway-1942";
const expiresAt = Date.now() + 3600000;
const paid = { status: "approved", expiresAt };
const hostReference = randomBytes(32).toString("hex");
const freeReference = randomBytes(32).toString("hex");
const guestReference = randomBytes(32).toString("hex");
const replacementReference = randomBytes(32).toString("hex");

async function start(store, dataDir, base = "", previous = "", serverFile = path.join(__dirname, "../server/server.cjs")) {
  const child = spawn(process.execPath, [serverFile], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", PUBLIC_ORIGIN: "",
      PUBLIC_BASE_PATH: base, PREVIOUS_BASE_PATHS: previous, TRUSTED_PROXY_IP: "",
      LIBRARY_DIR: library, SCENARIO_ID: scenarioId, MIDWAY_ACCESS_FILE: store,
      MIDWAY_PILOT_LOGIN: "1", DATA_DIR: dataDir },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const origin = await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(output || "Server did not start"));
    }, 5000);
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", code => { clearTimeout(timeout); reject(new Error("Server exited: " + code + "\n" + output)); });
    child.stderr.on("data", chunk => { output += chunk; });
    child.stdout.on("data", chunk => {
      output += chunk;
      const url = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (url) { clearTimeout(timeout); resolve(url); }
    });
  });
  return {
    origin, base,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, "close");
      child.kill();
      await closed;
    }
  };
}

function request(server, route, { data, cookies = [], oldPath = false } = {}) {
  const headers = {};
  if (cookies.length) headers.Cookie = cookies.join("; ");
  if (data) Object.assign(headers, { "Content-Type": "application/json", "X-Midway": "1" });
  return fetch(server.origin + (oldPath ? "" : server.base) + route, {
    method: data ? "POST" : "GET", headers,
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(3000)
  });
}

function cookie(response) {
  return response.headers.get("set-cookie").split(";")[0];
}

async function signIn(server, reference) {
  const response = await request(server, "/api/access/session", { data: { reference } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  return cookie(response);
}

function createRoom(server, mode, account) {
  return request(server, "/api/partidas", { data: { mode, side: "us", speed: 1 }, cookies: account ? [account] : [] });
}

function action(server, api, cookies, snapshot, cmd) {
  return request(server, api + "/orden", {
    cookies, data: { cmd, epoch: snapshot.epoch, revision: snapshot.revision, id: randomUUID() }
  });
}

test("Midway resolves unique content IDs, constrains overrides and keeps balance off the browser projection", t => {
  const scenario = loadScenario(library, scenarioId);
  assert.equal(scenario.manifest.id, scenarioId);
  assert.equal(scenario.elements.size, 67);
  assert.equal(scenario.elements.get("midway-1942.instance.tone-e13a-2"), "ww2-pacific.e13a");
  assert.equal(scenario.deployment.groups.find(group => group.id === "tone-e13a-2").firstLaunchAt, 30);
  const { engine, clientScript } = createSimulation(scenario);
  assert.equal(engine.TYPES.e13a.defense, 0.1);
  assert.equal(engine.TYPES.e13a.fuel, 300);
  assert.deepEqual(engine.MAP, { width: 275, height: 200 });
  assert.match(scenario.artwork.carrier, /^M/i);
  assert.match(scenario.artwork.e13a, /^M/i);
  assert.doesNotMatch(clientScript, /"defense"|tone-e13a-2/);

  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "midway-library-"));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  const directories = ["units", "scenarios"];
  if (fs.existsSync(path.join(library, "assets", "midway"))) directories.push("assets");
  for (const dir of directories) {
    fs.cpSync(path.join(library, dir), path.join(copy, dir), { recursive: true });
  }
  const deploymentFile = path.join(copy, "scenarios/midway-1942/deployment/units.json");
  const deployment = JSON.parse(fs.readFileSync(deploymentFile));
  const rewrite = () => fs.writeFileSync(deploymentFile, JSON.stringify(deployment));
  deployment.unitOverrides = { "ww2-pacific.e13a": { fuel: 290 } };
  rewrite();
  assert.equal(createSimulation(loadScenario(copy, scenarioId)).engine.TYPES.e13a.fuel, 290);
  assert.equal(loadScenario(library, scenarioId).units["ww2-pacific.e13a"].fuel, 300);
  deployment.unitOverrides["ww2-pacific.e13a"].id = "changed";
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Invalid unit override/);
  delete deployment.unitOverrides;
  deployment.groups[0].id = deployment.surface[0].id;
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Duplicate content ID/);
  deployment.groups[0].id = "different-instance";
  deployment.groups[0].typeId = "ww2-pacific.missing";
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Unknown unit ID/);
});

test("the IC 004 ZIP's actual binary saves resume with their original seat and a verified account binding",
  { skip: !process.env.MIDWAY_LEGACY_SERVER, timeout: 15000 }, async t => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "midway-original-saves-"));
    const file = path.join(dataDir, "access.json");
    let server = await start(file, dataDir, "", "", process.env.MIDWAY_LEGACY_SERVER);
    t.after(async () => { await server.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });
    const cases = [];
    for (const mode of ["demo", "ai", "pvp"]) {
      const created = await createRoom(server, mode);
      assert.equal(created.status, 201);
      const { id } = await created.json();
      const api = "/api/partida/" + id;
      const hostSeat = [cookie(created)];
      const { invite } = await (await request(server, api + "/estado", { cookies: hostSeat })).json();
      const players = { us: "legacy-host" };
      let guestSeat;
      if (mode === "pvp") {
        const joined = await request(server, api + "/entrar", { data: { invite } });
        assert.equal(joined.status, 200);
        players.jp = "legacy-guest";
        guestSeat = [cookie(joined)];
      }
      for (const seat of [hostSeat, guestSeat].filter(Boolean)) {
        const snapshot = await (await request(server, api + "/estado", { cookies: seat })).json();
        assert.equal((await action(server, api, seat, snapshot, { kind: "ready" })).status, 200);
      }
      cases.push({ id, api, mode, players, hostSeat, guestSeat });
    }

    await server.stop();
    fs.writeFileSync(file, JSON.stringify({
      schemaVersion: 1,
      accounts: {
        "legacy-host": { enabled: true, subscriptions: { [scenarioId]: paid } },
        "legacy-guest": { enabled: true }
      },
      references: {
        [digest(hostReference)]: { accountId: "legacy-host", expiresAt },
        [digest(guestReference)]: { accountId: "legacy-guest", expiresAt }
      },
      legacyRooms: Object.fromEntries(cases.map(({ id, players }) => [id, players]))
    }));
    server = await start(file, dataDir);
    const host = await signIn(server, hostReference);
    const guest = await signIn(server, guestReference);
    for (const { api, mode, hostSeat, guestSeat } of cases) {
      const resumes = guestSeat ? [[host, hostSeat, "us"], [guest, guestSeat, "jp"]] : [[host, hostSeat, "us"]];
      for (const [account, seat, side] of resumes) {
        const state = await request(server, api + "/estado", { cookies: [account, ...seat] });
        assert.equal(state.status, 200);
        const snapshot = await state.json();
        assert.equal(snapshot.mode, mode);
        assert.equal(snapshot.game.human, side);
        assert.equal(snapshot.game.phase, "play");
      }
    }
  });

test("the extracted IC 004 and the Library-backed pilot reach the same final state in all modes",
  { skip: !process.env.MIDWAY_LEGACY_SERVER, timeout: 15000 }, () => {
    const original = require(path.join(path.dirname(process.env.MIDWAY_LEGACY_SERVER), "simulation.cjs")).engine;
    const pilot = createSimulation(loadScenario(library, scenarioId)).engine;
    function run(engine, demo, human, computerSide) {
      let seed = 1642;
      const rng = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const game = engine.create({ human, computerSide, demo, rng });
      game.randomState = 1642;
      assert.equal(engine.start(game), true);
      for (let tick = 0; tick < 4 * 430 && game.phase === "play"; tick++) engine.tick(game);
      assert.equal(game.phase, "end");
      const { rng: ignore, ...state } = game;
      return state;
    }
    for (const [mode, side, opponent] of [
      ["demo", "us", "jp"], ["demo", "jp", "us"], ["ai", "us", "jp"], ["ai", "jp", "us"], ["pvp", "us", null]
    ]) {
      assert.ok(isDeepStrictEqual(run(pilot, mode === "demo", side, opponent),
        run(original, mode === "demo", side, opponent)), "Different final state in " + mode + "/" + side);
    }
  });

test("three modes use isolated access rules, and saved seats survive restart and base-path migration", { timeout: 20000 }, async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "midway-access-"));
  const file = path.join(dataDir, "access.json");
  const fixture = {
    schemaVersion: 1,
    accounts: {
      "acct-host": { enabled: true, subscriptions: { [scenarioId]: paid } },
      "acct-free": { enabled: true },
      "acct-guest": { enabled: true, subscriptions: { "another-scenario": paid } }
    },
    references: Object.fromEntries([
      [hostReference, "acct-host"], [freeReference, "acct-free"], [guestReference, "acct-guest"],
      [replacementReference, "acct-host"]
    ].map(([ref, accountId]) => [digest(ref), { accountId, expiresAt }]))
  };
  function saveFixture() {
    fs.writeFileSync(file + ".next", JSON.stringify(fixture), { mode: 0o600 });
    fs.renameSync(file + ".next", file);
  }
  saveFixture();
  let server = await start(file, dataDir);
  t.after(async () => { await server.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  assert.equal((await createRoom(server, "demo")).status, 403);
  assert.equal((await request(server, "/access.json")).status, 404);
  assert.equal((await request(server, "/server/authorization/policy.cjs")).status, 404);
  assert.equal((await request(server, "/api/access/session", { data: { reference: "invalid" } })).status, 403);
  const [host, free, guest] = await Promise.all([hostReference, freeReference, guestReference].map(ref => signIn(server, ref)));
  for (const [account, modes] of [[host, ["demo", "ai", "pvp"]], [free, ["demo"]], [guest, ["demo"]]]) {
    const response = await request(server, "/api/access", { cookies: [account] });
    assert.deepEqual((await response.json()).modes, modes);
  }
  for (const mode of ["ai", "pvp"]) assert.equal((await createRoom(server, mode, free)).status, 403);

  const rooms = {};
  for (const [mode, account] of [["demo", free], ["ai", host], ["pvp", host], ["pvp", host]]) {
    const response = await createRoom(server, mode, account);
    assert.equal(response.status, 201);
    const { id } = await response.json();
    const api = "/api/partida/" + id;
    const hostSeat = [account, cookie(response)];
    const state = await (await request(server, api + "/estado", { cookies: hostSeat })).json();
    assert.deepEqual(state.scenario, { id: scenarioId, version: 1, ruleset: "aeronaval.midway", rulesVersion: 1 });
    if (rooms.pvp && mode === "pvp") {
      const wrongRoom = await request(server, api + "/entrar", {
        data: { invite: rooms.pvp.invite }, cookies: [guest]
      });
      assert.equal(wrongRoom.status, 403);
      continue;
    }
    const ready = await action(server, api, hostSeat, state, { kind: "ready" });
    assert.equal(ready.status, 200);
    rooms[mode] = { api, id, hostSeat };
    if (mode === "pvp") {
      const invite = state.invite;
      rooms.pvp.invite = invite;
      const join = await request(server, api + "/entrar", { data: { invite }, cookies: [guest] });
      assert.equal(join.status, 200);
      const guestSeat = [guest, cookie(join)];
      const guestState = await join.json();
      const started = await action(server, api, guestSeat, guestState, { kind: "ready" });
      assert.equal(started.status, 200);
      assert.equal((await started.json()).game.phase, "play");
      rooms.pvp.guestSeat = guestSeat;
      assert.equal((await request(server, api + "/entrar", { data: { invite }, cookies: [free] })).status, 403);
    } else {
      assert.equal((await ready.json()).game.phase, "play");
    }
  }

  await server.stop();
  // Model the previous deployed .bin format, which had no account bindings or scenario metadata.
  const legacyFile = path.join(dataDir, rooms.demo.id + ".bin");
  const legacy = v8.deserialize(fs.readFileSync(legacyFile));
  delete legacy.players;
  delete legacy.scenario;
  fs.writeFileSync(legacyFile, v8.serialize(legacy));
  server = await start(file, dataDir, "/play", "/");
  const legacyAccess = await request(server, rooms.demo.api + "/migrar", {
    oldPath: true, data: {}, cookies: rooms.demo.hostSeat
  });
  assert.equal(legacyAccess.status, 403);
  fixture.legacyRooms = { [rooms.demo.id]: { us: "acct-free" } };
  saveFixture();

  for (const { api, hostSeat, guestSeat } of Object.values(rooms)) {
    let active;
    for (const seat of [hostSeat, guestSeat].filter(Boolean)) {
      const migrated = await request(server, api + "/migrar", { oldPath: true, data: {}, cookies: seat });
      assert.equal(migrated.status, 200);
      assert.match(migrated.headers.get("set-cookie"), new RegExp("Path=/play" + api + ";"));
      const resumed = await request(server, api + "/estado", { cookies: [seat[0], cookie(migrated)] });
      assert.equal(resumed.status, 200);
      const snapshot = await resumed.json();
      assert.equal(snapshot.game.phase, "play");
      assert.equal(snapshot.paused, true);
      if (seat === hostSeat) active = snapshot;
    }
    const resumedHost = await action(server, api, hostSeat, active, { kind: "pause", paused: true });
    assert.equal(resumedHost.status, 200);
    if (guestSeat) {
      assert.equal((await resumedHost.json()).paused, true);
      const guestState = await (await request(server, api + "/estado", { cookies: guestSeat })).json();
      const resumedGuest = await action(server, api, guestSeat, guestState, { kind: "pause", paused: true });
      assert.equal(resumedGuest.status, 200);
      assert.equal((await resumedGuest.json()).paused, false);
    } else {
      assert.equal((await resumedHost.json()).paused, false);
    }
  }

  fixture.references[digest(hostReference)].revoked = true;
  saveFixture();
  const blocked = await request(server, rooms.ai.api + "/estado", { cookies: rooms.ai.hostSeat });
  assert.equal(blocked.status, 403);
  const replacement = await signIn(server, replacementReference);
  assert.equal((await request(server, rooms.ai.api + "/estado", { cookies: [replacement, rooms.ai.hostSeat[1]] })).status, 200);
  assert.equal((await request(server, rooms.pvp.api + "/estado", { cookies: rooms.pvp.guestSeat })).status, 200);
  fixture.accounts["acct-host"].subscriptions[scenarioId] = { status: "revoked" };
  saveFixture();
  assert.equal((await request(server, rooms.pvp.api + "/estado", { cookies: rooms.pvp.guestSeat })).status, 403);
  assert.equal((await request(server, rooms.ai.api + "/estado", { cookies: [replacement, rooms.ai.hostSeat[1]] })).status, 403);
  assert.equal((await request(server, rooms.demo.api + "/estado", { cookies: rooms.demo.hostSeat })).status, 200);
});
