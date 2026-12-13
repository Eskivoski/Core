"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const v8 = require("node:v8");
const { compileFunction } = require("node:vm");
const { roomMetadata } = require("../server/room-format.cjs");
const { fixture, input, writer, current, previous, midway, hashes, roots, pin, home, digest, same, zoom } =
  require("./v02-fixture.cjs");

const ic = writer("MIDWAY_LEGACY_SERVER", "f0862bd11bdf564065d4e77869f660bf25a5b5cee2bf239d0e3942d20c88ff49");
const b01 = writer("M04_B01_SERVER", "2fc85d63dfa98411d0acfecee22d2f49478de5a90671894446bbe02e968022a5");
const original = input("M05_ORIGINAL_LIBRARY");
const counters = input("V02_E908087_LIBRARY");
pin(original, hashes.original);
pin(counters, hashes.counters);
const parent = "yorktown-wildcat-1";
const jsonHash = value => digest(JSON.stringify(value));

// Like T06H, advance a stopped writer's real save. Use that release's own
// engine, capture and persistence functions, including IC 004 base-only frames.
function advance(server, library, file) {
  const room = v8.deserialize(fs.readFileSync(file));
  const folder = path.dirname(server);
  const local = file => require(path.join(folder, file));
  let engine, contextOf, organization;
  if (server === ic) {
    engine = local("simulation.cjs").engine;
    engine.attachRandom(room.state);
  } else {
    const catalog = local("scenario-catalog.cjs").createCatalog({ library });
    contextOf = catalog.context;
    engine = catalog.main.current.engine;
    if (room.organization) {
      organization = local("rooms/midway-organization.cjs");
      organization.recover(contextOf(room), room, room.id, true);
    } else catalog.recover(room, room.id);
  }
  const source = fs.readFileSync(server, "utf8").replaceAll("\r\n", "\n");
  function block(name) {
    const prefix = "\nfunction " + name + "(room) {";
    const start = source.indexOf(prefix);
    const end = source.indexOf("\n}", start + prefix.length);
    assert.ok(start >= 0 && start === source.lastIndexOf(prefix) && end > start, "Missing writer function " + name);
    return source.slice(start, end + 2);
  }
  const operations = compileFunction(block("capture") + block("persist") + "\nreturn { capture, persist };",
    ["M", "contextOf", "dataDir", "fs", "path", "v8"])(engine, contextOf, path.dirname(file), fs, path, v8);
  assert.equal(room.state.phase, "play");
  for (let n = 0; room.state.phase === "play"; n++) {
    assert.ok(n < engine.LIMIT * 4);
    engine.tick(room.state);
    room.version++;
    if (room.state.phase === "end" || room.state.time % 1 === 0 || organization?.changedHome(room)) {
      operations.capture(room);
    }
  }
  assert.equal(room.state.phase, "end");
  operations.persist(room);
}

async function produce(p, serverFile, library, organized) {
  const legacy = serverFile === ic;
  const base = legacy ? "/old" : "/pilot";
  const host = legacy ? null : await p.login("host");
  const guest = legacy ? null : await p.login("one");
  const create = await p.request(base + "/api/partidas", host, { mode: "pvp", side: "us", speed: 0.5 }, 201);
  const { id } = create.data;
  const api = base + "/api/partida/" + id;
  const us = host ?? create.cookie.split(";")[0];
  const view = async cookie => (await p.request(api + "/estado", cookie)).data;
  const join = await p.request(api + "/entrar", guest, { invite: (await view(us)).invite });
  const jp = guest ?? join.cookie.split(";")[0];
  if (legacy) {
    p.store.legacyRooms = { [id]: { us: p.hostId, jp: "supabase:" + p.users["one@example.test"] } };
    p.saveStore();
  }
  const act = async (cookie, cmd) => {
    const { epoch, revision } = await view(cookie);
    return (await p.request(api + "/orden", cookie, { epoch, revision, cmd, id: randomUUID() })).data;
  };
  let child;
  if (organized) {
    const opponent = await view(jp);
    const split = await act(us, { kind: "organization", action: "split", from: parent, count: 6 });
    child = Object.values(split.game.flights).find(f => f.counter.parentId === parent).id;
    await act(us, { kind: "organization", action: "reorganize", from: parent, to: child, count: 1 });
    same(await view(jp), opponent, "Private organization changed the other seat's view");
  }
  await act(us, { kind: "ready" });
  await act(jp, { kind: "ready" });
  if (organized) await act(us, { kind: "organization", action: "reassign", from: child, assignmentId: "midway" });
  await p.stop();
  const file = path.join(p.saves, id + ".bin");
  const pending = p.preserve(file);
  advance(serverFile, library, file);
  const finished = p.preserve(file);
  const seats = legacy ? { us, jp } : {};
  return { id, pending, finished, seats, child };
}

function checkInventory(p, saved, id, hash, organized, legacy) {
  const directory = fs.mkdtempSync(path.join(p.root, "inventory-"));
  const file = path.join(directory, id + ".bin");
  fs.copyFileSync(saved.source, file);
  const result = spawnSync(process.execPath, ["--permission", "--allow-fs-read=*",
    require.resolve("../scripts/check-scenario-revisions.cjs"), path.join(p.root, "catalog.json"), directory],
  { encoding: "utf8" });
  assert.equal(result.status, organized ? 1 : 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, !organized);
  assert.equal(report.rooms.length, 1);
  const row = report.rooms[0];
  assert.equal(row.format, legacy ? "unversioned" : "versioned");
  if (organized) assert.equal(row.error, "incompatible");
  else assert.equal(row.resolved, hash);
  assert.ok(fs.readFileSync(file).equals(fs.readFileSync(saved.source)));
}

function replayHash(replay, raw, child) {
  const { frames, reports, audit } = replay;
  assert.equal(frames.at(-1).time, raw.state.time);
  assert.equal(frames.length, raw.history.length);
  assert.equal(jsonHash(reports), jsonHash(raw.state.reports));
  assert.equal(jsonHash(audit), jsonHash(raw.state.audit));
  if (child) {
    const events = audit.filter(e => e.kind === "organization");
    assert.deepEqual(events.map(e => e.action), ["split", "reorganize", "reassign"]);
    const part = frame => frame.flights.find(g => g.id === child);
    assert.equal(part(frames[0]), undefined);
    const split = part(frames[events[0].frame]);
    const pending = part(frames[events[2].frame]);
    assert.deepEqual([split.count, pending.count, pending.transferDestination], [6, 7, "midway"]);
    assert.deepEqual(split.counter.part, { index: 2, total: 2 });
    assert.equal(pending.counter.assignmentId, "yorktown");
    const landed = part(frames.find(frame => part(frame)?.home === "midway"));
    const c = landed.counter;
    assert.deepEqual([c.scenarioId, c.typeId, c.instanceId, c.parentId, c.entryId, c.originId, c.assignmentId],
      [midway, "ww2-pacific.wildcat", child, parent, parent, "yorktown", "midway"]);
  }
  const hash = jsonHash({ frames, reports, audit });
  // Counters are projections. All other data should match the saved samples.
  for (const frame of frames) {
    for (const unit of [...frame.ships, ...frame.flights]) delete unit.counter;
  }
  assert.equal(jsonHash(frames), jsonHash(raw.history));
  return hash;
}

for (const [label, serverFile, library, hash, organized = false] of [
  ["IC 004", ic, original, hashes.original],
  ["B01 / db385da", b01, original, hashes.original],
  ["B01 / e908087", b01, counters, hashes.counters],
  ["previous / M04", previous, roots.m04, hashes.chart],
  ["previous / M04 organization", previous, roots.m04, hashes.chart, true],
  ["current", current, roots.current, hashes.chart],
  ["current organization", current, roots.current, hashes.chart, true]
]) test("V02 " + label + " preserves both PvP perspectives and the finished replay", async t => {
  const legacy = serverFile === ic;
  const entries = [home(library)];
  const p = await fixture(t, entries, { serverFile, organized, legacy });
  const { id, pending, finished, seats, child } = await produce(p, serverFile, library, organized);
  const currentChart = hash === hashes.chart;
  const unavailable = [home(currentChart ? counters : roots.current)];
  const restored = currentChart ? [home(counters, roots.current)] : [home(roots.current, library)];
  // All subsequent boots retain the original private auth key.
  const checkLogin = await p.boot(pending, id + ".bin", unavailable);
  const accounts = { us: await p.login("host"), jp: await p.login("one"), other: await p.login("other") };
  checkLogin();
  const player = side => accounts[side] + (legacy ? "; " + seats[side] : "");
  const api = "/pilot/api/partida/" + id;
  const get = async (url, cookie, status) => (await p.request(url, cookie, undefined, status)).data;
  const version = organized ? 2 : 1;
  function verifyHeader(view) {
    assert.equal(view.roomId, id);
    assert.deepEqual(view.scenario, { id: midway, version: 1, ruleset: "aeronaval.midway", rulesVersion: 1 });
    assert.deepEqual(view.definition, { schemaVersion: 1, sha256: hash });
    assert.equal(view.saveVersion, version);
    assert.equal(view.historyVersion, version);
  }

  for (const saved of [pending, finished]) {
    const end = saved === finished;
    const raw = v8.deserialize(fs.readFileSync(saved.source));
    assert.equal(raw.saveVersion, legacy ? undefined : version);
    assert.equal(raw.historyVersion, legacy ? undefined : version);
    assert.equal(raw.definition?.sha256, legacy ? undefined : hash);
    if (legacy) assert.ok(raw.history.every(frame => frame.flights.every(g => g.home === undefined && g.origin === undefined)));
    async function observe(original) {
      const prefix = original && legacy ? "/old/api/partida/" + id : api;
      const views = {};
      let replay;
      for (const side of ["us", "jp"]) {
        const cookie = original && legacy ? seats[side] : player(side);
        const view = await get(prefix + "/estado", cookie);
        if (!original || !legacy) verifyHeader(view);
        const { game } = view;
        assert.equal(game.phase, end ? "end" : "play");
        assert.equal(game.human, side);
        assert.deepEqual(Object.keys(game.events), [side]);
        assert.deepEqual(Object.keys(game.intel), [side]);
        assert.ok(Object.values(game.flights).every(g => g.side === side));
        assert.ok(Object.values(game.bases).every(b => b.side === side || b.id === "midway"));
        assert.equal(Boolean(game.organization), organized);
        assert.doesNotMatch(JSON.stringify(view), /supabase:|"seats"|"secret"|"history"|"audit"|"reports"/);
        if (child && !end) {
          if (side === "jp") assert.ok(!JSON.stringify(game).includes(child));
          else assert.equal(game.flights[child].transferDestination, "midway");
        }
        // Epoch and presence are transient. IC 004 did not expose a version header.
        const { epoch, rivalConnected, roomId, scenario, definition, saveVersion, historyVersion, ...stable } = view;
        views[side] = stable;
        const result = await get(prefix + "/repeticion", cookie, end ? 200 : 403);
        if (!end) assert.deepEqual(result, { error: "unfinished" });
        else {
          if (!original || !legacy) {
            verifyHeader(result);
            same(roomMetadata(result), roomMetadata(view), "Replay identity changed");
          }
          assert.deepEqual(Object.keys(result).sort(), (original && legacy ? ["frames", "reports", "audit"] :
            ["roomId", "scenario", "definition", "saveVersion", "historyVersion", "frames", "reports", "audit"]).sort());
          const actual = replayHash(result, raw, child);
          if (replay) assert.equal(actual, replay);
          replay = actual;
        }
      }
      if (!original) {
        for (const op of ["estado", "repeticion"]) {
          await get(api + "/" + op, accounts.other, 401);
          if (legacy) {
            await get(api + "/" + op, accounts.us, 401);
            await get(api + "/" + op, accounts.jp + "; " + seats.us, 403);
          }
        }
      }
      return { views, replay };
    }

    const checkOriginal = await p.boot(saved, id + ".bin", entries, { original: true });
    const baseline = await observe(true);
    checkOriginal();
    const blocked = [{ catalog: unavailable, organization: true }];
    if (organized) blocked.push({ catalog: restored, organization: false });
    for (const { catalog, organization } of blocked) {
      const check = await p.boot(saved, id + ".bin", catalog, { organization });
      for (const op of ["estado", "repeticion"]) {
        for (const side of ["us", "jp"]) assert.equal((await get(api + "/" + op, player(side), 409)).error, "incompatible_room");
        await get(api + "/" + op, accounts.other, 404);
      }
      check();
    }
    const check = await p.boot(saved, id + ".bin", restored, { organization: true });
    checkInventory(p, saved, id, hash, organized, legacy);
    same(await observe(false), baseline, "Recovered state or replay differs from the original writer");
    if (serverFile === current) {
      await zoom(p, accounts.us, "/pilot/partida/" + id + "?scenarioId=" + midway, midway, end);
      same(await observe(false), baseline, "Zoom changed the room or replay");
    }
    check();
    t.diagnostic((end ? "finished" : "pending") + " / frames: " + raw.history.length + " / both seats matched");
  }
  pending.check();
  finished.check();
});
