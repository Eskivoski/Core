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

function configure(env, { host, origin, basePath, proxyIp, canonicalIp, publicDemo, pilotLogin, supabase, payments }) {
  const flag = name => {
    const value = env[name] ?? "0";
    if (value !== "0" && value !== "1") throw new Error(name + " must be 0 or 1");
    return value === "1";
  };
  const remote = flag("MIDWAY_REMOTE_ORGANIZATION");
  const grouping = flag("MIDWAY_REMOTE_GROUPING");
  if (grouping && !remote) throw new Error("MIDWAY_REMOTE_GROUPING requires MIDWAY_REMOTE_ORGANIZATION");
  const pilot = env.MIDWAY_PILOT_ORGANIZATION === "1";
  const pilotGrouping = env.MIDWAY_PILOT_GROUPING === "1";
  if (remote) {
    if (pilot || pilotGrouping) throw new Error("Do not mix remote and pilot organization options");
    const url = env.PUBLIC_ORIGIN && new URL(env.PUBLIC_ORIGIN);
    if (!supabase || !payments || publicDemo || pilotLogin || host !== "127.0.0.1" || !basePath || !proxyIp ||
        url?.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) {
      throw new Error("Remote Midway organization requires verified email, P1, HTTPS and a trusted proxy");
    }
  }
  const local = localPilot({
    enabled: pilot, host, origin, proxyIp, publicDemo, authUrl: env.MIDWAY_SUPABASE_AUTH_URL,
    paymentsFile: env.MIDWAY_PAYMENTS_FILE, environment: env.NODE_ENV
  });
  const remoteMidway = room => remote && room.scenario?.id === "midway-1942";
  const remotePvp = room => remoteMidway(room) && room.mode === "pvp";
  const remoteSolo = room => remoteMidway(room) && (room.mode === "ai" || room.mode === "demo");
  return {
    grouping: grouping || (local && pilotGrouping),
    initialize(context, room, capture) {
      if (local || remotePvp(room) || remoteSolo(room)) initialize(context, room, capture, remoteSolo(room));
    },
    // Preserve local pilot solo saves outside the remote recovery and retention policy.
    supports: room => room.remoteSoloOrganization === true ? remoteSolo(room) : local || remotePvp(room),
    // Transport only. The regular P1 and seat checks still apply to every room.
    allowsRequest(req) {
      if (local) return localRequest(req);
      if (!remote) return true;
      const protocol = req.headers["x-forwarded-proto"];
      return canonicalIp(req.socket.remoteAddress) === proxyIp && Boolean(canonicalIp(req.headers["x-midway-client-ip"])) &&
        (protocol === undefined || protocol === "https");
    }
  };
}

const versions = Object.freeze({ saveVersion: 2, historyVersion: 2 });
const formats = new WeakMap();

function initialize(context, room, capture, remoteSolo) {
  if (!organization.entries(context, room.state.demo).size) return;
  Object.assign(room, versions, { organization: true });
  if (remoteSolo) room.remoteSoloOrganization = true;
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
function submit(context, room, side, input, epoch, capture, persist, waitingForResume, allowTaskForces = false) {
  const seat = room.seats[side];
  const { id, revision, cmd } = input;
  const fields = Object.keys(cmd).sort().map(key => [key, cmd[key]]);
  const digest = createHash("sha256").update(JSON.stringify([input.epoch, revision, fields])).digest("hex");
  const prior = seat.organization?.get(id);
  if (prior) return prior.digest === digest ? prior.status : 409;
  if (seat.recent.some(entry => entry.id === id) || epoch !== input.epoch || seat.revision !== revision) return 409;
  if (waitingForResume) return 422;

  // Stage mutable simulation data separately. Frames are immutable and can
  // be shared. Publish the transition and its receipt only after the rename.
  const { rng, ...state } = room.state;
  const nextSeat = { ...seat, revision: revision + 1, organization: new Map(seat.organization) };
  const next = {
    ...room, seats: { ...room.seats, [side]: nextSeat }, lastOrganizationAt: Date.now(),
    state: context.engine.attachRandom(structuredClone(state)), history: room.history.slice()
  };
  const naval = cmd.kind === "taskForce";
  const accepted = naval
    ? allowTaskForces && taskForceCommand(context.engine, next.state, side, cmd)
    : organization.apply(context, next, side, cmd);
  if (accepted) {
    capture(next);
    if (naval) next.version++;
  }
  const status = accepted ? 200 : 422;
  nextSeat.organization.set(id, { digest, status, ...(naval ? { kind: "taskForce" } : {}) });
  persist(next);
  Object.assign(room, next);
  return status;
}

function taskForceCommand(engine, state, side, cmd) {
  if (cmd.number !== undefined && (!Number.isSafeInteger(cmd.number) || cmd.number < 1)) return false;
  if (cmd.ids !== undefined && (!Array.isArray(cmd.ids) || cmd.ids.length > 100 ||
      !cmd.ids.every(id => typeof id === "string"))) return false;
  if (cmd.route !== undefined && (!Array.isArray(cmd.route) || cmd.route.length > 32)) return false;
  return engine.taskForces.command(state, side, cmd);
}

// An effective transfer can occur between regular replay samples.
function changedHome(room) {
  const flights = room.state.flights;
  const previous = room.history.at(-1).flights;
  return previous.length !== Object.keys(flights).length || previous.some(g => g.home !== flights[g.id]?.home);
}

module.exports = { configure, localPilot, localRequest, versions, recover, submit, changedHome, available: organization.available,
  partNumbers: organization.partNumbers, partNumbersAt: organization.partNumbersAt };
