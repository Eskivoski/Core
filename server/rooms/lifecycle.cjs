"use strict";

const { createHmac, randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");
const { deserialize, serialize } = require("node:v8");
const { digest } = require("../authorization/policy.cjs");
const { roomMetadata } = require("../room-format.cjs");
const midway = require("./midway.cjs");

const turnBased = {
  validateSeats: validateTurnSeats,
  create: ({ engine }, { mode }) => engine.create(mode),
  command({ engine }, room, actor, order) {
    engine.act(room, actor, order);
    return true;
  },
  project: ({ engine }, room, actor) => engine.project(room, actor)
};

const circuit = { ...turnBased, actors: ({ scenario }) => scenario.deployment.aircraft.map(entry => entry.id) };
// In the historical pilot a side may control more than one group.
const historical = { ...turnBased, actors: () => ["lw", "raf"] };

function familyOf(context) {
  switch (context.format.metadata.scenario.ruleset) {
    case "aeronaval.midway": return midway;
    case "test.air-navigation": return circuit;
    case "air.sector": return historical;
    default: throw new Error("Unsupported room family");
  }
}

const token = () => randomBytes(24).toString("hex");

function validateTurnSeats(room, actors) {
  // The adapter has already replayed the entire history. Every accepted
  // order advances exactly one seat and there are no autonomous ticks.
  if (room.version !== room.history.length || actors.some(actor =>
    room.seats[actor].revision !== room.history.filter(turn => turn.actor === actor).length ||
    !same(room.seats[actor].recent, []))) throw new Error("Invalid turn revisions");
}

function participants(context, room) {
  const actors = familyOf(context).actors(context, room);
  const players = Object.fromEntries(actors.map(actor => [actor, room.players?.[actor]]));
  const accounts = Object.values(players);
  if (!context.modes.includes(room.mode) || !same(players, room.players) ||
      accounts.some(id => typeof id !== "string" || !id.trim()) || new Set(accounts).size !== actors.length) {
    throw new Error("Invalid room participants or mode");
  }
  return actors;
}

// Single writer, private directory. Each operation works on a disposable
// recovery. Only a successful command or clock step replaces an existing file.
function createRoomLifecycle(catalog, directory, { seatKeyFor, scenarioId } = {}) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = id => path.join(directory, id + ".bin");
  const bootKey = randomBytes(32);

  function save(room) {
    const { rng, ...state } = room.state;
    const bytes = serialize({ ...room, state });
    const target = file(room.id);
    const pending = target + "." + randomBytes(12).toString("hex") + ".tmp";
    try {
      fs.writeFileSync(pending, bytes, { mode: 0o600, flag: "wx", flush: true });
      fs.renameSync(pending, target);
    } catch (error) {
      if (error.code !== "EEXIST") fs.rmSync(pending, { force: true });
      throw error;
    }
  }

  // Trusted setup only. Deliver each key privately to its assigned account.
  function create(route, options) {
    const context = route.current;
    if ((scenarioId && route.id !== scenarioId) || context.route !== route ||
        catalog.context(context.format.metadata) !== context) {
      throw new Error("Unknown catalog route");
    }
    const actors = participants(context, options);
    let id;
    do { id = randomBytes(12).toString("hex"); } while (fs.existsSync(file(id)));
    const keys = Object.fromEntries(actors.map(actor =>
      [actor, seatKeyFor ? seatKeyFor(id, actor, options.players[actor]) : token()]));
    const seats = Object.fromEntries(actors.map(actor =>
      [actor, { hash: digest(keys[actor]), revision: 0, recent: [] }]));
    const room = {
      id, activeAt: Date.now(), ...context.format.metadata, version: 0, players: options.players, seats,
      ...familyOf(context).create(context, options)
    };
    save(room);
    return { roomId: id, keys };
  }

  function load(id) {
    try {
      if (typeof id !== "string" || !/^[a-f0-9]{24}$/.test(id)) throw new Error();
      const source = file(id);
      if (!fs.lstatSync(source).isFile()) throw new Error();
      const room = deserialize(fs.readFileSync(source));
      if (scenarioId && room.scenario?.id !== scenarioId) throw new Error("Wrong scenario");
      catalog.recover(room, id);
      const context = catalog.context(room);
      const actors = participants(context, room);
      const hashes = actors.map(actor => room.seats[actor].hash);
      if (Object.keys(room.seats).length !== actors.length || new Set(hashes).size !== actors.length ||
          hashes.some(hash => typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) ||
          actors.some(actor => !Number.isSafeInteger(room.seats[actor].revision) || room.seats[actor].revision < 0)) {
        throw new Error("Invalid seats");
      }
      const family = familyOf(context);
      family.validateSeats?.(room, actors);
      if (seatKeyFor && actors.some(actor =>
        digest(seatKeyFor(id, actor, room.players[actor])) !== room.seats[actor].hash)) {
        throw new Error("Invalid seat binding");
      }
      return { context, room, actors, family };
    } catch {
      // Neither missing archives nor private T03 diagnostics identify a room to callers.
      throw new Error("Room unavailable");
    }
  }

  function authorize(id, principal) {
    const loaded = load(id);
    const { room, actors } = loaded;
    const { accountId, seatKey } = principal ?? {};
    const actor = actors.find(key => room.players[key] === accountId);
    if (!actor || !same(principal, { accountId, seatKey }) || typeof seatKey !== "string" ||
        digest(seatKey) !== room.seats[actor].hash) throw new Error("Room unavailable");
    // Like the pilot, bind pending commands to this boot, room and seat.
    const epoch = createHmac("sha256", bootKey).update(id + ":" + actor).digest("hex").slice(0, 24);
    return { ...loaded, actor, epoch };
  }

  function view({ room, context, actor, family, epoch }) {
    return structuredClone({
      roomId: room.id, ...roomMetadata(room), mode: room.mode, epoch, revision: room.seats[actor].revision,
      game: family.project(context, room, actor)
    });
  }

  function open(id, principal) {
    return view(authorize(id, principal));
  }

  function summary(id, principal) {
    const { room, actor } = authorize(id, principal);
    return { id, scenario: room.scenario, mode: room.mode, side: actor,
      phase: room.state.phase, updatedAt: room.activeAt };
  }

  function submit(id, principal, request) {
    const loaded = authorize(id, principal);
    const { room, context, actor, family, epoch } = loaded;
    const seat = room.seats[actor];
    try {
      if (!same(request, { epoch, revision: seat.revision, order: request?.order }) ||
          !family.command(context, room, actor, request.order)) throw new Error();
    } catch {
      // Adapter assertions can include the expected actor and private state.
      throw new Error("Command rejected");
    }
    seat.revision++;
    room.version++;
    room.activeAt = Date.now();
    const result = view(loaded);
    save(room);
    return result;
  }

  // The scheduler is separate from the participant command channel.
  function tick(id) {
    const { room, context, family } = load(id);
    if (!family.tick?.(context, room)) throw new Error("Clock step rejected");
    room.version++;
    save(room);
  }

  return { create, open, summary, submit, tick };
}

module.exports = { createRoomLifecycle };
