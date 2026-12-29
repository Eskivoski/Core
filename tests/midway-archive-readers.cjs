"use strict";

// Explicit archive suite. Use the pinned repositories in docs/midway-room-versions.md.
// Only trusted, disposable fixture sources belong under M07_ARCHIVES.
const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { isDeepStrictEqual } = require("node:util");
const v8 = require("node:v8");
const { runInNewContext } = require("node:vm");
const { library, localServer, midway, temporary } = require("./scenario-fixture.cjs");
const { roomMetadata } = require("../server/room-format.cjs");
const { readCapabilities } = require("../server/scenario-capabilities.cjs");

assert.ok(process.env.M07_ARCHIVES, "Set M07_ARCHIVES to the pinned archive directory");
const archive = name => path.resolve(process.env.M07_ARCHIVES, name);
const roots = name => name === "Library" ? library : archive(name);
const hashes = {
  Legacy: "cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31",
  Pilot: "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd",
  V1: "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  V2: "13909c0bf6d6b26e688433ea44961ec25c23dcba9a245483f29fda9ee4f03d2e",
  V3: "fb2d76bcb80dfb6d4d3c8fb41f5172f6e562512730017996e4d84aae4f65a85a",
  Library: "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  D2: "fbbb054d81a42b7813e1e9574c40f0014adb1afa4cae7ae59d77a7dd607c3bf0",
  D3: "c0619666d3aaf422728b60924e36a23b396135a8fe194cf089a26f5c43acf11d",
  D4: "c66e9d8319a18d4f8f76190396a20ede413d6dae95e45748bd9531cc03df3b5f",
  D5: "98c732dff8bd0e52d60d2fd17f8c5725afe617f21f6925be8dceeb52e78d6db5",
  Draft: "05b47d1c5059c42a3fa93cc8c4bf6150ed12390839a848dab39a89937f9d6dbd"
};
hashes.Lib136 = hashes.DraftBase = hashes.Edition1 = hashes.Library;
const forward = ["Library", "V3", "V2", "V1", "Legacy", "Pilot"];
const rollback = ["V3", "Library", "V2", "V1", "Legacy", "Pilot"];

function configure(file, [name, ...previous]) {
  fs.writeFileSync(file, JSON.stringify([{ id: midway, launchBase: "./", libraryDir: roots(name),
    previousLibraries: previous.map(roots) }]));
}

function runtime(core = path.resolve(__dirname, "..")) {
  const { createCatalog } = require(path.join(core, "server/scenario-catalog.cjs"));
  const organization = require(path.join(core, "server/rooms/midway-organization.cjs"));
  const { serverOperations } = require(path.join(core, "scripts/measure-midway-rooms.cjs"));
  const ops = serverOperations();
  function load(file, names) {
    configure(file, names);
    const catalog = createCatalog({ file });
    const { metadata } = catalog.main.current.format;
    assert.equal(metadata.definition.sha256, hashes[names[0]]);
    const capture = ops.capture(catalog.context);
    function recover(room) {
      if (room.organization) organization.recover(catalog.context(room), room, room.id, true);
      else catalog.recover(room, room.id);
      return play(room);
    }
    function play(room) {
      const { engine } = catalog.context(room);
      function tick() {
        assert.equal(room.state.phase, "play");
        engine.tick(room.state);
        room.version++;
        if (room.state.phase === "end" || room.state.time % 1 === 0 ||
            (room.organization && organization.changedHome(room))) capture(room);
      }
      return { room, tick, save: dir => ops.persist(room, dir, fs, v8, path) };
    }
    function start(organized, account, seed = 1642) {
      const context = catalog.main.current;
      const { engine } = context;
      const side = organized ? "jp" : "us";
      const state = engine.create({ human: side, computerSide: engine.other(side) });
      state.randomState = seed;
      const room = { ...metadata, mode: "ai", hostSide: side, players: { [side]: account },
        seats: { [side]: { revision: 1, recent: [], hash: randomBytes(32).toString("hex") } },
        ready: { us: side === "us", jp: side === "jp" }, paused: false, pauseVote: null, pauseReason: null,
        id: randomBytes(12).toString("hex"), activeAt: Date.now(), secret: randomBytes(24).toString("hex"),
        version: 1, speed: 1, clock: 0, state, history: [] };
      if (organized) organization.configure({ MIDWAY_PILOT_ORGANIZATION: "1" },
        { host: "127.0.0.1" }).initialize(context, room, capture);
      assert.equal(room.saveVersion, organized ? 2 : 1);
      assert.equal(room.historyVersion, room.saveVersion);
      assert.ok(engine.start(state));
      capture(room);
      return play(room);
    }
    return { catalog, start, recover };
  }
  return load;
}

const active = runtime();
const original = runtime(archive("Core"));
const fileOf = (dir, room) => path.join(dir, room.id + ".bin");
const saved = ({ rng, ...state }) => state;

// Core #153 added a naval contact display field and stopped sampling
// expired naval sightings. Compare the earlier writer on that common view.
// All comparisons with the released E01 reader remain exact.
function before153(data) {
  const copy = structuredClone(data);
  for (const side of Object.values(copy.intel ?? copy.contacts)) {
    for (const contact of Object.values(side)) {
      if (contact.kind === "naval") delete contact.observedClass;
    }
  }
  return copy;
}

function compare(t, dir, control, readers, { blocked = [], endDir, archiveDir, early = false } = {}) {
  const { room } = control;
  const file = fileOf(archiveDir || dir, room);
  if (!archiveDir) control.save(dir);
  const bytes = fs.readFileSync(file);
  const seats = v8.deserialize(bytes).seats;
  for (const reader of blocked) {
    const copy = v8.deserialize(bytes);
    const before = structuredClone(copy);
    assert.equal(reader.catalog.context(copy), undefined);
    assert.throws(() => reader.recover(copy), /Incompatible definition|matching definition/);
    assert.deepEqual(copy, before);
  }
  // A different, installed digest is still invalid with this room's tuple.
  for (const reader of readers) {
    if (!reader.catalog.definitionInfo) continue; // Archived draft packages predate this API.
    const changed = v8.deserialize(bytes);
    changed.definition.sha256 = room.scenario.version === 4 ? hashes.V3 : hashes.Library;
    assert.ok(reader.catalog.definitionInfo(changed.definition.sha256));
    const before = structuredClone(changed);
    assert.equal(reader.catalog.context(changed), undefined);
    assert.throws(() => reader.recover(changed), /Incompatible scenario|matching definition/);
    assert.deepEqual(changed, before);
  }
  const copies = readers.map(reader => reader.recover(v8.deserialize(bytes)));
  // For #136, also compare against the released E01 reader, field for field.
  const reference = early ? original(path.join(dir, "reference.json"), ["Edition1"]).recover(v8.deserialize(bytes)) : control;
  const checkpointFrames = room.history.length;
  for (const copy of copies) {
    assert.deepEqual(roomMetadata(copy.room), roomMetadata(room));
    assert.deepEqual(saved(copy.room.state), saved(room.state));
  }
  let n = 0;
  while (room.state.phase === "play") {
    assert.ok(++n <= 1680);
    control.tick();
    if (early) reference.tick();
    if (early && n <= 80) assert.deepEqual(before153(saved(reference.room.state)), saved(room.state));
    for (const copy of copies) {
      copy.tick();
      if (n <= 80) assert.deepEqual(saved(copy.room.state), saved(reference.room.state), "tick " + n);
    }
  }
  assert.ok(n >= 80 && room.state.phase === "end" && room.state.results);
  if (early) {
    assert.deepEqual(before153(saved(reference.room.state)), saved(room.state));
    assert.equal(reference.room.history.length, room.history.length);
    for (const [index, frame] of room.history.entries()) {
      if (index < checkpointFrames) {
        assert.deepEqual(reference.room.history[index], frame);
        continue;
      }
      const contacts = Object.fromEntries(Object.entries(frame.contacts).map(([side, list]) =>
        [side, list.filter(c => c.kind !== "naval" || c.sunk || c.eliminated || frame.time - c.seen < 30)]));
      assert.deepEqual(before153(reference.room.history[index]), { ...frame, contacts });
    }
  }
  for (const copy of copies) {
    assert.deepEqual(saved(copy.room.state), saved(reference.room.state));
    assert.equal(copy.room.history.length, room.history.length);
    for (const [index, frame] of reference.room.history.entries()) {
      assert.ok(isDeepStrictEqual(copy.room.history[index], frame), "Replay frame " + index);
    }
    assert.deepEqual(copy.room.seats, seats);
  }
  assert.deepEqual(fs.readFileSync(file), bytes);
  t.diagnostic([room.definition.sha256.slice(0, 8), room.saveVersion + "/" + room.historyVersion,
    n, room.state.time, JSON.stringify(room.state.results), room.history.length + " frames"].join(" "));
  if (endDir) control.save(endDir);
  return { id: room.id, metadata: roomMetadata(room), side: room.hostSide, frames: room.history.length,
    results: room.state.results };
}

// Load the published transport without the board renderer or local simulation.
const script = fs.readFileSync(require.resolve("../interface/web/room-transport.js"), "utf8");
const { completedReplay, projectReplay } = require("../interface/web/v07/replay.js");
async function inspect(server, cookie, expected, phase) {
  const { id, metadata, side, results, frames } = expected;
  const api = "/pilot/api/partida/" + id;
  const { data: config } = await server.request(api + "/midway-configuration.js", cookie);
  const binding = runInNewContext(config + "\n({ identity: MidwayIdentity, boundRoomId: MidwayRoomId })");
  assert.deepEqual(structuredClone(binding), { identity: metadata, boundRoomId: id });
  if (metadata.scenario.version === 4) assert.match(config, /#102e48/);
  const create = runInNewContext(script + "\ncreateMidwayRoomTransport", {
    AbortSignal, structuredClone, setTimeout() {},
    fetch(url, opts) { return fetch(server.origin + url, { ...opts, headers: { cookie } }); }
  });
  let board;
  const transport = create({ ...binding, basePath: "/pilot", roomId: id }, {
    snapshot() {}, boardSnapshot: model => { board = model; }, chatReady() {}, chatMessage() {}
  });
  const reply = await transport.request(api + "/estado");
  assert.equal(reply.status, 200);
  await transport.enterBoard(reply.data);
  assert.deepEqual(roomMetadata(board), metadata);
  assert.equal(board.side, side);
  assert.equal(board.phase, phase);
  assert.ok(Object.values(board.flights).every(f => f.side === side));
  assert.equal(board.capabilities.organization, metadata.saveVersion === 2);
  assert.equal(board.capabilities.flightProfile, metadata.scenario.rulesVersion >= 2);
  assert.equal(board.capabilities.missions, metadata.scenario.rulesVersion === 3);
  assert.equal(board.capabilities.coordination, false);
  assert.doesNotMatch(JSON.stringify(board), /"(randomState|history|audit|players|seats|secret|reports)":/);
  if (phase === "end") {
    assert.deepEqual(board.results, results);
    const replay = await transport.loadReplay();
    assert.deepEqual(roomMetadata(replay), metadata);
    assert.equal(replay.frames.length, frames);
    assert.equal(replay.frames.at(-1).time, board.clock.time);
    const exportData = completedReplay(replay, reply.data);
    const final = projectReplay(exportData, frames - 1, side, 1);
    assert.deepEqual(final.results, results);
    assert.equal(final.clock.time, board.clock.time);
    assert.equal(final.map.width, board.map.width);
    assert.ok(Object.values(final.flights).every(f => f.side === side));
    if (metadata.scenario.version === 4) assert.equal(replay.frames[0].ships[0].counter.profile.face, "#f2ecdc");
  } else {
    assert.equal(board.clock.time, 8);
    await server.request(api + "/repeticion", cookie, undefined, 403);
  }
  return board.epoch;
}

function checkpoint(writer, organized, account) {
  const control = writer.start(organized, account);
  for (let n = 0; n < 32; n++) control.tick();
  return control;
}

test("Archived and current rooms retain 80 ticks, result, replay and private board binding across catalog reversal", async t => {
  const file = path.join(temporary(t), "catalog.json");
  const ended = temporary(t);
  const readers = [active(file, forward), active(file, rollback)];
  const server = await localServer(t, { prepare: () => ({ catalogFile: file }) });
  await server.stop();
  server.overrides.MIDWAY_PILOT_ORGANIZATION = "1";
  const rooms = [];
  for (const name of [...forward, "Edition1"]) {
    const writer = (name === "Library" ? active : original)(file, [name]);
    for (const { catalog } of readers) {
      const context = catalog.context(writer.catalog.main.current.format.metadata);
      assert.equal(readCapabilities(context).rulesVersion, context.format.metadata.scenario.rulesVersion);
    }
    // The original IC 004 data predates the counters needed for player splits.
    for (const organized of name === "Legacy" ? [false] : [false, true]) {
      const control = checkpoint(writer, organized, server.hostId);
      rooms.push(compare(t, server.saves, control, readers, { endDir: ended }));
    }
  }
  for (const phase of ["play", "end"]) {
    if (phase === "end") for (const room of rooms) {
      fs.copyFileSync(fileOf(ended, room), fileOf(server.saves, room));
    }
    for (const order of [forward, rollback]) {
      configure(file, order);
      await server.start();
      const cookie = await server.login("host");
      const { data: created } = await server.request("/pilot/api/partidas", cookie,
        { mode: "demo", side: "us", speed: 1 }, 201);
      const { data: fresh } = await server.request("/pilot/api/partida/" + created.id + "/estado", cookie);
      assert.equal(fresh.definition.sha256, hashes[order[0]]);
      for (const room of rooms) {
        const epoch = await inspect(server, cookie, room, phase);
        assert.ok(epoch && epoch !== room.epoch);
        room.epoch = epoch;
      }
      await server.stop();
    }
  }
});

test("Pre-appointment 4/3 orders retain pending launches, approaches and withdrawals", t => {
  const dir = temporary(t), file = path.join(dir, "catalog.json");
  const readers = [active(file, forward), active(file, rollback)];
  const writer = runtime(archive("Core136"))(file, ["Lib136"]);
  const { engine } = writer.catalog.main.current;
  const ids = ["yorktown-wildcat-1", "yorktown-wildcat-2"];
  for (const [index, minute] of [2, 8, 24].entries()) {
    const control = writer.start(false, "fixture", 136);
    control.room.id = (index + 1).toString(16).padStart(24, "0");
    const { state } = control.room;
    const { x, y } = state.bases.yorktown.pos;
    const route = [6, 43].map(miles => ({ x: x - miles, y }));
    assert.deepEqual(engine.order(state, "us", ids, { kind: "route", route }), ids);
    while (state.time < minute) control.tick();
    if (minute === 24) {
      assert.deepEqual(engine.returnWave(state, "us", state.flights[ids[0]].package,
        [{ x: x - 4, y: y + 16 }, { x: x - 7, y: y + 5 }]), ids);
      while (state.time < 25) control.tick();
    }
    const [wave] = state.airWaves.values();
    assert.equal(wave.appointment, undefined);
    assert.equal(Boolean(wave.plan), minute !== 2);
    assert.equal(wave.withdrawing, minute === 24);
    // Optional original test binaries are read directly and never replaced.
    compare(t, dir, control, readers, { archiveDir: process.env.M07_WAVE_FIXTURES, early: true });
  }
});

test("Draft 5/4 checkpoints stay with their own packages and cannot select a live reader", async t => {
  const dir = temporary(t), file = path.join(dir, "catalog.json");
  const blocked = [active(file, forward), active(file, rollback)];
  const server = await localServer(t, { prepare: () => ({ catalogFile: file }) });
  await server.stop();
  server.overrides.MIDWAY_PILOT_ORGANIZATION = "1";
  const rejected = new Map();
  for (const [core, name] of [["Core2", "D2"], ["Core3", "D3"], ["Core4", "D4"], ["Core5", "D5"], ["DraftCore", "Draft"]]) {
    const load = runtime(archive(core));
    const writer = load(file, [name]);
    // The draft runtime predates the schema 2 visual profiles in the E01 release.
    const readers = [load(file, ["DraftBase", name]), load(file, [name, "DraftBase"])];
    const { scenario } = writer.catalog.main.current.format.metadata;
    assert.deepEqual([scenario.version, scenario.rulesVersion], [5, 4]);
    for (const order of [["Library", name], [name, "Library"]]) {
      assert.throws(() => active(file, order), /Unsupported ruleset or version/);
    }
    for (const organized of [false, true]) {
      const control = checkpoint(writer, organized, server.hostId);
      const room = compare(t, server.saves, control, readers, { blocked });
      rejected.set(room.id, fs.readFileSync(fileOf(server.saves, room)));
      if (name === "Draft") compare(t, dir, checkpoint(readers[0], organized, "fixture"), readers);
    }
  }
  for (const order of [forward, rollback]) {
    configure(file, order);
    await server.start();
    const owner = await server.login("host"), outsider = await server.login("two");
    for (const id of rejected.keys()) {
      const api = "/pilot/api/partida/" + id;
      const { data } = await server.request(api + "/estado", owner, undefined, 409);
      assert.equal(data.error, "incompatible_room");
      await server.request(api + "/estado", outsider, undefined, 404);
      await server.request(api + "/orden", owner, {}, 409);
      await server.request(api + "/repeticion", owner, undefined, 409);
    }
    await server.stop();
    for (const [id, bytes] of rejected) assert.deepEqual(fs.readFileSync(fileOf(server.saves, { id })), bytes);
  }
});
