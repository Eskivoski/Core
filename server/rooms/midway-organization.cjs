"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");
const { createRoomFormat } = require("../room-format.cjs");
const { createRecovery } = require("../adapters/midway-1942/recovery.cjs");
const organization = require("../adapters/midway-1942/organization.cjs");
const { validateOrganization } = require("../adapters/midway-1942/organization-recovery.cjs");

function localPilot({ enabled, host, origin, proxyIp, publicDemo, authUrl, paymentsFile, environment }) {
  if (!enabled) return false;
  const local = url => !url || new URL(url).hostname === "127.0.0.1";
  if (environment === "production" || host !== "127.0.0.1" || !local(origin) || proxyIp || publicDemo || !local(authUrl)) {
    throw new Error("Midway organization requires an unproxied local test server");
  }
  if (paymentsFile) {
    const config = JSON.parse(fs.readFileSync(paymentsFile, "utf8"));
    if (config.environment !== "sandbox" ||
        [config.merchants, config.plans, config.subscriptions].some(map => Object.keys(map).length)) {
      throw new Error("Midway organization only supports the local developer payment fixture");
    }
  }
  return true;
}

// A loopback listener may still sit behind a public reverse proxy.
function localRequest(req) {
  const { localPort, remoteAddress } = req.socket;
  const host = req.headers.host;
  return remoteAddress === "127.0.0.1" &&
    (host === "127.0.0.1:" + localPort || (localPort === 80 && host === "127.0.0.1")) &&
    !Object.keys(req.headers).some(key => key === "forwarded" || key.startsWith("x-forwarded-"));
}

const versions = { saveVersion: 2, historyVersion: 2 };
const formats = new WeakMap();

function initialize(context, room, capture) {
  if (!organization.entries(context, room.state.demo).size) return;
  Object.assign(room, versions, { organization: true });
  capture(room);
}

function recover(context, room, id, enabled) {
  if (!enabled || !context || room.organization !== true || context.scenario.manifest.id !== "midway-1942") {
    throw new Error("Midway organization support and a matching definition are required");
  }
  if (!formats.has(context)) {
    const { scenario, engine } = context;
    const restore = createRecovery(scenario, engine, validateOrganization);
    formats.set(context, createRoomFormat(scenario, restore, versions));
  }
  formats.get(context).recover(room, id);
}

// Keep requests private to the seat. A request can be retried after recovery,
// even if its source was retired or the ordinary 32-command window has moved.
function submit(context, room, side, input, epoch, capture, persist) {
  const seat = room.seats[side];
  const { id, revision, cmd } = input;
  const fields = Object.keys(cmd).sort().map(key => [key, cmd[key]]);
  const digest = createHash("sha256").update(JSON.stringify([input.epoch, revision, fields])).digest("hex");
  const prior = seat.organization?.get(id);
  if (prior) return prior.digest === digest ? prior.status : 409;
  if (seat.recent.some(entry => entry.id === id) || epoch !== input.epoch || seat.revision !== revision) return 409;

  // Stage mutable simulation data separately. Frames are immutable and can
  // be shared. Publish the transition and its receipt only after the rename.
  const { rng, ...state } = room.state;
  const nextSeat = { ...seat, revision: revision + 1, organization: new Map(seat.organization) };
  const next = {
    ...room, seats: { ...room.seats, [side]: nextSeat }, lastOrganizationAt: Date.now(),
    state: context.engine.attachRandom(structuredClone(state)), history: room.history.slice()
  };
  const accepted = organization.apply(context, next, side, cmd);
  if (accepted) capture(next);
  const status = accepted ? 200 : 422;
  nextSeat.organization.set(id, { digest, status });
  persist(next);
  Object.assign(room, next);
  return status;
}

// An effective transfer can occur between regular replay samples.
function changedHome(room) {
  const flights = room.state.flights;
  const previous = room.history.at(-1).flights;
  return previous.length !== Object.keys(flights).length || previous.some(g => g.home !== flights[g.id]?.home);
}

module.exports = { localPilot, localRequest, initialize, recover, submit, changedHome, available: organization.available };
