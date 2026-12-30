"use strict";

// Explicit, private rehearsal only. Never accept a data directory from the caller.
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { test, before, after } = require("node:test");
const { setTimeout: delay } = require("node:timers/promises");
const v8 = require("node:v8");
const { dir, verifyCopies, rejectCrosses } = require("./fixtures/m07-29-packages.cjs");
const { inventory } = require("../scripts/design-copy-files.cjs");

process.env.LIBRARY_DIR = path.join(dir("A", "source"), "Library");
assert.ok(!process.env.M04_LIBRARY_DIR);
const { remote, both, order, basePath } = require("./fixtures/l04/remote.cjs");
const { temporary, midway, localServer } = require("./scenario-fixture.cjs");
const e01 = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279";
const preview = "1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const saved = (root, id) => v8.deserialize(fs.readFileSync(path.join(root, "rooms", id + ".bin")));
const read = file => JSON.parse(fs.readFileSync(file));
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value));

before(verifyCopies);
after(verifyCopies);

test("crossed source and runtime pins, verifiers, mixed files and occupied installs fail closed", t => {
  rejectCrosses(temporary(t));
});

// Copy the entire stopped private tree, including database sidecars. Keep the
// source fingerprint and assert that subsequent writers never touched it.
function checkpoints(t) {
  const frozen = new Map();
  t.after(() => {
    for (const [root, before] of frozen) assert.deepEqual(inventory(root), before, "A frozen checkpoint changed");
  });
  return root => {
    if (!frozen.has(root)) frozen.set(root, inventory(root));
    const target = temporary(t);
    fs.cpSync(root, target, { recursive: true });
    assert.deepEqual(inventory(target), frozen.get(root));
    return target;
  };
}

function checkDatabase(root, ids) {
  const db = new DatabaseSync(path.join(root, "profiles.sqlite"), { readOnly: true });
  try {
    assert.equal(db.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
    assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
    const rows = db.prepare("SELECT room, host, guest, scenario FROM sponsored_invitations ORDER BY room").all();
    assert.deepEqual(rows.map(row => row.room), ids.slice().sort());
    for (const { room, host, guest, scenario } of rows) {
      assert.equal(scenario, midway);
      assert.deepEqual(saved(root, room).players, { us: host, jp: guest });
    }
  } finally { db.close(); }
}

async function laboratory(t) {
  const p = await remote(t, {});
  const { root, users, overrides, stop, start } = p.server;
  await stop();
  const data = temporary(t);
  for (const file of ["access.json", "auth.key", "p1.json"]) {
    fs.copyFileSync(path.join(root, file), path.join(data, file));
  }
  const policy = path.join(data, "p1.json");
  const config = read(policy);
  config.developers["supabase:" + users["two@example.test"]] = "two@example.test";
  write(policy, config);
  async function boot(name, copy, flags = {}) {
    Object.assign(overrides, {
      DATA_DIR: path.join(copy, "rooms"), MIDWAY_INVITATIONS_DB: path.join(copy, "profiles.sqlite"),
      MIDWAY_ACCESS_FILE: path.join(copy, "access.json"), MIDWAY_SESSION_SECRET_FILE: path.join(copy, "auth.key"),
      MIDWAY_PAYMENTS_FILE: path.join(copy, "p1.json"), PREVIOUS_BASE_PATHS: "", LIBRARY_DIR: "",
      MIDWAY_V07_REFERENCE_ASSETS: "0", MIDWAY_V07_RULES: "0", MIDWAY_REMOTE_ORGANIZATION: "0", MIDWAY_REMOTE_GROUPING: "0",
      NODE_OPTIONS: "", ...flags
    });
    await start({ coreServer: path.join(dir(name), "Core/server/midway-service.cjs") });
  }
  return { ...p, boot, data, stop };
}

test("installed public paths match the verified bytes and the projected E01 engine", async t => {
  const { boot, data, server, stop } = await laboratory(t);
  async function get(url, status = 200) {
    const response = await fetch(server.origin + basePath + url, { redirect: "error", signal: AbortSignal.timeout(5000) });
    assert.equal(response.status, status, url);
    return Buffer.from(await response.arrayBuffer());
  }
  await boot("A", data);
  await get("/midway-v07-assets/manifest.json", 404);
  await get("/v07/review.html", 404);
  assert.match(String(await get("/")), /data-media="false"/);
  await stop();
  await boot("A", data, { MIDWAY_V07_REFERENCE_ASSETS: "1" });
  const { files, scenario } = read(path.join(dir("A"), "manifest.json"));
  const file = name => fs.readFileSync(path.join(dir("A"), name));
  const engine = "Core/engine/modules/aeronaval/";
  const projected = file(engine + "midway-engine.js").toString().replace(/\r\n/g, "\n")
    .replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
  assert.doesNotMatch(projected, /SERVER SIMULATION/);
  assert.equal(String(await get("/aeronaval-engine.js")), projected);
  assert.equal(sha(await get("/flight-operations.js")), files[engine + "flight-operations.js"]);
  const config = String(await get("/midway-configuration.js"));
  assert.ok(config.includes("const MidwayIdentity = " + JSON.stringify(scenario) + ";"));
  assert.match(config, /#102e48/);
  assert.equal(scenario.definition.sha256, e01);
  const web = "Core/interface/web";
  const routes = Object.keys(files).filter(key => key.startsWith(web + "/") && !key.endsWith(".html"));
  assert.equal(routes.length, 31);
  for (const key of routes) assert.equal(sha(await get(key.slice(web.length))), files[key], key);
  const media = "Library/scenarios/midway-1942/v07/assets/";
  const manifest = await get("/midway-v07-assets/manifest.json");
  assert.equal(sha(manifest), files[media + "manifest.json"]);
  const entries = Object.entries(JSON.parse(manifest).files);
  assert.equal(entries.length, 17);
  for (const [key, { href }] of entries) {
    assert.equal(sha(await get("/midway-v07-assets/" + href)), files[media + key], key);
  }
  assert.match(String(await get("/")), /data-media="true"/);
  assert.match(String(await get("/v07/review.html")), /src="review.js"/);
  for (const url of ["/game.js", "/unit-art.js", "/interface.js", "/v07/index.html",
    "/v07/scenario.json", "/manifest.json", "/server/server.cjs"]) await get(url, 404);
  await stop();
});

async function play(room, players, opening) {
  const previous = await room.view(players[0]);
  for (const player of players) await room.view(player);
  async function vote(paused) {
    const result = await room.act(players[0], { kind: "pause", paused, expectedVote: null });
    if (players.length === 1) return result;
    assert.equal(result.paused, paused);
    assert.equal(result.pauseVote, "us");
    if (paused) assert.equal(result.game.time, previous.game.time);
    return room.act(players[1], { kind: "pause", paused, expectedVote: "us" });
  }
  if (opening) {
    assert.equal(previous.game.phase, "setup");
    for (const player of players) await room.act(player, { kind: "ready" });
  } else {
    assert.ok(previous.paused);
    if (players.length === 2) assert.ok(previous.waitingForResume);
    assert.equal((await vote(true)).paused, false);
  }
  for (let i = 0; i < 80; i++) {
    await delay(50);
    if ((await room.view(players[0])).game.time > previous.game.time) break;
  }
  const result = await vote(false);
  assert.ok(result.paused && result.game.time > previous.game.time);
  assert.equal(result.game.phase, "play");
}

async function checkpoint(room, player, text, file) {
  const { game, revision, epoch, chartRevision = 0 } = await room.view(player);
  const side = game.human;
  const chart = { fleetOrder: Object.values(game.bases).filter(b => b.side === side).map(b => b.id),
    notes: [{ point: { x: 110, y: 120 }, time: game.time, number: 1, text }] };
  const input = { roomId: room.id, scenarioId: midway, side, epoch, revision, chartRevision, chart };
  const prior = fs.readFileSync(file);
  fs.mkdirSync(file + ".tmp");
  try {
    assert.equal((await room.call("checkpoint", player, input, 503)).error, "save_failed");
    assert.ok(fs.readFileSync(file).equals(prior));
  } finally { fs.rmdirSync(file + ".tmp"); }
  assert.equal((await room.call("checkpoint", player, input)).chartRevision, chartRevision + 1);
  const good = fs.readFileSync(file);
  await room.call("checkpoint", player, input, 409);
  assert.ok(fs.readFileSync(file).equals(good));
}

// Complete a room created after activation on a copy. Compare both seats
// again with the stopped state on the older and replacement installations.
async function replayAfterRollback(t, p, fork, root, { room, roles, definition }, flags) {
  const finished = fork(root);
  const clock = require.resolve("./fixtures/l05/clock.cjs").replaceAll("\\", "/");
  let digest;
  const readers = definition === e01 ? ["B", "Prior", "A"] : ["B", "A"];
  for (const name of readers) {
    const completing = name === "B";
    await p.boot(name, completing ? finished : fork(finished),
      completing ? { ...flags, NODE_OPTIONS: '--require="' + clock + '"' } : flags);
    const players = [];
    for (const role of roles) players.push(await p.login(role));
    if (completing) {
      for (const player of players) await room.view(player);
      for (const player of players) await room.act(player, { kind: "pause", paused: true });
      for (let count = 0; count < 180; count++) {
        await delay(500);
        const states = await Promise.all(players.map(player => room.view(player)));
        if (states.every(state => state.game.phase === "end")) break;
        assert.ok(states.every(state => !state.paused));
      }
    }
    for (const player of players) {
      const { game } = await room.view(player);
      assert.equal(game.phase, "end");
      assert.equal(game.time, 420);
      const replay = await room.call("repeticion", player);
      assert.equal(replay.definition.sha256, definition);
      assert.equal(replay.frames.length, flags.MIDWAY_REMOTE_ORGANIZATION === "1" ? 422 : 421);
      assert.deepEqual(game.results, saved(finished, room.id).state.results);
      const bytes = JSON.stringify(replay);
      assert.ok(!bytes.includes("private-"));
      digest ??= sha(bytes);
      assert.equal(sha(bytes), digest);
    }
    await p.stop();
  }
  t.diagnostic("Both seat replays matched through minute 420 on " + readers.join(", "));
}

const editions = process.env.M07_RELEASE_V07_PINS ? [false, true] : [false];
for (const activeRules of editions) for (const organized of [false, true]) {
  const format = organized ? 2 : 1;
  const edition = activeRules ? "Installed 6/5 with retained E01" : "E01";
  test(edition + " solo and PvP cross installation and package rollback with format " + format, async t => {
    const fork = checkpoints(t);
    const p = await laboratory(t);
    const baseline = organized ? both : {};
    const flags = activeRules ? { ...baseline, MIDWAY_V07_RULES: "1" } : baseline;
    const games = [];
    const invitations = [];
    const verify = root => checkDatabase(root, invitations);
    let lastCookie;
    async function run(name, root, add, saveCharts = false) {
      await p.boot(name, root, name === "Historical" ? baseline : flags);
      // The stub supplies no refresh token. Require reauthentication after restarts.
      if (lastCookie) assert.deepEqual((await p.request("/api/access", lastCookie)).data.modes, ["demo"]);
      const accounts = {};
      for (const role of ["host", "one", "two", "other"]) accounts[role] = await p.login(role);
      lastCookie = accounts.host;
      if (add) {
        const [owner, guest] = add;
        for (const mode of ["ai", "pvp"]) {
          const room = await p.create(accounts[owner], mode, 4);
          const roles = [owner];
          if (mode === "pvp") {
            const tag = (await p.request("/api/access", accounts[owner])).headers["x-midway-view"];
            const { token } = await room.call("link", accounts[owner], { scenarioId: midway }, 200, { "X-Midway-View": tag });
            await room.call("entrar", accounts[guest], { invite: token });
            roles.push(guest);
            invitations.push(room.id);
            await room.call("release-control", accounts[guest], {});
          }
          games.push({ room, roles, mode, definition: activeRules && name === "A" ? preview : e01 });
        }
      }
      for (const entry of games) {
        const { room, mode, roles, last, definition } = entry;
        const players = roles.map(role => accounts[role]);
        const pathToSave = path.join(root, "rooms", room.id + ".bin");
        const before = saved(root, room.id);
        assert.equal(before.definition.sha256, definition);
        assert.equal(before.saveVersion, format);
        assert.equal(before.historyVersion, format);
        if (last) {
          assert.deepEqual(before, last);
          for (const [index, player] of players.entries()) {
            const { data } = await p.request("/api/partidas", player);
            assert.ok(data.games.some(game => game.id === room.id && game.mode === mode));
            const state = await room.view(player);
            const side = index ? "jp" : "us";
            assert.equal(state.game.human, side);
            assert.equal(state.game.time, last.state.time);
            assert.equal(state.revision, last.seats[side].revision);
            assert.equal(state.definition.sha256, definition);
            assert.notEqual(state.epoch, entry.epochs[index]);
            if (last.seats[side].chart) {
              // Prior can preserve the bytes but its packaged renderer cannot
              // present a chart or checkpoint. It fails the full rollback gate.
              if (name === "Prior") {
                assert.equal(state.privateChart, undefined);
                await room.call("checkpoint", player, {}, 404);
              } else {
                assert.deepEqual(state.privateChart, last.seats[side].chart);
                assert.equal(state.chartRevision, last.seats[side].chartRevision);
              }
            }
            assert.doesNotMatch(JSON.stringify(state), /"randomState"|"history"|"audit"/);
            if (players.length === 2) {
              const foreign = last.seats[index ? "us" : "jp"].chart?.notes[0].text;
              if (foreign) assert.ok(!JSON.stringify(state).includes(foreign));
            }
            await room.call("repeticion", player, undefined, 403);
          }
          await room.call("orden", players[0], entry.stale, 409);
        }
        await play(room, players, !last);
        entry.epochs = [];
        for (const player of players) {
          const state = await room.view(player);
          assert.deepEqual([state.scenario.version, state.scenario.rulesVersion], definition === e01 ? [4, 3] : [6, 5]);
          if (saveCharts) await checkpoint(room, player, "private-" + state.game.human + "-" + mode, pathToSave);
          entry.epochs.push(state.epoch);
          if (player === players[0]) entry.stale = order(state, { kind: "pause", paused: true });
          await room.call("release-control", player, {});
        }
        const next = saved(root, room.id);
        assert.deepEqual(next.definition, before.definition);
        assert.deepEqual(next.scenario, before.scenario);
        assert.ok(next.state.time > (last?.state.time ?? 0));
        if (last) {
          assert.deepEqual(next.players, last.players);
          assert.deepEqual(next.history.slice(0, last.history.length), last.history);
          if (!saveCharts) for (const side in next.seats) {
            assert.deepEqual(next.seats[side].chart, last.seats[side].chart);
            assert.equal(next.seats[side].chartRevision, last.seats[side].chartRevision);
          }
        }
        entry.last = next;
      }
      await p.stop();
      verify(root);
      t.diagnostic(name + " minutes " + games.map(e => e.last.state.time).join(", "));
    }

    await run("Historical", p.data, ["host", "one"]);
    const active = fork(p.data);
    await run("A", active, ["two", "other"], true);
    const cold = fork(active);
    await run("B", cold);
    // Never use an incompatible writer for the recovery branch.
    const rollback = fork(cold);
    if (activeRules) {
      for (const name of ["Historical", "Prior", "B"]) {
        const copy = fork(cold);
        const rooms = path.join(copy, "rooms");
        const before = inventory(rooms);
        await p.boot(name, copy, baseline);
        const owner = await p.login("two");
        for (const { room } of games.slice(2)) {
          assert.equal((await room.view(owner, 409)).error, "incompatible_room");
          await room.call("orden", owner, {}, 409);
        }
        await p.stop();
        assert.deepEqual(inventory(rooms), before);
      }
    } else await run("Prior", rollback);
    const forward = fork(rollback);
    await run("A", forward);
    assert.equal(games.length, 4);
    await replayAfterRollback(t, p, fork, forward, games[3], flags);
    if (organized) {
      const wrong = fork(forward);
      const rooms = path.join(wrong, "rooms");
      const original = inventory(rooms);
      await p.boot("B", wrong);
      const owner = await p.login("host");
      assert.equal((await games[0].room.view(owner, 409)).error, "incompatible_room");
      await p.stop();
      assert.deepEqual(inventory(rooms), original);
    }
    const revoked = fork(forward);
    const access = path.join(revoked, "access.json");
    const policy = read(access);
    policy.accounts[p.server.hostId].enabled = false;
    write(access, policy);
    await p.boot("B", revoked, flags);
    const guest = await p.login("one");
    await games[1].room.view(guest, 403);
    await p.stop();
    verify(revoked);
  });
}

// The original M07-12 preview remains a distinct compatibility case. Run
// installed readers in default E01 mode against cold disposable copies.
for (const version of [1, 2]) {
  test("6/5 solo and PvP survive rejected writers and resume on their original reader, format " + version, async t => {
    const fork = checkpoints(t);
    const step = path.join(temporary(t), "ticks");
    const s = await localServer(t, {
      serverFile: require.resolve("./fixtures/m07-12-room.cjs"),
      prepare: () => ({ settings: { M07_STEP: step,
        M07_TEST_CLOCK: path.resolve(process.env.COORDINATION_DIR || path.join(__dirname, "../../Coordination"),
          "Scenarios/Midway-v07-baseline/server-clock.cjs") } })
    });
    const data = temporary(t);
    const pilot = async root => {
      for (const key of Object.keys(s.overrides)) delete s.overrides[key];
      Object.assign(s.overrides, { DATA_DIR: path.join(root, "rooms"),
        MIDWAY_PILOT_ORGANIZATION: version === 2 ? "1" : "0" });
      await s.start();
      return [await s.login("host"), await s.login("one")];
    };
    const games = [];
    async function advance() {
      fs.writeFileSync(step + ".tmp", "51");
      fs.renameSync(step + ".tmp", step);
      for (let i = 0; fs.existsSync(step) && i < 500; i++) await delay(10);
      assert.ok(!fs.existsSync(step));
    }
    const [host, guest] = await pilot(data);
    for (const mode of ["ai", "pvp"]) {
      const { data: { id } } = await s.request("/pilot/api/partidas", host,
        { mode, scenarioId: midway, side: "us", speed: 4 }, 201);
      const api = "/pilot/api/partida/" + id + "/";
      const call = async (endpoint, cookie, body, status) => (await s.request(api + endpoint, cookie, body, status)).data;
      const view = cookie => call("estado", cookie);
      const act = async (cookie, cmd) => call("orden", cookie, order(await view(cookie), cmd));
      const room = { id, call, view, act, mode };
      games.push(room);
      if (mode === "pvp") await call("entrar", guest, { invite: (await view(host)).invite });
      if (version === 2) await act(host,
        { kind: "organization", action: "split", from: "yorktown-wildcat-1", count: 1 });
      await act(host, { kind: "ready" });
      if (mode === "pvp") await act(guest, { kind: "ready" });
    }
    await advance();
    for (const room of games) {
      const state = await room.view(host);
      assert.equal(state.game.time, 1);
      assert.equal(state.definition.sha256, preview);
      assert.deepEqual([state.scenario.version, state.scenario.rulesVersion], [6, 5]);
      assert.deepEqual([state.saveVersion, state.historyVersion], [version, version]);
      const file = path.join(data, "rooms", room.id + ".bin");
      await checkpoint(room, host, "preview-us", file);
      if (room.mode === "pvp") await checkpoint(room, guest, "preview-jp", file);
      room.snapshot = await room.view(host);
    }
    await s.stop();

    for (const name of ["Historical", "Prior", "A"]) {
      const copy = fork(data), rooms = path.join(copy, "rooms");
      for (const [i, change] of [{ activeAt: 0, lastOrganizationAt: 0 }, { saveVersion: 99 }].entries()) {
        const id = (i + 1).toString().padStart(24, "0");
        const room = { ...saved(copy, games[0].id), id, ...change };
        fs.writeFileSync(path.join(rooms, id + ".bin"), v8.serialize(room), { flag: "wx" });
      }
      const before = inventory(rooms);
      const origin = "https://127.0.0.1";
      Object.assign(s.overrides, { DATA_DIR: rooms, MIDWAY_INVITATIONS_DB: path.join(copy, "test.sqlite"),
        MIDWAY_PILOT_ORGANIZATION: "0", MIDWAY_PAYMENTS_FILE: path.join(s.root, "p1.json"),
        PUBLIC_BASE_PATH: basePath, PUBLIC_ORIGIN: origin, PREVIOUS_BASE_PATHS: "", TRUSTED_PROXY_IP: "127.0.0.1",
        LIBRARY_DIR: "", MIDWAY_V07_RULES: "0", ...both });
      await s.start({ coreServer: path.join(dir(name), "Core/server/midway-service.cjs") });
      const request = (url, cookie, body, status) => s.request(basePath + url, cookie, body, status,
        { Origin: origin, "X-Midway-Client-IP": "127.0.0.1" });
      const login = async role => (await request("/api/access/email/verify", null,
        { email: role + "@example.test", token: "123456" })).cookie.split(";")[0];
      const owner = await login("host"), outsider = await login("two");
      assert.deepEqual((await request("/api/partidas", owner)).data.games, []);
      for (const key of before.keys()) {
        const api = "/api/partida/" + key.slice(0, -4) + "/";
        assert.equal((await request(api + "estado", owner, undefined, 409)).data.error, "incompatible_room");
        await request(api + "estado", outsider, undefined, 404);
        await request(api + "orden", owner, {}, 409);
        await request(api + "delete", owner, { scenarioId: midway, confirm: true }, 409);
        await request(api + "repeticion", owner, undefined, 409);
      }
      await s.stop();
      assert.deepEqual(inventory(rooms), before);
    }

    const compatible = fork(data);
    const [us, jp] = await pilot(compatible);
    for (const room of games) {
      const state = await room.view(us);
      assert.deepEqual(state.game, room.snapshot.game);
      assert.deepEqual(state.privateChart, room.snapshot.privateChart);
      assert.notEqual(state.epoch, room.snapshot.epoch);
      assert.ok(state.paused);
      if (room.mode === "pvp") {
        assert.equal((await room.view(jp)).privateChart.notes[0].text, "preview-jp");
        assert.ok((await room.act(us, { kind: "pause", paused: true })).paused);
        assert.equal((await room.act(jp, { kind: "pause", paused: true })).paused, false);
      } else assert.equal((await room.act(us, { kind: "pause", paused: true })).paused, false);
    }
    await advance();
    for (const room of games) {
      assert.equal((await room.view(us)).game.time, 2);
      const file = path.join(compatible, "rooms", room.id + ".bin");
      await checkpoint(room, us, "resumed-us", file);
      const before = saved(data, room.id), now = saved(compatible, room.id);
      assert.deepEqual(now.history.slice(0, before.history.length), before.history);
      assert.equal(now.seats.us.chartRevision, 2);
      assert.equal(now.state.audit.filter(e => e.kind === "organization").length, version - 1);
    }
    await s.stop();
  });
}
