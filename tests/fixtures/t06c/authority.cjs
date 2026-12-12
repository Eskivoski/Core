"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { isDeepStrictEqual: same } = require("node:util");
const { openRoom } = require("../t06a/lineage.cjs");
const scenario = require("../t06a/scenario.json");
const { withRoom } = require("./store.cjs");

const humans = scenario.players.filter(player => player.human);

// Only these failures can cross the player boundary.
class RequestError extends Error {}

function createAuthority(directory, roomId) {
  const seats = humans.map(({ id, side }) => ({ roomId, playerId: id, side, seatId: randomUUID() }));
  withRoom(directory, roomId, null, { version: 1, seats, log: [] });
  return seats;
}

function validate(request) {
  const { requestId, revision, order } = request ?? {};
  if (typeof requestId !== "string" || !/^[a-z0-9.-]{1,80}$/.test(requestId) ||
      !Number.isSafeInteger(revision) || revision < 0 || !order ||
      !same(request, { requestId, revision, order })) throw new RequestError("Invalid request");
  try {
    assert.deepEqual(request, JSON.parse(JSON.stringify(request)));
  } catch {
    throw new RequestError("Invalid request");
  }
}

function receipt({ ticket, status, childId }) {
  const { requestId, revision } = ticket.request;
  const result = { requestId, revision: revision + 1, status };
  if (childId) result.childId = childId;
  return result;
}

function expectedEffects({ playerId, request: { order } }, childId) {
  const event = { kind: "order", playerId, order };
  if (order.kind === "split") {
    assert.ok(typeof childId === "string" && childId.length);
    event.childId = childId;
  }
  const events = [event];
  if (order.kind === "reassign") {
    events.push({ kind: "assignmentEffective", from: order.from, assignmentId: order.assignmentId });
  }
  return events;
}

// Rebuild the seat-local indexes from the private log. Each decision consumes
// exactly its own T06A events, in confirmation order, even across seats.
function recover(roomId, { ledger, journal }) {
  assert.equal(ledger.version, 1);
  const seats = new Map();
  const tickets = new Map();
  assert.equal(ledger.seats.length, humans.length);
  for (const [i, { id, side }] of humans.entries()) {
    const grant = ledger.seats[i];
    assert.ok(typeof grant.seatId === "string" && grant.seatId.length);
    assert.deepEqual(grant, { roomId, playerId: id, side, seatId: grant.seatId });
    seats.set(id, { grant, requests: new Map(), pending: null });
  }
  assert.equal(new Set(ledger.seats.map(s => s.seatId)).size, seats.size);

  const events = [];
  function admit(ticket) {
    const { token, playerId, request } = ticket;
    const seat = seats.get(playerId);
    assert.deepEqual(ticket, { token, roomId, playerId, side: seat.grant.side, request });
    assert.ok(typeof token === "string" && token.length && !tickets.has(token));
    if (request.revision !== seat.requests.size) throw new RequestError("Stale revision");
    if (seat.pending) throw new RequestError("Pending request");
    assert.ok(!seat.requests.has(request.requestId));
    // Validate on a disposable prefix. A split here cannot publish its UUID,
    // and a pending reassignment never changes the confirmed room.
    const preview = openRoom(roomId, scenario, JSON.stringify({ ...journal, events }));
    try {
      preview.order(playerId, request.order);
    } catch {
      // Unknown, retired and foreign references must be indistinguishable.
      throw new RequestError("Invalid request");
    }
    const entry = { ticket, status: "pending" };
    seat.pending = entry;
    seat.requests.set(request.requestId, entry);
    tickets.set(token, entry);
    return entry;
  }

  for (const step of ledger.log) {
    if (step.ticket) {
      assert.deepEqual(step, { ticket: step.ticket });
      validate(step.ticket.request);
      admit(step.ticket);
      continue;
    }
    const { token, status } = step;
    const entry = tickets.get(token);
    assert.equal(entry?.status, "pending");
    const { playerId, request: { order } } = entry.ticket;
    const decision = { token, status };
    if (status === "confirmed") {
      events.push(...expectedEffects(entry.ticket, step.childId));
      if (order.kind === "split") decision.childId = entry.childId = step.childId;
    } else {
      assert.equal(status, "rejected");
    }
    assert.deepEqual(step, decision);
    entry.status = status;
    seats.get(playerId).pending = null;
  }
  assert.deepEqual(events, journal.events, "Decisions do not match the confirmed lineage");
  return { seats, tickets, admit };
}

// The harness provides the verified actor separately from the JSON request.
// Only the test supervisor holds the adapter and grants post-game replay.
function openAuthority(directory, roomId, { replayFor = [] } = {}) {
  const replayGrants = new Set(replayFor);
  function run(operation) {
    return withRoom(directory, roomId, state => {
      let index;
      try {
        index = recover(roomId, state);
      } catch {
        throw new Error("Invalid private ledger");
      }
      return operation({ ...state, ...index });
    });
  }
  function asSeat(actor, operation) {
    try {
      return run(state => {
        const seat = state.seats.get(actor?.playerId);
        if (!seat || !same(actor, seat.grant)) throw new RequestError("Access denied");
        return operation(seat, state);
      });
    } catch (error) {
      if (error instanceof RequestError) throw error;
      throw new Error("Room unavailable");
    }
  }

  function submit(actor, request) {
    return asSeat(actor, (seat, { admit, ledger, save }) => {
      validate(request);
      const prior = seat.requests.get(request.requestId);
      if (prior) {
        if (!same(request, prior.ticket.request)) throw new RequestError("Request ID conflict");
        return receipt(prior);
      }
      const { playerId, side } = seat.grant;
      const ticket = { token: randomUUID(), roomId, playerId, side, request };
      const entry = admit(ticket);
      ledger.log.push({ ticket });
      save();
      return receipt(entry);
    });
  }

  function view(actor) {
    return asSeat(actor, (seat, { room }) => ({
      revision: seat.requests.size, pending: seat.pending?.ticket.request.requestId ?? null,
      counters: room.current(seat.grant.playerId)
    }));
  }

  function replay(actor) {
    return asSeat(actor, (seat, { room }) => {
      if (!replayGrants.has(seat.grant.playerId)) throw new RequestError("Access denied");
      return room.replay(seat.grant.playerId);
    });
  }

  function pending() {
    return run(({ tickets }) => [...tickets.values()].filter(e => e.status === "pending").map(e => e.ticket));
  }

  function settle(ticket, status) {
    return run(({ tickets, ledger, room, capture, save }) => {
      const entry = tickets.get(ticket?.token);
      if (!entry || !same(entry.ticket, ticket) || !["confirmed", "rejected"].includes(status) ||
          !["pending", status].includes(entry.status)) throw new Error("Unmatched effect");
      if (entry.status !== "pending") return receipt(entry);

      const { token, playerId, request: { order } } = entry.ticket;
      const decision = { token, status };
      if (status === "confirmed") {
        // No simulation clock in T06C. A global event counter as time would
        // disclose hidden activity in an otherwise filtered T06B replay.
        room.order(0, playerId, order);
        if (order.kind === "reassign") room.confirmAssignment(0, order.from, order.assignmentId);
        const effects = capture();
        if (order.kind === "split") decision.childId = effects[0].childId;
        assert.deepEqual(effects, expectedEffects(entry.ticket, decision.childId));
      }
      ledger.log.push(decision);
      save();
      return receipt({ ticket, ...decision });
    });
  }

  return { submit, view, replay, adapter: { pending, settle } };
}

module.exports = { createAuthority, openAuthority };
