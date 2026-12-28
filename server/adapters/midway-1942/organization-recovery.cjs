"use strict";

const assert = require("node:assert/strict");
const { entries, entryOf, validCommand, move } = require("./organization.cjs");

const childPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

// Replay the allocation ledger against the saved frames. The engine can
// change homes and inflict losses, but cannot mint a player part or retire
// an instance. A removed deployment ID must be justified by a whole merge.
function validateOrganization(context, room) {
  const { state, history, seats } = room;
  const eligible = entries(context, state.demo);
  assert.ok(eligible.size && history[0]?.time === 0);
  assert.equal(state.computerSide, room.mode === "pvp" ? null : context.engine.other(room.hostSide));
  assert.ok(room.lastOrganizationAt === undefined || Number.isFinite(room.lastOrganizationAt));
  const ledger = context.engine.create({ demo: state.demo, computerSide: state.computerSide });
  const { flights, aircraftNumbers } = ledger;
  const retired = new Map();
  const events = state.audit.filter(item => item.kind === "organization");
  const admitted = { us: 0, jp: 0 };
  let cursor = 0;
  let previousTime = 0;

  function transition(event, index) {
    const { frame, time, side, childId, ...cmd } = event;
    assert.ok(index > 0 && frame === index && history[index].time === time && validCommand(cmd));
    const { action, from, to, count, assignmentId } = cmd;
    const source = flights[from];
    assert.ok(Object.hasOwn(flights, from) && seats[side] && source.side === side && side !== state.computerSide &&
      eligible.has(entryOf(source)) && !source.name.diverted && source.count > 0);
    if (count !== undefined) assert.ok(count < source.count);
    if (action === "split") {
      assert.ok(typeof childId === "string" && childPattern.test(childId) &&
        !Object.hasOwn(flights, childId) && !retired.has(childId) && !Object.hasOwn(state.bases, childId));
    } else {
      assert.equal(childId, undefined);
    }
    if (action === "reassign") {
      assert.ok(state.bases[assignmentId]?.side === side && assignmentId !== source.home);
      assert.equal(history[index].flights.find(g => g.id === from)?.transferDestination, assignmentId);
    } else {
      if (to !== undefined) {
        const target = flights[to];
        assert.ok(target && target !== source && !target.name.diverted && target.count > 0 &&
          entryOf(target) === entryOf(source) && target.home === source.home);
      }
      if (action === "merge") retired.set(from, source);
      move(context.engine, ledger, source, cmd, childId);
    }
    admitted[side]++;
  }

  function checkRoster(roster, time) {
    // Native multi-base recovery creates detached groups independently of
    // organization orders. Debit their original group exactly once.
    for (const g of roster) {
      if (Object.hasOwn(flights, g.id)) continue;
      const parent = flights[g.id.replace(/d[1-9]\d*$/, "")];
      assert.ok(parent && g.name.diverted === true && !retired.has(g.id) &&
        g.state === "service" && Number.isSafeInteger(g.initial) && g.initial > 0 && g.count === g.initial);
      parent.initial -= g.initial;
      parent.count -= g.count;
      const number = context.engine.nextAircraftNumber(aircraftNumbers, parent.side, parent.name.title);
      const name = { ...parent.name, number, diverted: true };
      flights[g.id] = { ...parent, id: g.id, name, initial: g.initial, count: g.count,
        ...(context.engine.aircraftCapacity && { lineage: { entryId: entryOf(parent), parentId: parent.id } }) };
    }
    assert.deepEqual(roster.map(g => g.id), Object.keys(flights));
    for (const g of roster) {
      const expected = flights[g.id];
      assert.ok(g.side === expected.side && g.type === expected.type && g.origin === expected.origin &&
        (context.engine.draftMissions || g.base === g.home) && state.bases[g.base]?.side === g.side &&
        state.bases[g.home]?.side === g.side);
      assert.deepEqual(g.lineage, expected.lineage);
      assert.deepEqual(g.name, expected.name);
      assert.ok(g.initial === expected.initial && g.initial > 0 && Number.isSafeInteger(g.count) &&
        g.count >= 0 && g.count <= expected.count && (time > previousTime || g.count === expected.count));
      assert.ok(g.home === expected.home || (g.base === g.home && g.state === "service" && time > previousTime));
      expected.count = g.count;
      expected.home = g.home;
    }
    previousTime = time;
  }

  for (const [index, frame] of history.entries()) {
    if (events[cursor]?.frame === index) transition(events[cursor++], index);
    checkRoster(frame.flights, frame.time);
  }
  assert.equal(cursor, events.length);
  assert.ok(Object.entries(state.flights).every(([id, flight]) => id === flight.id));
  checkRoster(Object.values(state.flights), state.time);
  assert.deepEqual(state.aircraftNumbers, aircraftNumbers);
  assert.ok(Object.keys(seats).every(side => Object.hasOwn(admitted, side)));
  for (const [side, seat] of Object.entries(seats)) {
    const receipts = seat.organization ?? new Map();
    assert.ok(receipts instanceof Map && receipts.size <= seat.revision);
    let accepted = 0;
    for (const [id, receipt] of receipts) {
      assert.match(id, /^[a-f0-9-]{36}$/);
      assert.match(receipt.digest, /^[a-f0-9]{64}$/);
      assert.ok(receipt.status === 200 || receipt.status === 422);
      assert.ok(receipt.kind === undefined || receipt.kind === "taskForce");
      if (receipt.status === 200 && receipt.kind === undefined) accepted++;
    }
    assert.equal(accepted, admitted[side]);
  }
  return retired;
}

module.exports = { validateOrganization };
