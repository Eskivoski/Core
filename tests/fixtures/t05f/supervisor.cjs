"use strict";

const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { cookieName, digest } = require("../../../server/authorization/policy.cjs");
const { createRoomLifecycle } = require("../../../server/rooms/lifecycle.cjs");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");
const { library, midway, temporary } = require("../../scenario-fixture.cjs");

const gliders = path.resolve(__dirname, "../t05a");
const entries = [
  { id: midway, launchBase: "./", libraryDir: library },
  { id: "t05a-circuit", launchBase: "circuit/", libraryDir: gliders }
];
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data), { mode: 0o600 });

async function supervise(t) {
  let child, origin;
  async function stop() {
    if (!child?.connected) return;
    const exited = once(child, "exit");
    child.disconnect();
    const [code] = await exited;
    assert.equal(code, 0);
  }
  t.after(stop);
  const root = temporary(t);
  const file = path.join(root, "catalog.json");
  const directory = path.join(root, "rooms");
  const store = path.join(root, "access.json");
  write(file, entries);
  const mixed = () => createCatalog({ file }, { enableTestCircuit: true });
  const catalog = mixed();
  const rooms = createRoomLifecycle(catalog, directory);

  const admissions = [];
  const privateValues = [];
  const seats = new Map();
  function create(route, options) {
    const { roomId, keys } = rooms.create(route, options);
    const hashes = {};
    for (const [actor, key] of Object.entries(keys)) {
      const account = options.players[actor];
      if (!seats.has(account)) seats.set(account, new Map());
      seats.get(account).set(roomId, key);
      hashes[actor] = { hash: digest(key) };
      privateValues.push(key, digest(key));
    }
    const metadata = route.current.format.metadata;
    admissions.push({ id: roomId, scenario: metadata.scenario, seats: hashes, ...options });
    return { id: roomId, path: route.base + "/rooms/" + roomId, metadata };
  }

  const naval = create(catalog.main, {
    mode: "pvp", hostSide: "us", players: { us: "test-alex", jp: "test-blair" }
  });
  const circuit = create(catalog.resolve("/circuit/").route, {
    mode: "local", players: { luna: "test-blair", sol: "test-alex" }
  });

  // Issue local pilot references out of band. The store contains only their digests.
  const expiresAt = Date.now() + 3600000;
  const data = { schemaVersion: 1, accounts: {}, references: {} };
  const publish = () => {
    write(store + ".tmp", data);
    fs.renameSync(store + ".tmp", store);
  };
  function checkView(result, room, accountId, wire) {
    const { game, mode, revision, epoch, roomId, ...metadata } = result;
    assert.equal(roomId, room.id);
    assert.ok(isDeepStrictEqual(metadata, room.metadata), "Wrong definition or additional metadata");
    assert.ok(Number.isSafeInteger(revision) && revision >= 0);
    assert.match(epoch, /^[0-9a-f]{24}$/);
    assert.ok(!wire.includes(room === circuit ? naval.id : circuit.id));
    assert.ok(!/"(players|seats|secret|accountId|seatKey|randomState|audit|intel)"/.test(wire));
    if (room === circuit) {
      assert.equal(mode, "local");
      assert.ok(!/midway|aeronaval|"(sides|bases|flights|ships|contacts|human|ready|time|counter|art|clientScript)"/i.test(wire));
      // Reconstruct the permitted projection from public turns alone.
      const { engine } = catalog.resolve(room.path).route.current;
      const replay = engine.create(mode);
      for (const { actor, order } of game.history) engine.act(replay, actor, order);
      const viewer = accountId === "test-blair" ? "luna" : "sol";
      assert.ok(isDeepStrictEqual(game, engine.project(replay, viewer)), "Unexpected circuit view");
      assert.deepEqual(game.aircraft.find(unit => unit.id !== viewer).actions, []);
    } else {
      assert.equal(mode, "pvp");
      assert.equal(game.human, accountId === "test-alex" ? "us" : "jp");
      assert.deepEqual(Object.keys(game).sort(), ["bases", "flights", "human", "phase", "ready", "time"]);
    }
  }

  function client(accountId) {
    const reference = randomBytes(32).toString("hex");
    privateValues.push(accountId, reference, digest(reference));
    data.references[digest(reference)] = { accountId, expiresAt };
    data.accounts[accountId] ??= { enabled: true, subscriptions: Object.fromEntries(
      entries.map(({ id }) => [id, { status: "approved", expiresAt }])) };

    async function request(room, input, options = {}) {
      const writing = input !== undefined;
      const key = seats.get(options.asSeatOf ?? accountId)?.get((options.keyFrom ?? room).id);
      const url = options.path ?? room.path + (writing ? "/orders" : "");
      const response = await fetch(origin + url, {
        method: writing ? "POST" : "GET", body: JSON.stringify(input), redirect: "error",
        headers: { origin, "content-type": "application/json", cookie: cookieName + "=" + reference,
          "x-t05f-seat": key ?? "", ...options.headers }
      });
      const body = await response.text();
      const wire = JSON.stringify([...response.headers]) + body;
      assert.ok(!privateValues.some(value => wire.includes(value)), "Private value in HTTP response");
      assert.ok(!response.headers.has("set-cookie"));
      assert.equal(response.headers.get("cache-control"), "no-store");
      const result = JSON.parse(body);
      if (response.status !== 200) {
        assert.ok(isDeepStrictEqual(result, { error: "denied" }), "Unexpected error payload");
        return { status: response.status };
      }
      checkView(result, room, accountId, wire);
      return { status: response.status, view: result };
    }

    async function send(room, input, expected, options) {
      const { status, view } = await request(room, input, options);
      assert.equal(status, expected);
      return view;
    }

    return {
      request: (room, input) => request(room, input),
      open: (room, status = 200, options) => send(room, undefined, status, options),
      submit: (room, input, status = 200, options) => send(room, input, status, options),
      invalidate() {
        data.references[digest(reference)].revoked = true;
        publish();
      },
      revoke(room) {
        data.accounts[accountId].subscriptions[room.metadata.scenario.id].status = "revoked";
        publish();
      }
    };
  }
  const alex = client("test-alex");
  const blair = client("test-blair");
  const secondBlair = client("test-blair");
  const outsider = client("test-outsider");
  publish();

  async function exchange(message) {
    const response = once(child, "message", { signal: AbortSignal.timeout(15000) });
    child.send(message);
    const [result] = await response;
    return result;
  }
  async function start() {
    child = fork(require.resolve("./server.cjs"), [], { execArgv: [] });
    const address = await exchange({ file, directory, store, admissions });
    assert.equal(address.address, "127.0.0.1");
    assert.ok(address.port > 0);
    origin = "http://" + address.address + ":" + address.port;
  }
  async function tick() {
    assert.equal(await exchange("tick"), "advanced");
  }

  // Change both active definitions without bumping either manifest version.
  async function restart({ archiveCircuit = true } = {}) {
    await stop();
    const current = entries.map(({ id, libraryDir, ...route }) => {
      const copy = path.join(root, id);
      for (const folder of ["units", "scenarios/" + id]) {
        fs.cpSync(path.join(libraryDir, folder), path.join(copy, folder), { recursive: true, dereference: true });
      }
      const objectives = path.join(copy, "scenarios", id, "objectives.json");
      const changes = id === midway ? { fullMinutes: 1, demoMinutes: 1 } : { route: ["arco", "nube"] };
      write(objectives, { ...JSON.parse(fs.readFileSync(objectives)), ...changes });
      const previousLibraries = id === midway || archiveCircuit ? [libraryDir] : [];
      return { id, ...route, libraryDir: copy, previousLibraries };
    });
    write(file, current);
    const next = mixed();
    for (const room of [naval, circuit]) {
      const active = next.resolve(room.path).route.current.format.metadata;
      assert.deepEqual(active.scenario, room.metadata.scenario);
      assert.notEqual(active.definition.sha256, room.metadata.definition.sha256);
    }
    await start();
  }

  // Compare bytes and file identity without printing private saves on failure.
  function unchanged(room) {
    const snapshot = () => {
      const names = room ? [room.id + ".bin"] : fs.readdirSync(directory).sort();
      return names.map(name => {
        const save = path.join(directory, name);
        const { ino, mtimeNs } = fs.statSync(save, { bigint: true });
        return { name, ino, mtimeNs, bytes: fs.readFileSync(save) };
      });
    };
    const before = snapshot();
    return () => assert.ok(isDeepStrictEqual(snapshot(), before), "Unexpected room file change");
  }

  await start();
  return { naval, circuit, alex, blair, secondBlair, outsider, unchanged, tick, restart };
}

module.exports = { supervise };
