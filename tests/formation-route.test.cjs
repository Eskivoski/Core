"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const v8 = require("node:v8");
const { planFormationRoute, formationPositions } = require("../engine/modules/aeronaval/formation-route.js");

const members = [
  { id: "slow", speed: 60, pos: { x: 0, y: 0 } },
  { id: "fast", speed: 80, pos: { x: 6, y: -4 } }
];
const meeting = { x: 10, y: 0 };
const waypoints = [meeting, { x: 10, y: 2 }, { x: 13, y: 2 }];
const resolveLeg = ({ phase, memberIds }) =>
  phase === "approach" && memberIds.includes("fast") ? [{ x: 10, y: -4 }] : [];
const order = { members, waypoints, resolveLeg };
const allAt = pos => members.map(({ id }) => ({ id, pos }));

test("Formation schedules 10- and 6-minute approaches and cruises at the slowest speed", () => {
  const plan = planFormationRoute(order);
  assert.equal(plan.rendezvousAt, 10);
  assert.equal(plan.cruiseSpeed, 60);
  assert.deepEqual(plan.approaches.map(({ departAt, duration }) => [departAt, duration]), [[0, 10], [4, 6]]);
  assert.deepEqual(formationPositions(plan, 3), [
    { id: "slow", pos: { x: 3, y: 0 } }, { id: "fast", pos: members[1].pos }
  ]);
  assert.deepEqual(formationPositions(plan, 7), [
    { id: "slow", pos: { x: 7, y: 0 } }, { id: "fast", pos: { x: 10, y: -4 } }
  ]);
  assert.ok(formationPositions(plan, 9.99).every(({ pos }) => pos.x !== meeting.x || pos.y !== meeting.y));
  assert.deepEqual(formationPositions(plan, 10), allAt(meeting));
  assert.deepEqual(formationPositions(plan, 11), allAt({ x: 10, y: 1 }));
  assert.deepEqual(formationPositions(plan, 13), allAt({ x: 11, y: 2 }));
  assert.deepEqual(formationPositions(plan, 20), allAt(waypoints.at(-1)));
});

test("Family departure constraints shift the common arrival and allow a member to wait at the meeting", () => {
  const plan = planFormationRoute({
    ...order,
    members: [members[0], { ...members[1], pos: meeting, readyIn: 12 }],
    waypoints: [meeting],
    resolveLeg: () => []
  });
  assert.deepEqual(plan.approaches.map(approach => approach.departAt), [2, 12]);
  assert.deepEqual(formationPositions(plan, 1).map(({ pos }) => pos), [members[0].pos, meeting]);
  assert.deepEqual(formationPositions(plan, 12), allAt(meeting));
});

test("An infeasible approach, shared leg or schedule leaves the original order and plan intact", () => {
  const original = planFormationRoute(order);
  const before = v8.serialize({ members, waypoints, original });
  for (const blocked of ["approach", "cruise"]) {
    let queries = 0;
    assert.equal(planFormationRoute({
      ...order,
      resolveLeg(leg) {
        return ++queries > 1 && leg.phase === blocked ? null : resolveLeg(leg);
      }
    }), null);
    assert.ok(queries > 1);
  }
  assert.equal(planFormationRoute({
    ...order, allowsPlan: plan => plan.approaches.every(approach => approach.departAt <= 3)
  }), null);
  assert.equal(planFormationRoute({ ...order, members: [members[0], members[0]] }), null);
  assert.equal(planFormationRoute({ ...order, waypoints: [] }), null);
  assert.deepEqual(v8.serialize({ members, waypoints, original }), before);
});

test("A replacement route starts from recovered positions and resumes across the next meeting", () => {
  const initial = planFormationRoute(order);
  const elapsed = 7;
  const recovered = v8.deserialize(v8.serialize({ plan: initial, elapsed }));
  const current = formationPositions(recovered.plan, recovered.elapsed);
  assert.deepEqual(current, formationPositions(initial, elapsed));
  const nextMeeting = { x: 10, y: -4 };
  const replacement = planFormationRoute({
    members: current.map((member, index) => ({ ...members[index], ...member })),
    waypoints: [nextMeeting, { x: 12, y: -4 }],
    resolveLeg: () => []
  });
  assert.deepEqual(formationPositions(replacement, 0), current);
  const checkpoint = v8.deserialize(v8.serialize({ plan: replacement, elapsed: 4 }));
  assert.deepEqual(formationPositions(checkpoint.plan, checkpoint.elapsed + 1), allAt(nextMeeting));
  assert.deepEqual(formationPositions(checkpoint.plan, checkpoint.elapsed + 2), allAt({ x: 11, y: -4 }));
  assert.deepEqual(formationPositions(initial, 11), allAt({ x: 10, y: 1 }));
});
