"use strict";

const isPoint = p => Number.isFinite(p?.x) && Number.isFinite(p?.y);
const copy = ({ x, y }) => ({ x, y });

function appendLeg(track, from, to, speed, via) {
  if (!Array.isArray(via)) return false;
  for (const point of [...via, to]) {
    if (!isPoint(point)) return false;
    const distance = Math.hypot(point.x - from.x, point.y - from.y);
    track.duration += distance / speed * 60;
    if (!Number.isFinite(track.duration)) return false;
    if (distance > 0) track.stops.push({ at: track.duration, pos: copy(point) });
    from = point;
  }
  return true;
}

/**
 * Compile an explicit formation order from current positions. Speeds are in
 * map units per hour. All times are minutes relative to the order.
 *
 * resolveLeg returns intermediate points (an empty array for a direct leg)
 * or null for a blocked leg. A family can reject the complete schedule with
 * allowsPlan, for example when a wait or the shared cruise exceeds endurance.
 * Both callbacks are pure queries. Callers commit only a non-null result.
 */
function planFormationRoute({ members, waypoints, resolveLeg, allowsPlan = () => true, allowSingleMember = false }) {
  if (!Array.isArray(members) || members.length < (allowSingleMember ? 1 : 2) ||
      !Array.isArray(waypoints) || !waypoints.length || ![...waypoints].every(isPoint)) return null;
  const memberIds = new Set();
  const [meeting, ...sharedWaypoints] = waypoints.map(copy);
  const approaches = [];
  let rendezvousAt = 0;
  let cruiseSpeed = Infinity;
  for (const member of members) {
    const { id, pos, speed, readyIn = 0 } = member ?? {};
    if (typeof id !== "string" || !id || memberIds.has(id) || !isPoint(pos) ||
        !Number.isFinite(speed) || speed <= 0 || !Number.isFinite(readyIn) || readyIn < 0) return null;
    memberIds.add(id);
    const track = { origin: copy(pos), duration: 0, stops: [] };
    const via = resolveLeg({ phase: "approach", memberIds: [id], from: copy(pos), to: copy(meeting), speed });
    if (!appendLeg(track, pos, meeting, speed, via)) return null;
    rendezvousAt = Math.max(rendezvousAt, readyIn + track.duration);
    cruiseSpeed = Math.min(cruiseSpeed, speed);
    approaches.push({ id, speed, departAt: 0, ...track });
  }
  const shared = { origin: meeting, duration: 0, stops: [] };
  let from = meeting;
  for (const to of sharedWaypoints) {
    const via = resolveLeg({ phase: "cruise", memberIds: [...memberIds], from: copy(from), to: copy(to), speed: cruiseSpeed });
    if (!appendLeg(shared, from, to, cruiseSpeed, via)) return null;
    from = to;
  }
  if (!Number.isFinite(rendezvousAt + shared.duration)) return null;
  for (const approach of approaches) approach.departAt = rendezvousAt - approach.duration;
  const plan = { rendezvousAt, cruiseSpeed, approaches, shared };
  return allowsPlan(plan) ? plan : null;
}

function trackPosition(track, elapsed) {
  let previous = { at: 0, pos: track.origin };
  if (elapsed <= 0) return copy(previous.pos);
  for (const stop of track.stops) {
    if (elapsed < stop.at) {
      const progress = (elapsed - previous.at) / (stop.at - previous.at);
      return {
        x: previous.pos.x + (stop.pos.x - previous.pos.x) * progress,
        y: previous.pos.y + (stop.pos.y - previous.pos.y) * progress
      };
    }
    previous = stop;
  }
  return copy(previous.pos);
}

// A plan and the elapsed order time are sufficient to resume after recovery.
// The same sampler yields current positions when replacing an active order.
function formationPositions(plan, elapsed) {
  if (!Number.isFinite(elapsed) || elapsed < 0) throw new RangeError("Invalid formation order time");
  if (elapsed >= plan.rendezvousAt) {
    const pos = trackPosition(plan.shared, elapsed - plan.rendezvousAt);
    return plan.approaches.map(({ id }) => ({ id, pos: copy(pos) }));
  }
  return plan.approaches.map(approach => ({
    id: approach.id,
    pos: trackPosition(approach, elapsed - approach.departAt)
  }));
}

module.exports = { planFormationRoute, formationPositions };
