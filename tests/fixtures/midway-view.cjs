"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");

function withoutReadTime(view) {
  // Historical Core versions do not expose a play session.
  if (!Object.hasOwn(view, "playSession")) return view;
  const { now, ...playSession } = view.playSession;
  assert.ok(Number.isFinite(now), "Expected a finite play session read time");
  return { ...view, playSession };
}

async function resumeRecoveredPlay(server, api, host, guest) {
  const state = async cookie => (await server.request(api + "/estado", cookie)).data;
  const opening = await state(host);
  if (opening.game.phase !== "play") return opening;
  assert.equal(opening.waitingForResume, true);
  async function vote(paused) {
    // Both seats must be present before either can vote.
    const views = await Promise.all([state(host), state(guest)]);
    for (const [index, cookie] of [host, guest].entries()) {
      const { epoch, revision } = views[index];
      await server.request(api + "/orden", cookie,
        { id: randomUUID(), epoch, revision, cmd: { kind: "pause", paused } });
    }
  }
  await vote(true);
  // An agreed pause keeps the fixture deterministic while allowing orders.
  await vote(false);
  const resumed = await state(host);
  assert.equal(resumed.pauseReason, "agreed");
  assert.equal(resumed.waitingForResume, false);
  return resumed;
}

module.exports = { withoutReadTime, resumeRecoveredPlay };
