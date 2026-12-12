"use strict";

const assert = require("node:assert/strict");
const { randomBytes, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { isDeepStrictEqual: same } = require("node:util");
const { serialize, deserialize } = require("node:v8");
const { openExercise } = require("../t06e/midway.cjs");

class Denied extends Error {
  constructor(status) {
    super("Exercise request refused");
    this.status = status;
  }
}

// One synchronous writer per disposable directory. The working T06B file
// is replaceable. Publish it and the retry records in a single rename.
function authority(directory, scenario) {
  const file = path.join(directory, "checkpoint");
  function save(room, state) {
    room.save();
    state.binary = fs.readFileSync(path.join(directory, state.id + ".bin"));
    fs.writeFileSync(file + ".next", serialize(state), { mode: 0o600 });
    fs.renameSync(file + ".next", file);
  }

  if (!fs.existsSync(file)) {
    assert.equal(fs.readdirSync(directory).length, 0);
    const id = randomBytes(12).toString("hex");
    save(openExercise(directory, id, scenario, true), { id, records: new Map() });
  }
  function recover() {
    const state = deserialize(fs.readFileSync(file));
    assert.match(state.id, /^[a-f0-9]{24}$/);
    fs.writeFileSync(path.join(directory, state.id + ".bin"), state.binary, { mode: 0o600 });
    const room = openExercise(directory, state.id, scenario);
    return { room, state };
  }

  // Read T06E's roster from its validated checkpoint. Only private links
  // minted by this process can select one of these human seats.
  const { state: initial } = recover();
  const { definition } = JSON.parse(deserialize(initial.binary).state.lineage);
  const grants = new Map(definition.players.filter(p => p.human).map(p => [randomUUID(), p]));
  const labels = new Map(scenario.deployment.surface.map(b => [b.id, scenario.units[b.typeId].label]));

  function access(key) {
    const player = grants.get(key);
    if (!player) throw new Denied(403);
    const { room, state } = recover();
    const records = state.records.get(player.id) ?? new Map();
    const last = [...records.values()].at(-1);
    const pending = last?.pending ? last.request : null;
    return { room, state, player, records, pending };
  }

  function view(key) {
    const { room, player, records, pending } = access(key);
    const bases = definition.assignments.filter(b => b.side === player.side)
      .map(({ id }) => ({ id, name: labels.get(id) }));
    return { player: player.id, side: player.side, bases, revision: records.size, pending,
      units: room.current(player.id), frames: room.replay(player.id) };
  }

  function submit(key, request) {
    const { room, player, records, pending, state } = access(key);
    const { requestId, revision, order } = request ?? {};
    if (typeof requestId !== "string" || !/^[a-z0-9.-]{1,80}$/.test(requestId) ||
        !Number.isSafeInteger(revision) || revision < 0 || !order ||
        !same(request, { requestId, revision, order })) throw new Denied(422);
    const prior = records.get(requestId);
    if (prior) {
      if (!same(prior.request, request)) throw new Denied(409);
      return false;
    }
    if (pending || revision !== records.size) throw new Denied(409);
    try {
      // The model checks both full references, membership and compatibility.
      room.order(player.id, order);
    } catch (error) {
      if (error instanceof assert.AssertionError || error instanceof TypeError) throw new Denied(422);
      throw error;
    }
    records.set(requestId, { request, pending: order.kind === "reassign" });
    state.records.set(player.id, records);
    save(room, state);
    return true;
  }

  // Private simulator callback. Never take the target, base or decision
  // from a second browser message. Old timers must not settle a new order.
  function confirm(key, requestId) {
    const { room, pending, state, records } = access(key);
    if (!pending || pending.requestId !== requestId) return;
    room.confirmAssignment(pending.order.from, pending.order.assignmentId);
    records.get(requestId).pending = false;
    save(room, state);
  }

  return { grants, view, submit, confirm };
}

module.exports = { authority, Denied };
