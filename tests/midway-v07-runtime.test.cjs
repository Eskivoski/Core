"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const { isDeepStrictEqual } = require("node:util");
const v8 = require("node:v8");
const { runInNewContext } = require("node:vm");
const { digest } = require("../server/authorization/policy.cjs");
const { createCatalog } = require("../server/scenario-catalog.cjs");
const clock = require("../server/rooms/midway.cjs");
const organization = require("../server/rooms/midway-organization.cjs");
const { readCapabilities } = require("../server/scenario-capabilities.cjs");
const { library, midway, temporary, copyMidwayContent, legacyLibrary } = require("./scenario-fixture.cjs");

const e01 = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279";
const v07 = "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2";
const enabled = { enableMidwayV07Rules: true };
const server = require.resolve("../server/server.cjs");

test("Only a complete reviewed pair enables 6/5, keeping the root and previous readers", t => {
  const root = copyMidwayContent(temporary(t));
  const folder = path.join("scenarios", midway);
  const versions = path.join(root, folder, "v07");
  const baseline = createCatalog({ library: root });
  const active = () => createCatalog({ library: root }, enabled);
  assert.equal(baseline.main.current.format.metadata.definition.sha256, e01);
  assert.equal(baseline.definitionInfo(v07), undefined);
  assert.throws(active, { code: "ENOENT" });
  fs.mkdirSync(versions);
  for (const file of ["scenario.json", "map.json", "deployment"]) {
    fs.cpSync(path.join(library, folder, "v07", file), path.join(versions, file), { recursive: true });
  }
  const catalog = active();
  const current = catalog.main.current;
  assert.equal(current.format.metadata.definition.sha256, v07);
  assert.equal(catalog.context(baseline.main.current.format.metadata).engine.scheduleCoordinated, undefined);
  assert.equal(catalog.definitionInfo(e01).current, false);
  assert.equal(catalog.definitionInfo(v07).current, true);
  assert.equal(current.engine.coordination, true);
  assert.equal(current.engine.aircraftCapacity, true);
  assert.equal(current.engine.TYPES.pby.fuel, 700);
  assert.deepEqual(readCapabilities(current).variants.map(v => v.features.routes.length), [57, 23]);
  assert.throws(() => { current.scenario.balance.flightProfiles["ww2-pacific.pby"].fuelNm++; }, TypeError);
  const file = path.join(root, "catalog.json");
  fs.writeFileSync(file, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: root,
    previousLibraries: [legacyLibrary(t)] }]));
  const withArchive = createCatalog({ file }, enabled);
  assert.equal(withArchive.definitionInfo("cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31").legacy, true);
  assert.equal(withArchive.main.current.format.metadata.definition.sha256, v07);

  for (const [file, edit, error] of [
    ["v07/scenario.json", x => x.rulesVersion = 4, /identity/],
    ["deployment/balance-v07-profiles.json", x => x.flightProfiles["ww2-pacific.pby"].fuelNm++, /Unexpected Midway/],
    ["deployment/balance-v07-profiles.json", x => delete x.deckCapacity.byCarrierId.akagi, /Missing carrier/],
    ["deployment/balance.json", x => x.surface.initialHull++, /E01 root/]
  ]) {
    const target = path.join(root, folder, file);
    const bytes = fs.readFileSync(target);
    const data = JSON.parse(bytes);
    edit(data);
    fs.writeFileSync(target, JSON.stringify(data));
    assert.throws(active, error);
    fs.writeFileSync(target, bytes);
  }
  const bad = spawnSync(process.execPath, [server], { env: { MIDWAY_V07_RULES: "true", LIBRARY_DIR: library,
    DATA_DIR: path.join(root, "unused") }, encoding: "utf8", timeout: 10000 });
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /MIDWAY_V07_RULES must be 0 or 1/);
  assert.ok(!fs.existsSync(path.join(root, "unused")));
});

// Use the actual HTTP entry point, clock, account store, seat cookies, room
// writer and RNG. No injected catalog, engine, timestamp or authentication provider.
function laboratory(t, organized) {
  const root = temporary(t), directory = path.join(root, "rooms"), file = path.join(root, "accounts.json");
  const accounts = {}, references = {};
  const expiresAt = Date.now() + 3600000;
  function account(accountId) {
    const reference = randomBytes(32).toString("hex");
    accounts[accountId] = { enabled: true, subscriptions: { [midway]: { status: "approved", expiresAt } } };
    references[digest(reference)] = { accountId, expiresAt };
    return "eskivoski_access=" + reference;
  }
  const host = account("host"), guest = account("guest");
  fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, accounts, references }));
  let child, origin, errors;
  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "close");
    child.kill();
    await closed;
  }
  t.after(stop);
  async function boot(rules) {
    await stop();
    errors = "";
    child = spawn(process.execPath, [server], { env: {
      HOST: "127.0.0.1", PORT: "0", LIBRARY_DIR: library, MIDWAY_ACCESS_FILE: file, DATA_DIR: directory,
      ...(rules !== undefined && { MIDWAY_V07_RULES: rules }),
      ...(organized && { MIDWAY_PILOT_ORGANIZATION: "1", MIDWAY_PILOT_GROUPING: "1" })
    }, stdio: ["ignore", "pipe", "pipe"] });
    child.stderr.on("data", chunk => { errors += chunk; });
    const [output] = await once(child.stdout, "data", { signal: AbortSignal.timeout(15000) });
    origin = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
    assert.ok(origin, errors);
  }
  async function request(url, cookie, body, status = 200) {
    const response = await fetch(origin + url, { method: body ? "POST" : "GET",
      headers: { cookie, "X-Midway": "1", "Content-Type": "application/json" },
      body: body && JSON.stringify(body), signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, status, url + " " + errors);
    const data = url.endsWith(".js") && status === 200 ? await response.text() : await response.json();
    return { data, seat: response.headers.get("set-cookie")?.split(";")[0] };
  }
  async function create(mode, side) {
    const { data: { id }, seat } = await request("/api/partidas", host, { mode, side, speed: 4 }, 201);
    const api = "/api/partida/" + id + "/";
    const owner = host + "; " + seat;
    const call = (action, cookie, body, status) => request(api + action, cookie, body, status).then(r => r.data);
    const view = (cookie = owner, status) => call("estado", cookie, undefined, status);
    async function command(cookie, cmd, status) {
      const { revision, epoch } = await view(cookie);
      return call("orden", cookie, { epoch, revision, cmd, id: randomUUID() }, status);
    }
    const opponent = mode === "pvp" && guest + "; " +
      (await request(api + "entrar", guest, { invite: (await view()).invite })).seat;
    const file = path.join(directory, id + ".bin");
    return { call, id, owner, opponent, view, command, file, bytes: () => fs.readFileSync(file) };
  }
  return { boot, stop, create, request, host, guest };
}

function checkSeat(snapshot, side, organized) {
  assert.deepEqual(snapshot.scenario, { id: midway, version: 6, ruleset: "aeronaval.midway", rulesVersion: 5 });
  assert.deepEqual(snapshot.definition, { schemaVersion: 1, sha256: v07 });
  assert.equal(snapshot.saveVersion, organized ? 2 : 1);
  assert.equal(snapshot.historyVersion, snapshot.saveVersion);
  const { board, game } = snapshot;
  assert.deepEqual(board.map, { width: 385, height: 280 });
  assert.deepEqual(board.capabilities, { flightProfile: true, missions: true, coordination: true,
    organization: organized, taskForce: organized });
  assert.equal(board.limitMinutes, snapshot.mode === "demo" ? 360 : 420);
  assert.equal(game.human, side);
  assert.deepEqual(Object.keys(game.intel), [side]);
  assert.ok(Object.values(game.flights).every(g => g.side === side));
  assert.ok(Object.values(game.bases).every(b => b.side === side || b.id === "midway"));
  assert.equal(game.bases[side === "jp" ? "akagi" : "yorktown"].capacityUnit, "aircraft");
  assert.doesNotMatch(JSON.stringify(snapshot),
    /"(randomState|aiFormation|navalReadyAt|visualSince|confusionAt|idConfusionUsed|players|seats|secret|reports|audit|history)":/);
}

for (const organized of [false, true]) {
  test("Real room creation, restart and rollback across all modes, format " + (organized ? 2 : 1), async t => {
    const lab = laboratory(t, organized);
    await lab.boot();
    const old = await lab.create("ai", "us");
    await old.command(old.owner, { kind: "ready" });
    await old.command(old.owner, { kind: "pause", paused: false });
    const original = old.bytes();
    assert.equal((await old.view()).definition.sha256, e01);

    await lab.boot("1");
    const earlier = await old.view();
    assert.deepEqual(earlier.board.map, { width: 275, height: 200 });
    assert.equal(earlier.board.capabilities.coordination, false);
    assert.equal(earlier.definition.sha256, e01);
    assert.match(await old.call("midway-configuration.js", old.owner), new RegExp(e01));
    assert.deepEqual(old.bytes(), original);
    await lab.request("/api/partidas", lab.host, { mode: "ai", side: "us", speed: 4, definition: earlier.definition }, 404);

    const games = [];
    for (const mode of ["demo", "ai", "pvp"]) {
      const side = mode === "pvp" ? "jp" : "us";
      const room = await lab.create(mode, side);
      const snap = await room.view();
      checkSeat(snap, side, organized);
      await room.view(lab.guest, 401);
      const config = await room.call("midway-configuration.js", room.owner);
      assert.match(config, new RegExp(v07));
      assert.doesNotMatch(config, /aiFormations|stationLane|randomState|openingSearch/);
      const saved = v8.deserialize(room.bytes());
      assert.equal(saved.state.computerSide, mode === "pvp" ? null : "jp");
      assert.equal(Object.keys(saved.state.flights).length, mode === "demo" ? 23 : 57);
      if (organized) {
        const unit = snap.game.organization.units.find(g => g.actions.includes("split"));
        const split = await room.command(room.owner, { kind: "organization", action: "split", from: unit.id, count: 1 });
        room.part = Object.keys(split.game.flights).find(id => !snap.game.flights[id]);
        assert.ok(room.part);
      }
      await room.command(room.owner, { kind: "ready" });
      if (room.opponent) await room.command(room.opponent, { kind: "ready" });
      const started = v8.deserialize(room.bytes());
      if (mode === "ai") assert.match(started.state.aiFormation, /^jp-/);
      assert.equal(started.state.phase, "play");
      assert.ok(Number.isInteger(started.state.randomState));
      await room.call("repeticion", room.owner, undefined, 403);
      games.push({ room, side, mode, snap });
    }

    const { room: duel } = games[2];
    // Freeze the real clock by mutual consent before submitting the forecast.
    for (let retries = 0; retries < 100 && (await duel.view()).game.time === 0; retries++) await delay(50);
    const pause = { kind: "pause", paused: false };
    await duel.command(duel.owner, pause);
    const paused = await duel.command(duel.opponent, pause);
    assert.ok(paused.paused && paused.game.time > 0);
    const { game } = await duel.view();
    const { x, y } = game.bases.akagi.pos;
    const draft = { kind: "coordinate", ids: ["akagi-val-1", "kaga-val-1"], target: "midway",
      point: { x: x + 12, y }, route: [], fallback: "proceed" };
    const scripts = [await duel.call("midway-configuration.js", duel.owner)];
    for (const file of ["flight-operations", "aeronaval-engine", "engine"]) {
      scripts.push((await lab.request("/" + file + ".js", duel.owner)).data);
    }
    const client = runInNewContext(scripts.join("\n") + "\nMidway");
    assert.equal(client.tick, undefined);
    const forecast = client.previewBoard(game, draft);
    assert.ok(forecast.valid);
    const accepted = await duel.command(duel.owner, { ...draft, meetAt: forecast.meetAt, deadline: forecast.deadline,
      launches: forecast.rows.map(row => row.launchAt) });
    assert.deepEqual(accepted.accepted, draft.ids);
    const chart = { fleetOrder: Object.values(game.bases).filter(b => b.side === "jp").map(b => b.id),
      notes: [{ point: { x: 340, y: 210 }, number: 1, time: game.time, text: "Private track" }] };
    await duel.call("checkpoint", duel.owner, { epoch: accepted.epoch, revision: accepted.revision,
      roomId: duel.id, scenarioId: midway, chartRevision: 0, side: "jp", chart });
    for (const { room } of games.slice(0, 2)) {
      const view = await room.command(room.owner, pause);
      assert.ok(view.game.time > 0 && view.paused);
    }
    await lab.stop();
    const before = games.map(g => g.room.bytes());
    const readers = createCatalog({ library }, enabled);
    for (const edit of [
      r => r.definition.sha256 = e01, r => r.definition.sha256 = "0".repeat(64),
      r => r.scenario.version--, r => r.scenario.rulesVersion--, r => r.historyVersion++,
      r => r.state.randomState = -1, r => r.state.randomState = 2 ** 32
    ]) {
      const bad = v8.deserialize(before[1]);
      edit(bad);
      const unchanged = structuredClone(bad);
      assert.throws(() => organized ? organization.recover(readers.context(bad), bad, bad.id, true)
        : readers.recover(bad, bad.id), /Incompatible|matching definition|RNG state/);
      assert.deepEqual(bad, unchanged);
    }

    await lab.boot("0");
    assert.equal((await old.view()).definition.sha256, e01);
    for (const { room } of games) {
      assert.equal((await room.view(room.owner, 409)).error, "incompatible_room");
      await room.call("orden", room.owner, {}, 409);
      await room.view(lab.guest, 404);
    }
    await lab.stop();
    assert.deepEqual(games.map(g => g.room.bytes()), before);

    await lab.boot("1");
    for (const [i, { room, mode, side, snap }] of games.entries()) {
      const state = await room.view();
      checkSeat(state, side, organized);
      assert.notEqual(state.epoch, snap.epoch);
      assert.equal(state.game.time, v8.deserialize(before[i]).state.time);
      assert.equal(state.mode, mode);
      assert.ok(state.paused);
      if (organized) assert.equal(state.game.flights[room.part].count, 1);
      assert.deepEqual(room.bytes(), before[i]);
    }
    const recovered = await duel.view();
    assert.deepEqual(recovered.privateChart, chart);
    assert.deepEqual(recovered.game.coordinated, accepted.game.coordinated);
    assert.ok(recovered.waitingForResume);
    const rival = await duel.view(duel.opponent);
    checkSeat(rival, "us", organized);
    assert.deepEqual(rival.game.coordinated, []);
    assert.doesNotMatch(JSON.stringify(rival), /Private track|jp-1|akagi-val|evCoord|launchAt|fallback|deadline/);
    const resume = { kind: "pause", paused: true };
    assert.ok((await duel.command(duel.owner, resume)).paused);
    assert.equal((await duel.command(duel.opponent, resume)).paused, false);
    for (const { room } of games.slice(0, 2)) assert.equal((await room.command(room.owner, resume)).paused, false);
    assert.deepEqual(old.bytes(), original);
    await lab.stop();
  });
}

test("A real AI room keeps the next 80 ticks, RNG, final score and replay on a fresh reader", async t => {
  const lab = laboratory(t, false);
  await lab.boot("1");
  const room = await lab.create("ai", "us");
  await room.command(room.owner, { kind: "ready" });
  await lab.stop();

  // Run the same engine directly between server boots, without speeding up
  // the server clock, prescribing an AI plan or substituting a known seed.
  const first = createCatalog({ library }, enabled);
  const control = v8.deserialize(room.bytes());
  first.recover(control, room.id);
  const a = first.context(control);
  const save = ({ state: { rng, ...state }, ...rest }) => v8.serialize({ ...rest, state });
  const data = ({ rng, ...rest }) => rest;
  for (let i = 0; i < 32; i++) assert.ok(clock.tick(a, control));
  const second = createCatalog({ library }, enabled);
  const resumed = v8.deserialize(save(control));
  second.recover(resumed, room.id);
  const b = second.context(resumed);
  assert.notEqual(a.engine, b.engine);
  let ticks = 0;
  while (control.state.phase === "play") {
    assert.ok(++ticks <= 1680);
    assert.ok(clock.tick(a, control) && clock.tick(b, resumed));
    if (ticks <= 80) assert.ok(isDeepStrictEqual(data(control.state), data(resumed.state)), "tick " + ticks);
  }
  assert.ok(ticks >= 80 && control.state.results);
  assert.ok(isDeepStrictEqual(data(control.state), data(resumed.state)));
  assert.ok(isDeepStrictEqual(control.history, resumed.history));
  assert.equal(a.engine.attachRandom({ randomState: control.state.randomState }).rng(),
    b.engine.attachRandom({ randomState: resumed.state.randomState }).rng());

  fs.writeFileSync(room.file, save(resumed));
  await lab.boot("1");
  const finished = await room.view();
  checkSeat(finished, "us", false);
  assert.deepEqual(finished.game.results, control.state.results);
  await room.call("repeticion", lab.guest, undefined, 401);
  const replay = await room.call("repeticion", room.owner);
  assert.deepEqual(replay.definition, finished.definition);
  assert.equal(replay.frames.length, control.history.length);
  assert.equal(replay.frames.at(-1).time, control.state.time);
  assert.doesNotMatch(JSON.stringify(replay.frames), /"confusionAt"|"visualSince"|"randomState"/);
  await lab.stop();
});
