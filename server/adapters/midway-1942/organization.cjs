"use strict";

const { randomUUID } = require("node:crypto");

// Only single-element carrier fighters in the historical roster. Scouts can
// detach on recovery and opening orders have their own deployment rules.
function entries({ scenario, engine }, demo) {
  const result = new Map();
  if (scenario.manifest.id !== "midway-1942") return result;
  const { surface, groups } = scenario.deployment;
  for (const group of groups) {
    const { id, base, typeId, firstLaunchAt, openingSearch, openingPatrol } = group;
    const count = demo ? group.demoCount : group.count;
    const origin = surface.find(item => item.id === base);
    const counter = scenario.counters.get(id);
    const type = scenario.units[typeId].key;
    const aircraft = engine.TYPES[type];
    if (Number.isSafeInteger(count) && count > 1 && counter?.origin === base && counter.typeId === typeId &&
        scenario.units[origin.typeId].kind === "carrier" && aircraft.fighter && !aircraft.scout &&
        !openingSearch && !openingPatrol && firstLaunchAt === undefined) {
      result.set(id, { type, origin: base, side: origin.side });
    }
  }
  return result;
}

const entryOf = flight => flight.lineage?.entryId ?? flight.id;

function available(context, room, side) {
  const { engine } = context;
  const { state: s } = room;
  if (!room.organization || !room.seats[side] || side === s.computerSide ||
      !(s.phase === "play" || (s.phase === "setup" && !room.ready[side]))) return [];
  const eligible = entries(context, s.demo);
  const bases = Object.values(s.bases).filter(b => b.side === side && engine.facility(s, b));
  const space = new Set(bases.filter(b => engine.aboard(s, b) < engine.carrierCapacity(b)).map(b => b.id));
  const ready = Object.values(s.flights).filter(g => {
    const entry = eligible.get(entryOf(g));
    return !s.coordinated?.some(plan => plan.ids.includes(g.id)) && entry?.side === side && g.side === side && g.type === entry.type && g.origin === entry.origin &&
      !g.name.diverted && g.base === g.home && bases.some(b => b.id === g.base) &&
      g.state === "ready" && !g.order && !g.transferDestination && !g.elements.length && g.package == null &&
      Number.isSafeInteger(g.count) && g.count > 0 && g.count <= g.initial;
  });
  const units = [];
  for (const g of ready) {
    const actions = [];
    const peers = ready.filter(other => other !== g && entryOf(other) === entryOf(g) && other.home === g.home)
      .map(other => other.id);
    const targets = { merge: peers, reorganize: g.count > 1 ? peers : [] };
    const assignments = s.phase === "play" ? bases.filter(b => space.has(b.id) &&
      (!engine.aircraftCapacity || engine.aboard(s, b) + g.count <= engine.carrierCapacity(b)) &&
      engine.validOrder(s, g, { kind: "transfer", target: b.id })).map(b => b.id) : [];
    if (g.count > 1 && (engine.aircraftCapacity || space.has(g.base))) actions.push("split");
    if (targets.reorganize.length) actions.push("reorganize");
    if (assignments.length) actions.push("reassign");
    if (peers.length) actions.push("merge");
    if (actions.length) units.push({ id: g.id, actions, targets, assignments });
  }
  return units;
}

const fields = new Map([
  ["split", ["count"]],
  ["reorganize", ["count", "to"]],
  ["reassign", ["assignmentId"]],
  ["merge", ["to"]]
]);

function validCommand(cmd) {
  const extra = fields.get(cmd.action);
  return cmd.kind === "organization" && extra && Object.keys(cmd).length === 3 + extra.length &&
    extra.every(key => Object.hasOwn(cmd, key)) && typeof cmd.from === "string" &&
    (!extra.includes("count") || (Number.isSafeInteger(cmd.count) && cmd.count > 0)) &&
    (!extra.includes("to") || typeof cmd.to === "string") &&
    (!extra.includes("assignmentId") || typeof cmd.assignmentId === "string");
}

function partNumbersAt(audit) {
  const parts = new Map(), lastNumber = new Map();
  let cursor = 0;
  return (frame = Infinity) => {
    for (; cursor < audit.length; cursor++) {
      const event = audit[cursor];
      if (event.kind !== "organization") continue;
      if (event.frame > frame) break;
      const from = parts.get(event.from) ?? { entryId: event.from, number: 1 };
      if (event.action === "split") {
        const number = (lastNumber.get(from.entryId) ?? 1) + 1;
        lastNumber.set(from.entryId, number);
        parts.set(event.childId, { entryId: from.entryId, number });
      } else if (event.action === "merge") {
        // Historical reunions keep the ID they saved. Its ordinal follows
        // the lower of the two from this frame forward.
        const to = parts.get(event.to) ?? { entryId: event.to, number: 1 };
        parts.set(event.to, { entryId: to.entryId, number: Math.min(from.number, to.number) });
        parts.delete(event.from);
      }
    }
    return parts;
  };
}

const livePartNumbers = new WeakMap();
function partNumbers(audit) {
  if (!livePartNumbers.has(audit)) livePartNumbers.set(audit, partNumbersAt(audit));
  return livePartNumbers.get(audit)();
}

// For a recorded reunion, "from" is the retired part and "to" the survivor.
// Move only surviving aircraft on a partial transfer. Earlier losses remain
// with their source until a whole-part merge transfers that history too.
function move(engine, { flights, aircraftNumbers }, source, cmd, childId) {
  const { action, to, count } = cmd;
  if (action === "split") {
    const number = engine.nextAircraftNumber(aircraftNumbers, source.side, source.name.title);
    flights[childId] = {
      ...source, id: childId, lineage: { entryId: entryOf(source), parentId: source.id },
      name: { ...source.name, number },
      count, initial: count, sorties: 0, searchSorties: 0, elements: []
    };
  } else {
    const target = flights[to];
    if (action === "merge") {
      target.count += source.count;
      target.initial += source.initial;
      delete flights[source.id];
      return;
    }
    target.count += count;
    target.initial += count;
  }
  source.count -= count;
  source.initial -= count;
}

function apply(context, room, side, cmd) {
  if (!validCommand(cmd)) return false;
  const { action, from, to, count, assignmentId } = cmd;
  const unit = available(context, room, side).find(unit => unit.id === from);
  if (!unit?.actions.includes(action)) return false;
  const { state } = room;
  const source = state.flights[from];
  if ((count !== undefined && count >= source.count) ||
      (to !== undefined && !unit.targets[action].includes(to))) return false;
  const event = { ...cmd, side, time: state.time, frame: room.history.length };
  if (action === "reassign") {
    // The engine owns launch, cancellation, diversion and the effective home.
    if (!unit.assignments.includes(assignmentId) ||
        !context.engine.order(state, side, [from], { kind: "transfer", target: assignmentId }).length) return false;
  } else {
    if (action === "split") {
      do { event.childId = randomUUID(); } while (Object.hasOwn(state.flights, event.childId) ||
        Object.hasOwn(state.bases, event.childId) || state.audit.some(item => item.childId === event.childId));
    }
    if (action === "merge") {
      const numbers = partNumbers(state.audit);
      if ((numbers.get(from)?.number ?? 1) < (numbers.get(to)?.number ?? 1)) {
        event.from = to;
        event.to = from;
      }
    }
    move(context.engine, state, state.flights[event.from], event, event.childId);
  }
  state.audit.push(event);
  return true;
}

module.exports = { entries, entryOf, available, validCommand, move, apply, partNumbers, partNumbersAt };
