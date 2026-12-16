"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const v8 = require("node:v8");
const { isDeepStrictEqual } = require("node:util");

assert.ok(process.env.V13_PREVIOUS_CORE && process.env.LIBRARY_DIR, "See docs/v13-midway-recovery.md");
const { localServer, library, midway } = require("./scenario-fixture.cjs");
if (process.env.M04_LIBRARY_DIR) assert.equal(path.resolve(process.env.M04_LIBRARY_DIR), library);
assert.deepEqual(fs.readdirSync(path.join(library, "scenarios")), [midway]);
const { attack, pair } = require("./fixtures/g01/midway.cjs");
const { roomMetadata } = require("../server/room-format.cjs");
const sides = ["us", "jp"];
const database = "profiles-and-invitations.sqlite";
const hash = data => createHash("sha256").update(data).digest("hex");

function release(root, previous) {
  const local = file => require(path.join(root, file));
  const server = path.join(root, "server/server.cjs");
  if (previous) {
    // Sanity check for swapped paths. Verify the trusted export independently.
    assert.equal(hash(fs.readFileSync(server, "utf8").replaceAll("\r\n", "\n")),
      "e14e706e27951addb7713eb863d900c67cf5d9fb8ed1e925f1e6290484c2edb3");
  }
  const catalog = local("server/scenario-catalog.cjs").createCatalog({ library });
  const { engine, format } = catalog.main.current;
  assert.equal(format.metadata.definition.sha256, "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de");
  const organization = local("server/rooms/midway-organization.cjs");
  const ops = local("scripts/measure-midway-rooms.cjs").serverOperations();
  const capture = ops.capture(catalog.context);
  const grouped = !previous && local("server/adapters/midway-1942/operational-groups.cjs")
    .withGroups(capture, catalog.context);

  function recover(bytes, id, enabled) {
    const room = v8.deserialize(bytes);
    if (room.organization) organization.recover(catalog.context(room), room, id, enabled);
    else catalog.recover(room, id);
    return room;
  }

  // Bypass elapsed wall time only. Use this writer's own engine, sampling
  // policy and atomic persist on a private copy while HTTP is stopped.
  function advance(room, dir, grouping, until) {
    const sample = grouping ? grouped : capture;
    for (let ticks = 0; !until(room.state); ticks++) {
      assert.equal(room.state.phase, "play");
      assert.ok(ticks < 4 * engine.LIMIT);
      engine.tick(room.state);
      room.version++;
      if (room.state.phase === "end" || room.state.time % 1 === 0 ||
          (room.organization && organization.changedHome(room))) sample(room);
    }
    ops.persist(room, dir, fs, v8, path);
  }
  return { server, recover, advance, metadata: format.metadata, previous };
}

const old = release(path.resolve(process.env.V13_PREVIOUS_CORE), true);
const current = release(path.resolve(__dirname, ".."), false);
assert.deepEqual(old.metadata, current.metadata);
const standard11 = { core: old, organized: false, grouping: false };
const standard12 = { core: current, organized: false, grouping: false };
const wave11 = { core: old, organized: true, grouping: false };
const wave12 = { core: current, organized: true, grouping: false };
const g01 = { core: current, organized: true, grouping: true };
const switches = target => ({
  MIDWAY_PILOT_ORGANIZATION: target.organized ? "1" : "0",
  MIDWAY_PILOT_GROUPING: target.grouping ? "1" : "0"
});

function comparable({ epoch, rivalConnected, game: { operationalGroups, ...game }, ...view }) {
  return { ...view, game };
}

async function open(t, writer) {
  const p = await localServer(t, { serverFile: writer.core.server, payments: true, prepare({ root, host }) {
    host.subscriptions = { [midway]: host.subscriptions[midway] };
    const catalogFile = path.join(root, "midway.json");
    fs.writeFileSync(catalogFile, JSON.stringify([{ id: midway, launchBase: "./" }]));
    return { catalogFile, settings: switches(writer) };
  } });
  const cookies = { us: await p.login("host"), jp: await p.login("one"), other: await p.login("other") };
  const games = "/pilot/api/partidas";
  const { data: { id } } = await p.request(games, cookies.us,
    { mode: "pvp", scenarioId: midway, side: "us", speed: 0.5 }, 201);
  const request = async (side, route, body, status) =>
    (await p.request("/pilot/api/partida/" + id + "/" + route, cookies[side], body, status)).data;
  const list = async side => (await p.request(games, cookies[side])).data.games;
  const view = side => request(side, "estado");
  const version = writer.organized ? 2 : 1;
  const metadata = { ...writer.core.metadata, saveVersion: version, historyVersion: version };
  let target = writer;
  let file = path.join(p.saves, id + ".bin");
  const bytes = () => fs.readFileSync(file);
  const read = () => v8.deserialize(bytes());

  async function act(side, cmd) {
    const { epoch, revision } = await view(side);
    const { history } = read();
    const order = { id: randomUUID(), epoch, revision, cmd };
    const result = await request(side, "orden", order);
    assert.equal(result.revision, revision + 1);
    assert.ok(isDeepStrictEqual(read().history.slice(0, history.length), history), "Command rewrote prior frames");
    return { result, order };
  }

  const opening = await view("us");
  assert.equal(opening.invitationQuota.used, 0);
  await request("jp", "entrar", { invite: opening.invite });
  const quota = (await view("us")).invitationQuota;
  assert.equal(quota.used, 1);
  assert.equal(quota.scenarioUsed, true);
  await act("us", { kind: "ready" });
  await act("jp", { kind: "ready" });
  const { result } = await act("jp", attack(pair));
  assert.deepEqual(result.accepted, pair);

  async function boot(next, source, rejected) {
    const restore = () => next.core.recover(source, id, next.organized);
    let activeAt;
    if (rejected) assert.throws(restore, rejected);
    else {
      const restored = restore();
      assert.deepEqual(roomMetadata(restored), metadata);
      assert.equal(restored.guestSponsored, true);
      activeAt = restored.activeAt;
    }
    target = next;
    const dir = fs.mkdtempSync(path.join(p.root, "trial-"));
    file = path.join(dir, id + ".bin");
    fs.writeFileSync(file, source, { flag: "wx", mode: 0o600 });
    // The original writer stopped after the only invitation. Every boot
    // starts from that closed database, independently of other trials.
    const db = fs.readFileSync(path.join(p.saves, database));
    fs.writeFileSync(path.join(dir, database), db, { flag: "wx", mode: 0o600 });
    Object.assign(p.overrides, switches(next), { DATA_DIR: dir });
    await p.start({ coreServer: next.core.server });
    cookies.us = await p.login("host");
    assert.deepEqual(await list("other"), []);
    await request("other", "estado", undefined, rejected ? 404 : 401);
    await request("other", "repeticion", undefined, rejected ? 404 : 401);
    const views = {};
    for (const side of sides) {
      if (rejected) {
        assert.deepEqual(await list(side), []);
        for (const [route, body] of [["entrar", { side }], ["estado"], ["repeticion"],
          ["orden", { id: randomUUID(), revision: 0, cmd: { kind: "ready" } }]]) {
          const denied = await request(side, route, body, 409);
          assert.equal(denied.error, "incompatible_room");
          assert.match(denied.message, /preserved.*compatible/);
        }
        continue;
      }
      const state = views[side] = await request(side, "entrar", { side });
      const { game } = state;
      assert.deepEqual(await list(side), [{ id, scenario: metadata.scenario, mode: "pvp", side,
        phase: game.phase, updatedAt: activeAt }]);
      assert.deepEqual(state.invitationQuota, side === "us" ? quota : undefined);
      assert.deepEqual(roomMetadata(state), metadata);
      assert.equal(state.roomId, id);
      assert.equal(game.human, side);
      assert.deepEqual(Object.keys(game.intel), [side]);
      assert.deepEqual(Object.keys(game.events), [side]);
      assert.ok(Object.values(game.flights).every(f => f.side === side));
      assert.equal(Boolean(game.organization), version === 2);
      assert.equal("activeWaves" in game, false);
      const groups = game.time === 7 && side === "jp" ? [{ side, memberIds: pair }] : [];
      assert.deepEqual(game.operationalGroups, version === 2 && next.grouping ? groups : undefined);
      if (game.phase !== "end") {
        assert.equal(state.paused, true);
        assert.equal((await request(side, "repeticion", undefined, 403)).error, "unfinished");
      }
    }
    if (rejected) await p.stop();
    assert.deepEqual(fs.readdirSync(dir).sort(), [id + ".bin", database]);
    assert.ok(fs.readFileSync(path.join(dir, database)).equals(db), "Reentry changed the invitation database");
    assert.ok(bytes().equals(source), "Read or rejection changed a trial");
    return views;
  }

  async function restart(next, rejects = []) {
    const prior = { us: await view("us"), jp: await view("jp") };
    await p.stop();
    const source = bytes();
    for (const unsupported of rejects) await boot(unsupported, source, /organization support/);
    const views = await boot(next, source);
    for (const side of sides) {
      assert.notEqual(views[side].epoch, prior[side].epoch);
      assert.ok(isDeepStrictEqual(comparable(views[side]), comparable(prior[side])), side + " changed on restart");
      const { epoch, revision } = prior[side];
      await request(side, "orden", { epoch, revision, id: randomUUID(), cmd: { kind: "pause", paused: true } }, 409);
    }
    assert.ok(bytes().equals(source), "Stale request changed the save");
    return views;
  }

  async function advance(until) {
    await p.stop();
    const before = read();
    const room = target.core.recover(bytes(), id, target.organized);
    const dir = fs.mkdtempSync(path.join(p.root, "clock-"));
    target.core.advance(room, dir, target.grouping, until);
    const source = fs.readFileSync(path.join(dir, id + ".bin"));
    const after = v8.deserialize(source);
    assert.ok(isDeepStrictEqual(after.history.slice(0, before.history.length), before.history), "History rewritten");
    return boot(target, source);
  }

  return { p, id, cookies, act, read, bytes, request, view, boot, restart, advance, metadata };
}

module.exports = { open, pair, hash, standard11, standard12, wave11, wave12, g01 };
