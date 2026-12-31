"use strict";
const http = require("node:http");
const { randomBytes, createHmac, createHash } = require("node:crypto");
const fs = require("node:fs");
const { isIP, SocketAddress } = require("node:net");
const path = require("node:path");
const v8 = require("node:v8");
const { performance } = require("node:perf_hooks");
// Only the validated single-scenario service has Website's My Games flow.
const installed = require.main?.filename === path.join(__dirname, "midway-service.cjs");
const { createCatalog } = require("./scenario-catalog.cjs");
const { serveReferenceAsset } = require("./midway-v07-assets.cjs");
const { roomMetadata } = require("./room-format.cjs");
const { validChart } = require("./adapters/midway-1942/recovery.cjs");
const { cookieName, createPolicy } = require("./authorization/policy.cjs");
const { createEmailLimiter, createSupabaseAuth } = require("./authorization/supabase.cjs");
const { createPayments } = require("./authorization/paypal.cjs");
const { openInvitations } = require("./authorization/invitations.cjs");
const { projectCounters, projectClassifications } = require("./adapters/midway-1942/counters.cjs");
const grouping = require("./adapters/midway-1942/operational-groups.cjs");
const organization = require("./rooms/midway-organization.cjs");

const modulePath = name => path.join(__dirname, "../engine/modules/aeronaval", name);
const source = fs.readFileSync(modulePath("midway-engine.js"), "utf8").replace(/\r\n/g, "\n");
const preview = source.replace(/^  \/\/ BEGIN SERVER SIMULATION\n[\s\S]*?^  \/\/ END SERVER SIMULATION\n/gm, "");
if (preview === source || preview.includes("SERVER SIMULATION")) throw new Error("Invalid preview boundaries");
const generatedAssets = new Map([
  ["/aeronaval-engine.js", preview],
  ["/flight-operations.js", fs.readFileSync(modulePath("flight-operations.js"), "utf8")]
]);

const dataDir = path.resolve(process.env.DATA_DIR || "./data-014");
const origin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : null;
const secure = origin?.startsWith("https://") ?? false;
const host = process.env.HOST || "127.0.0.1";
const localReferenceMedia = process.env.MIDWAY_V07_REFERENCE_ASSETS === "1";
const publicReferenceMedia = process.env.MIDWAY_V07_PUBLIC_ASSETS === "1";
// The installed entry point validates the HTTPS origin, proxy and listener
// before requiring this server. Keep the local opt-in independent of it.
if (localReferenceMedia && (host !== "127.0.0.1" || !origin || new URL(origin).hostname !== host)) {
  throw new Error("Reference assets require loopback");
}
if (publicReferenceMedia && (!installed || !secure)) {
  throw new Error("Public reference assets require the installed HTTPS service");
}
const referenceMedia = localReferenceMedia || publicReferenceMedia;
const basePathPattern = /^(?:\/[a-zA-Z0-9_-]+)+$/;
const basePath = process.env.PUBLIC_BASE_PATH || "";
if (basePath && !basePathPattern.test(basePath)) throw new Error("Invalid PUBLIC_BASE_PATH");
const circuit = process.env.CIRCUIT_PILOT_PLAYERS_FILE ? require("./rooms/circuit-pilot.cjs") : null;
const historical = process.env.HISTORICAL_PILOT_PLAYERS_FILE ? require("./rooms/historical-pilot.cjs") : null;
const circuitPlayers = circuit?.pilotPlayers(process.env);
const historicalPlayers = historical?.pilotPlayers(process.env);
const localRequest = circuit || historical ? require("./rooms/local-pilot.cjs").localRequest : null;
const v07Rules = process.env.MIDWAY_V07_RULES ?? "0";
if (v07Rules !== "0" && v07Rules !== "1") throw new Error("MIDWAY_V07_RULES must be 0 or 1");
const scenarios = createCatalog({
  file: process.env.SCENARIO_CATALOG_FILE, basePath, singleId: process.env.SCENARIO_ID || "midway-1942",
  library: path.resolve(process.env.LIBRARY_DIR || path.join(__dirname, "../../Library"))
}, { enableTestCircuit: Boolean(circuitPlayers), enableHistoricalPilot: Boolean(historicalPlayers),
  enableMidwayV07Rules: v07Rules === "1", enableMidwayV07Assets: referenceMedia });
// Only Midway saves may enter the root directory's clock and retention loop,
// even if a turn-based save is accidentally copied into that directory.
const catalog = {
  ...scenarios,
  recover(room, id) {
    scenarios.recover(room, id);
    if (room.scenario.ruleset !== "aeronaval.midway") throw new Error("Expected a Midway room");
  }
};
if (!process.env.MIDWAY_ACCESS_FILE) throw new Error("Set MIDWAY_ACCESS_FILE to a private authorization store");
const contextOf = catalog.context;
const publicDemo = process.env.MIDWAY_PUBLIC_DEMO_ONLY === "1";
const supabaseSettings = {
  url: process.env.MIDWAY_SUPABASE_AUTH_URL,
  key: process.env.MIDWAY_SUPABASE_PUBLISHABLE_KEY,
  secretFile: process.env.MIDWAY_SESSION_SECRET_FILE
};
const supabase = Object.values(supabaseSettings).some(Boolean)
  ? createSupabaseAuth({ ...supabaseSettings, cookiePath: basePath || "/", secure,
    emailDomain: process.env.MIDWAY_AUTH_EMAIL_DOMAIN }) : null;
const paymentsFile = process.env.MIDWAY_PAYMENTS_FILE;
const payments = paymentsFile ? createPayments(paymentsFile, undefined, {
  developerOnly: Boolean(circuitPlayers || historicalPlayers), installed
}) : null;
const invitationsLimit = process.env.MIDWAY_INVITATIONS_LIMIT ?? "3";
if (payments && (!/^\d+$/.test(invitationsLimit) || !Number.isSafeInteger(Number(invitationsLimit)))) {
  throw new Error("MIDWAY_INVITATIONS_LIMIT must be a non-negative integer");
}
const access = createPolicy(process.env.MIDWAY_ACCESS_FILE, supabase?.account, publicDemo, payments, supabase?.sessionKey);
const refreshPlayerPayment = req => payments.refresh(supabase.account(req), supabase.sessionKey(req));
const allowEmail = publicDemo || payments ? createEmailLimiter() : null;
const previousBases = process.env.PREVIOUS_BASE_PATHS ? process.env.PREVIOUS_BASE_PATHS.split(",") : [];
const previousBasePaths = [...new Set(previousBases.map(entry => {
  const previous = entry.trim();
  if (previous === "/") return "";
  if (!basePathPattern.test(previous)) throw new Error("Invalid PREVIOUS_BASE_PATHS");
  return previous;
}))].filter(value => value !== basePath);
if (Object.values(catalog.bases).some(base => previousBasePaths.includes(base))) {
  throw new Error("PREVIOUS_BASE_PATHS overlaps a scenario route");
}
const proxyIp = canonicalIp(process.env.TRUSTED_PROXY_IP || "");
if (process.env.TRUSTED_PROXY_IP && !proxyIp) throw new Error("Invalid TRUSTED_PROXY_IP");
const port = Number(process.env.PORT || 8080);
if (supabase && !secure && host !== "127.0.0.1") throw new Error("Supabase sign-in requires HTTPS outside loopback");
const pilotLogin = process.env.MIDWAY_PILOT_LOGIN === "1";
if (payments && publicDemo) throw new Error("PayPal access and public demo-only mode cannot both be enabled");
if ((publicDemo || payments) && (!supabase || pilotLogin || !basePath || host !== "127.0.0.1" ||
    !origin || (!secure && new URL(origin).hostname !== "127.0.0.1"))) {
  throw new Error("Public access requires email sign-in, a dedicated base path, and an HTTPS origin outside loopback");
}
if (pilotLogin && (host !== "127.0.0.1" || proxyIp || (origin && new URL(origin).hostname !== "127.0.0.1"))) {
  throw new Error("Pilot reference entry is only available on a local, unproxied server");
}
const organizationPolicy = organization.configure(process.env, {
  host, origin, basePath, proxyIp, canonicalIp, publicDemo, pilotLogin, supabase, payments
});
const groupingEnabled = organizationPolicy.grouping;
const recordFrame = groupingEnabled ? grouping.withGroups(capture, contextOf) : capture;
const lifetime = 7 * 24 * 3600_000;
const disconnectGrace = 12_000;
const warningPercent = Number(process.env.MIDWAY_PLAY_SESSION_WARNING_PERCENT ?? "10");
if (!Number.isFinite(warningPercent) || warningPercent <= 0 ||
    !Number.isSafeInteger(Math.ceil(warningPercent * 60_000))) {
  throw new Error("MIDWAY_PLAY_SESSION_WARNING_PERCENT must be a positive, finite percentage");
}
// These leases belong to connected players, independently of account cookies
// and saved seats. A process restart ends the previous connections.
const playSessions = new WeakMap();
const viewControls = new WeakMap();
const accountControls = new Map();
const savedRoomSwitches = new Map();
const savedRoomSwitchWindow = 30_000;
const chatLimit = 80;
const chatLength = 240;
const chatInterval = 750;
const rooms = new Map();
const resumeRequired = new WeakSet();
const unavailable = new Map();
const creation = new Map();
const token = () => randomBytes(24).toString("hex");
const bootKey = randomBytes(32);
const epochFor = (room, side) => createHmac("sha256", bootKey)
  .update(room.id + ":" + side + ":" + (playSessions.get(room)?.[side]?.generation ?? "") +
    ":" + (viewControls.get(room)?.[side]?.revision ?? ""))
  .digest("hex").slice(0, 24);
const hash = value => createHash("sha256").update(value).digest("hex");
const speeds = [.5, 1, 2, 4];
const assets = new Map([
  ["/favicon.ico", ["favicon.ico", "image/x-icon"]],
  ...["text", "engine", "room-transport"]
    .map(name => ["/" + name + ".js", [name + ".js", "text/javascript; charset=utf-8"]])
]);
const media = Boolean(catalog.main.referenceAssets);
// An API-only process or another game may run without the Midway client.
let board;
const loadBoard = () => board ??= require("./midway-board.cjs").loadBoard(installed, media);
const pages = new Set(["/", "/demo", "/login"]);
const websitePreview = process.env.MIDWAY_WEBSITE_PREVIEW_DIR
  ? fs.realpathSync(process.env.MIDWAY_WEBSITE_PREVIEW_DIR) : null;
const websiteTypes = new Map([
  [".html", "text/html; charset=utf-8"], [".css", "text/css; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"], [".png", "image/png"], [".webp", "image/webp"],
  [".svg", "image/svg+xml"], [".ico", "image/x-icon"], [".woff2", "font/woff2"]
]);
const pilots = new Map();
for (const [pilot, players] of [[circuit, circuitPlayers], [historical, historicalPlayers]]) {
  if (players) pilots.set(pilot.scenarioId, pilot.create({
    catalog: scenarios, dataDir, players, supabase, types: websiteTypes,
    secretFile: supabaseSettings.secretFile, accessFile: process.env.MIDWAY_ACCESS_FILE
  }));
}

function canonicalIp(address) {
  if (typeof address !== "string") return undefined;
  const version = isIP(address);
  if (!version) return undefined;
  const { address: normalized } = new SocketAddress({ address, family: version === 4 ? "ipv4" : "ipv6" });
  return normalized.startsWith("::ffff:") ? normalized.slice(7) : normalized;
}

function clientIp(req) {
  const peer = canonicalIp(req.socket.remoteAddress);
  // Only the configured reverse proxy may supply the client IP header.
  return proxyIp && peer === proxyIp ? canonicalIp(req.headers["x-midway-client-ip"]) ?? peer : peer;
}

fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
const invitations = payments ? openInvitations(path.resolve(process.env.MIDWAY_INVITATIONS_DB ||
  path.join(dataDir, "profiles-and-invitations.sqlite")), Number(invitationsLimit)) : null;
for (const name of fs.readdirSync(dataDir).filter(name => /^[a-f0-9]{24}\.bin$/.test(name))) {
  const file = path.join(dataDir, name);
  const id = name.slice(0, -4);
  let room;
  try {
    room = v8.deserialize(fs.readFileSync(file));
    if (room?.organization) organization.recover(catalog.context(room), room, id, organizationPolicy.supports(room));
    else catalog.recover(room, id);
    // Retention applies only to files this process can actually recover.
    if (Date.now() - Math.max(room.activeAt, room.lastOrganizationAt ?? 0) > lifetime) {
      fs.unlinkSync(file);
      continue;
    }
    room.clock = 0;
    if (installed) room.invitation = null;
    room.seen = {};
    if (room.state.phase === "play" && !room.paused) pauseForDisconnect(room);
    if (room.mode === "pvp" && room.state.phase === "play") {
      room.pauseVote = null;
      resumeRequired.add(room);
    }
    rooms.set(room.id, room);
  } catch (error) {
    console.error("Room %s preserved, recovery failed: %s", name, error.message);
    if (room?.id === id && room.seats) {
      const { hostSide, mode, players, seats, guestSponsored } = room;
      unavailable.set(id, { id, hostSide, mode, players, seats, guestSponsored,
        scenario: { id: room.scenario?.id ?? "midway-1942" } });
    }
  }
}

async function refreshRoom(req, room) {
  if (payments && room.mode !== "demo") {
    await Promise.all([refreshPlayerPayment(req), payments.refresh(access.hostAccount(room))]);
  }
}

async function missingRoom(req, res, route, id) {
  const saved = unavailable.get(id);
  // Preserve T03 diagnostics at the original base for an unknown scenario.
  if (saved && (saved.scenario.id === route.id ||
      (route === catalog.main && !Object.hasOwn(catalog.bases, saved.scenario.id)))) {
    const account = supabase?.account(req);
    const side = account && saved.players ? route.current.sides.find(key => saved.seats[key] && saved.players?.[key] === account)
      : playerSeat(req, saved, route.current.sides)?.side;
    if (side) await refreshRoom(req, saved);
    if (side && access.room(req, saved, side)) {
      return json(res, 409, { error: "incompatible_room",
        message: "Saved room preserved. A compatible scenario, rules and save reader are required." });
    }
  }
  return json(res, 404, { error: "missing" });
}

function persist(room) {
  const file = path.join(dataDir, room.id + ".bin");
  const { rng, ...state } = room.state;
  const { seen, ...saved } = room;
  fs.writeFileSync(file + ".tmp", v8.serialize({ ...saved, state }), { mode: 0o600 });
  fs.renameSync(file + ".tmp", file);
}

function deleteRoom(room) {
  // Finish disk operations before dropping the live room. Leave the P1
  // profile and sponsored invitation history intact.
  const file = path.join(dataDir, room.id + ".bin");
  fs.rmSync(file + ".tmp", { force: true });
  fs.rmSync(file, { force: true });
  rooms.delete(room.id);
  for (const [digest, link] of links) if (link.room === room) links.delete(digest);
  for (const seat of Object.values(room.seats)) migrations.delete(seat);
}

function openPlaySession(room, side, now = Date.now(), prior) {
  let entries = playSessions.get(room);
  if (!entries) playSessions.set(room, entries = {});
  const { engine } = contextOf(room);
  const duration = prior?.duration ??
    (room.mode === "demo" ? engine.DEMO_LIMIT : engine.LIMIT) * 60_000 / (engine.SCALE * room.speed);
  const expiresAt = now + 2 * duration;
  entries[side] = { generation: token(), duration, expiresAt, closesAt: expiresAt + duration * warningPercent / 100 };
}

function playSessionStatus(entry, now) {
  if (!entry || entry.closed || now >= entry.closesAt) return "closed";
  return now >= entry.expiresAt ? "warning" : "active";
}

function checkPlaySession(room, side, now) {
  const entry = playSessions.get(room)?.[side];
  const status = playSessionStatus(entry, now);
  if (entry && status !== "active" && !entry.interrupted) {
    entry.interrupted = true;
    delete room.seen[side];
    room.version++;
    interrupt(room);
  }
  return status;
}

function presence(req) {
  return { at: Date.now(), session: payments && supabase.presence(req) };
}

function activeControl(accountId, now) {
  const control = accountControls.get(accountId);
  if (!control) return undefined;
  if (now - control.at < disconnectGrace && rooms.get(control.room.id) === control.room) return control;
  accountControls.delete(accountId);
}

function setControl(req, accountId, room, side, view, at) {
  let controls = viewControls.get(room);
  if (!controls) viewControls.set(room, controls = {});
  const control = { accountId, room, side, view, at, revision: token(), sessionKey: supabase.sessionKey(req) };
  controls[side] = control;
  accountControls.set(accountId, control);
}

function releaseControl(control) {
  control.at = -Infinity;
  if (accountControls.get(control.accountId) === control) accountControls.delete(control.accountId);
}

function commitRoomSwitch(req, control, destination, targetSide, now) {
  const { room, side, accountId } = control;
  const saved = { ...room, activeAt: now, version: room.version + 1 };
  if (room.state.phase === "play") {
    Object.assign(saved, { paused: true, pauseReason: "disconnect", pauseVote: null, clock: 0 });
  }
  if (room.mode === "pvp") {
    saved.switchDepartures = [...new Set([...(room.switchDepartures ?? []), side])];
  }
  try {
    persist(saved);
  } catch (error) {
    console.error("Could not save room before switch: %s", error.code ?? error.name);
    return false;
  }
  Object.assign(room, saved);
  delete room.seen[side];
  releaseControl(control);
  control.switchedTo = destination.id;
  // The new document must still authorize normal entry.
  setControl(req, accountId, destination, targetSide, null, now);
  return true;
}

function rejectOtherRoom(res, active, room) {
  if (!active || active.room === room) return false;
  json(res, 409, { error: "control_other_room" });
  return true;
}

function authorizeControl(req, res, accountId, room, side, now, { enter = false, transfer } = {}) {
  if (!installed) return true;
  const view = req.headers["x-midway-control"];
  if (typeof view !== "string" || !/^[a-f0-9-]{36}$/.test(view)) {
    json(res, 400, { error: "control_view" });
    return false;
  }
  const current = viewControls.get(room)?.[side];
  if (current?.switchedTo && current.view === view) {
    json(res, 409, { error: "control_available" });
    return false;
  }
  const active = activeControl(accountId, now);
  if (rejectOtherRoom(res, active, room)) return false;
  // Only an entry can claim a vacant or reserved room. A transfer is scoped
  // to the current view generation of this same room.
  if (transfer !== undefined ? active?.view && active.side === side && transfer === active.revision : enter && !active?.view) {
    setControl(req, accountId, room, side, view, now);
    return true;
  }
  if (transfer === undefined && active?.view === view && active.side === side) {
    active.sessionKey = supabase.sessionKey(req);
    return true;
  }
  json(res, 409, active?.view
    ? { error: "control_occupied", transfer: active.revision }
    : { error: "control_available" });
  return false;
}

function markPresent(room, side, req) {
  const seen = presence(req);
  // Check both previous leases before this request can renew either of them.
  if (room.state.phase === "play" && !contextOf(room).sides.every(player => isPresent(room, player, seen.at))) {
    interrupt(room);
  }
  room.seen[side] = seen;
  if (room.switchDepartures?.includes(side)) {
    room.switchDepartures = room.switchDepartures.filter(player => player !== side);
  }
  const control = viewControls.get(room)?.[side];
  if (control) control.at = seen.at;
}

function isPresent(room, side, now = Date.now()) {
  const seen = room.seen[side];
  return side === room.state.computerSide || (
    playSessionStatus(playSessions.get(room)?.[side], now) === "active" && now - (seen?.at ?? 0) < disconnectGrace &&
    (!seen?.session || seen.session.valid(now)));
}

function waitingForResume(room) {
  return room.mode === "pvp" && room.paused && (room.pauseReason === "disconnect" || resumeRequired.has(room));
}

function pauseForDisconnect(room) {
  room.paused = true;
  room.pauseReason = "disconnect";
  room.pauseVote = null;
  room.clock = 0;
  room.version++;
}

function interrupt(room) {
  if (room.state.phase !== "play") return;
  if (!room.paused) pauseForDisconnect(room);
  else {
    const startsWaiting = room.mode === "pvp" && !waitingForResume(room);
    if (!startsWaiting && !room.pauseVote) return;
    if (startsWaiting) resumeRequired.add(room);
    room.pauseVote = null;
    room.version++;
  }
  persist(room);
}

function forgetSession(req) {
  const key = supabase.sessionKey(req);
  const accountId = installed && supabase.account(req);
  supabase.forget(req, payments, installed);
  if (!key) return;
  const control = accountControls.get(accountId);
  if (control?.sessionKey === key) releaseControl(control);
  for (const room of rooms.values()) {
    for (const [side, seen] of Object.entries(room.seen)) {
      if (seen.session?.key !== key) continue;
      delete room.seen[side];
      interrupt(room);
    }
  }
}

const fields = (object, keys) => Object.fromEntries(keys.filter(key => object[key] !== undefined)
  .map(key => [key, object[key]]));
const contactId = (room, side, id) => "c-" + createHmac("sha256", room.secret)
  .update(side + ":" + id).digest("hex").slice(0, 32);
function deckOccupancy(M, s, b) {
  const capacity = M.carrierCapacity(b);
  if (!Number.isFinite(capacity)) return {};
  return { capacity, aboard: M.aboard(s, b), ...(M.aircraftCapacity && { capacityUnit: "aircraft" }) };
}

// Describe the loaded room, independently of the current creation catalog.
// These hints never grant authority to submit a command.
function boardOptions(room, M, game) {
  return {
    map: M.MAP, zone: M.ZONES[game.human],
    limitMinutes: room.mode === "demo" ? M.DEMO_LIMIT : M.LIMIT, scale: M.SCALE,
    speeds: room.mode === "pvp" ? [] : speeds,
    visibleContacts: M.visibleContacts(Object.values(game.intel[game.human]), game.time).map(c => c.id),
    capabilities: {
      flightProfile: M.draftFlight, missions: M.draftMissions,
      organization: Boolean(room.organization),
      taskForce: Boolean(room.organization && groupingEnabled),
      coordination: Boolean(M.coordination)
    }
  };
}

function visibleState(room, side) {
  const { engine: M, scenario } = contextOf(room);
  const s = room.state;
  const intel = s.intel[side];
  const target = id => id == null || id === "midway" ||
    s.flights[id]?.side === side || s.bases[id]?.side === side ? id :
    Object.hasOwn(intel, id) ? contactId(room, side, id) : null;
  const friendlyBases = Object.values(s.bases).filter(b => b.side === side);
  const friendlyFlights = Object.values(s.flights).filter(g => g.side === side);
  const partNumbers = room.organization ? organization.partNumbers(s.audit) : undefined;
  const counters = projectCounters(scenario, friendlyBases, friendlyFlights, partNumbers);
  const classifications = projectClassifications(scenario, friendlyBases, friendlyFlights);
  const bases = Object.fromEntries(friendlyBases.map(b =>
    [b.id, { ...fields(b, ["id", "name", "side", "pos", "kind", "island", "speed", "heading", "route",
      "routeTimes", "routeSpeed", "hp", "deck", "disabledUntil", "closedTime", "lostAt", "installations",
      "runways", "runwayRepairAt", "launchBatchSize", "nextLaunchBatch", "priorityDepartureAt"]),
      ...deckOccupancy(M, s, b), followTarget: target(b.followTarget),
      counter: counters.get(b.id), classification: classifications.get(b.id), navalVisual: scenario.navalVisuals?.get(b.id) }]));
  if (side === "jp") {
    const b = s.bases.midway;
    // Midway is printed on the public map. Its damage is enemy intelligence.
    bases.midway = { id: b.id, name: b.name, side: b.side, kind: b.kind, island: true,
      pos: b.pos, route: [], hp: s.midwayIntel.destroyed ? 0 : 100 };
  }
  const flights = Object.fromEntries(friendlyFlights.map(g => [
    g.id, {
      ...fields(g, ["id", "type", "name", "side", "base", "origin", "home", "count", "initial",
        "state", "until", "launchReadyAt", "spent", "armed", "sorties", "package", "opening", "firstLaunchAt", "searchPattern", "transferDestination", "lostPosition", "lostAt", "searchSorties"]),
      ...(M.draftFlight ? { flightLevel: g.flightLevel ?? 0, maxSpeed: Boolean(g.maxSpeed) } : {}),
      ...(M.draftFlight && g.order?.kind === "route" && g.package != null
        ? { routeEstimate: M.flightEstimate(s, g, g.order) } : {}),
      ...(M.draftMissions ? fields(g, ["payload", "serviceAmmo", "serviceRemaining", "launchPriority"]) : {}),
      counter: counters.get(g.id),
      classification: classifications.get(g.id),
      order: g.order && { ...fields(g.order, ["kind", "route", "pos", "escortPackage", "payload", "requiresStrike",
        ...(M.coordination ? ["coordination", "launchAt", "coordinatedWave"] : [])]),
        target: target(g.order.target) },
      elements: g.elements.map(e => ({
        ...fields(e, ["id", "group", "status", "pos", "heading", "count", "fuel", "kind", "route", "returning",
          "last", "landing", "recoveryBase", "orbitSince", "escortPackage", "deniedLanding", "posOrder", "routeEnd", "noBaseReported"]),
        ...(M.draftFlight ? fields(e, ["level", "levelTarget", "levelChangeAt"]) : {}),
        ...(M.draftMissions ? fields(e, ["ammo"]) : {}),
        ...(e.status === "air" && {
          speed: M.airSpeed(s, g, e),
          ...(M.TYPES[g.type].scout && {
            navalDetectionRadius: M.navalDetectionRadius(g, e),
            ...(e.kind === "follow" && !e.returning && {
              observingTarget: M.scoutSeesContact(g, e, M.contactFor(s, side, e.target))
            })
          })
        }),
        engagement: Boolean(e.engagement),
        opponents: e.engagement ? (e.engagement.a === e ? [e.engagement.d, e.engagement.escort] : [e.engagement.a])
          .map(opponent => opponent && target(opponent.id)).filter(Boolean) : undefined,
        target: target(e.target)
      }))
    }
  ]));
  const preview = scenario.manifest.rulesVersion === 5;
  const history = Object.values(intel);
  const contacts = (preview ? M.visibleContacts(history, s.time) : history).map(c => {
    const id = contactId(room, side, c.id);
    return [id, { ...fields(c, ["kind", "pos", "label", "source", "seen", "live", "velocity", "unitType",
      "observedClass", "heading", "number", "maxSpeed", "damage", "closed", "assessedAt", "sunk", "sunkAt",
      "eliminated", "observedLosses", "initialCount"]),
      ...(c.eliminated && fields(c, ["lostAt", "lostPosition"])),
      ...(preview && c.source === "visual" && c.kind === "air" ? fields(c, ["observedLevel"]) : {}),
      airGroup: c.airGroup ? contactId(room, side, "group:" + c.airGroup) : undefined, id }];
  });
  return {
    time: s.time, phase: s.phase, human: side, bases, flights,
    // Keep mission prerequisites without retaining expired fixes on the 6/5 wire.
    ...(preview && { contactHistory: { any: history.length > 0, navalStrike: M.navalStrikeUnlocked(s, side) } }),
    ...(M.coordination && { demo: s.demo, coordinated: (s.coordinated ?? [])
      .filter(p => p.side === side).map(p => ({
        ...fields(p, ["id", "wave", "side", "ids", "point", "route", "meetAt", "deadline", "awaiting"]),
        ...(room.mode === "pvp" && { fallback: p.fallback }),
        target: target(p.target), ...M.coordinationStatus(s, p)
      })) }),
    airWaveRoutes: M.airWaveRoutes(s, side),
    ...(room.organization ? { organization: { units: organization.available(contextOf(room), room, side) } } : {}),
    ...(room.organization && groupingEnabled ? { operationalGroups: grouping.live(M, friendlyFlights) } : {}),
    ...(room.organization && groupingEnabled && s.taskForces ? { taskForces: M.taskForces.view(s, side) } : {}),
    intel: { [side]: Object.fromEntries(contacts) }, midwayIntel: side === "jp" ? s.midwayIntel : null,
    events: { [side]: s.events[side].map(event => fields(event, ["time", "key", "args", "unit", "element", "position"])) },
    results: s.phase === "end" ? s.results : null,
    replayLosses: s.phase === "end" ? s.replayLosses : []
  };
}

function capture(room) {
  const { engine: M, sides, scenario } = contextOf(room);
  const game = room.state;
  const v07 = scenario?.manifest.rulesVersion === 5;
  const ships = Object.values(game.bases).map(b => ({
    id: b.id, side: b.side, name: b.name, kind: b.kind, island: b.island,
    ...(M.aircraftCapacity && deckOccupancy(M, game, b)),
    pos: { ...b.pos }, heading: b.heading ?? 0, route: b.route.map(p => ({ ...p })), hp: b.hp, installations: b.installations, deck: b.deck, runways: b.runways?.slice(), disabledUntil: b.disabledUntil, lostAt: b.lostAt
  }));
  const flights = Object.values(game.flights).map(g => ({
    id: g.id, side: g.side, name: g.name, type: g.type, base: g.base, home: g.home, origin: g.origin,
    ...(g.lineage ? { lineage: g.lineage } : {}),
    ...((room.organization || M.draftMissions) && g.transferDestination ? { transferDestination: g.transferDestination } : {}),
    count: g.count, initial: g.initial, state: g.state,
    ...(M.draftFlight ? { flightLevel: g.flightLevel ?? 0, maxSpeed: Boolean(g.maxSpeed) } : {}),
    pos: g.state === "air" ? M.getPosition(g) : null,
    lostAt: g.lostAt, lostPosition: g.lostPosition,
    serviceBlocked: g.state === "service" && M.serviceBlocked(game, game.bases[g.base]),
    ...(M.draftMissions ? { payload: g.payload, serviceAmmo: g.serviceAmmo, serviceRemaining: g.serviceRemaining,
      launchPriority: g.launchPriority } : {}),
    until: g.until,
    airborne: g.elements.filter(e => e.status === "air").map(e => ({
      pos: { ...e.pos }, heading: e.heading, fuel: e.fuel, count: e.count, kind: e.kind, engaged: Boolean(e.engagement),
      // A returning bomber may still have its original attack mission.
      ...(v07 && typeof e.returning === "boolean" ? { returning: e.returning } : {}),
      ...(M.draftMissions && e.ammo !== undefined ? { ammo: e.ammo } : {}),
      ...(M.draftFlight ? { level: e.level, levelTarget: e.levelTarget, levelChangeAt: e.levelChangeAt,
        maxSpeed: Boolean(g.maxSpeed) } : {})
    })),
    heading: g.elements.find(e => e.status === "air")?.heading ?? 0
  }));
  const contacts = Object.fromEntries(sides.map(side => [side, M.visibleContacts(Object.values(game.intel[side]), game.time)
    .map(({ confusionAt, ...c }) => {
      if (v07) delete c.visualSince;
      return { ...c, pos: { ...c.pos } };
    })]));
  const frame = { time: game.time, ships, flights, contacts, midwayIntel: { ...game.midwayIntel } };
  if (game.taskForces) frame.taskForces = sides.flatMap(side => M.taskForces.view(game, side));
  room.history.push(frame);
  return frame;
}

function replayCounters(scenario, frame, partNumbers) {
  const counters = projectCounters(scenario, frame.ships, frame.flights, partNumbers);
  const classifications = projectClassifications(scenario, frame.ships, frame.flights);
  const withCounter = unit => ({ ...unit, counter: counters.get(unit.id), classification: classifications.get(unit.id) });
  const { taskForces, ...sample } = frame.activeWaves || frame.activeAirRoutes ? grouping.replay(frame, groupingEnabled) : frame;
  if (groupingEnabled && taskForces) sample.taskForces = taskForces;
  return { ...sample, ships: frame.ships.map(ship => ({ ...withCounter(ship), navalVisual: scenario.navalVisuals?.get(ship.id) })), flights: frame.flights.map(withCounter) };
}

function roomReplay(scenario, room) {
  const { audit, reports } = room.state;
  const partNumbersAt = room.organization ? organization.partNumbersAt(audit) : undefined;
  const frames = room.history.map((frame, index) => replayCounters(scenario, frame, partNumbersAt?.(index)));
  return { roomId: room.id, ...roomMetadata(room), frames, reports, audit };
}

function seat(secret) {
  return { hash: hash(secret), revision: 0, recent: [] };
}
function create(context, side, speed, mode, accountId, req) {
  const { engine: M, format } = context;
  const hostKey = token();
  const computerSide = mode !== "pvp" ? M.other(side) : null;
  const invitation = installed || computerSide ? null : token();
  let id;
  do { id = randomBytes(12).toString("hex"); } while (fs.existsSync(path.join(dataDir, id + ".bin")));
  const room = {
    id, hostSide: side, secret: token(), invitation, mode,
    players: { [side]: accountId }, ...format.metadata,
    seats: { [side]: seat(hostKey) }, ready: { us: false, jp: false },
    pauseVote: null, paused: false, pauseReason: null, speed, version: 0, clock: 0, activeAt: Date.now(),
    seen: installed ? {} : { [side]: presence(req) }, history: [], state: M.create({ human: side, computerSide, demo: mode === "demo" })
  };
  organizationPolicy.initialize(context, room, recordFrame);
  persist(room);
  rooms.set(room.id, room);
  openPlaySession(room, side);
  return { room, hostKey };
}

function snapshot(room, side) {
  const { engine: M } = contextOf(room);
  const isHost = side === room.hostSide;
  const hostAccount = invitations && isHost && room.mode === "pvp" ? access.hostAccount(room) : null;
  const starts = hostAccount ? payments.invitationStart(hostAccount, invitations.createdAt(hostAccount)) : null;
  const now = Date.now();
  const entry = playSessions.get(room)[side];
  const game = visibleState(room, side);
  return {
    playSession: { status: playSessionStatus(entry, now), expiresAt: entry.expiresAt,
      closesAt: entry.closesAt, now },
    game, mode: room.mode, ...roomMetadata(room),
    ...(room.seats[side].chart && {
      privateChart: room.seats[side].chart, chartRevision: room.seats[side].chartRevision
    }),
    // The local aeronaval catalog can also exercise the same renderer with
    // private test definitions. Keep other clients on their existing protocol.
    ...(room.scenario.id === "midway-1942" || media ? { board: boardOptions(room, M, game) } : {}),
    epoch: epochFor(room, side), roomId: room.id, version: room.version + (room.seats[side].organization?.size ?? 0),
    revision: room.seats[side].revision, ready: room.ready,
    joined: room.mode !== "pvp" || Boolean(room.seats[M.other(side)]), rivalConnected: isPresent(room, M.other(side)),
    rivalLeft: room.mode === "pvp" && Boolean(room.switchDepartures?.includes(M.other(side))),
    paused: room.paused, pauseReason: room.pauseReason, pauseVote: room.pauseVote,
    waitingForResume: waitingForResume(room),
    chat: waitingForResume(room) ? [] : room.chat ?? [],
    speed: room.speed, invite: isHost ? room.invitation : null,
    ...(Number.isFinite(starts) ? { invitationQuota: invitations.quota(hostAccount, room.scenario.id, starts) } : {})
  };
}

function action(room, side, cmd) {
  const { engine: M, sides } = contextOf(room);
  const s = room.state;
  if (!cmd || typeof cmd.kind !== "string") return false;
  if (cmd.kind === "ready" && s.phase === "setup") {
    room.ready[side] = !room.ready[side];
    if (room.mode !== "pvp" || sides.every(team => room.seats[team] && room.ready[team])) {
      M.start(s);
      room.clock = 0;
      recordFrame(room);
    }
    return true;
  }
  if (cmd.kind === "speed" && room.mode !== "pvp" && s.phase !== "end" && speeds.includes(cmd.speed)) {
    room.speed = cmd.speed;
    return true;
  }
  if (cmd.kind === "pause" && s.phase === "play") {
    if (M.coordination && s.coordinated?.some(p => p.awaiting)) return false;
    if (cmd.paused !== room.paused || !isPresent(room, M.other(side))) return false;
    // A concurrent proposal or withdrawal must not turn a click into consent.
    // Older clients send only the observed pause state.
    if (cmd.expectedVote !== undefined && cmd.expectedVote !== room.pauseVote) return false;
    if (cmd.decline !== undefined) {
      if (cmd.decline !== true || room.mode !== "pvp" || room.pauseVote !== M.other(side)) return false;
      room.pauseVote = null;
      return true;
    }
    if (room.mode !== "pvp") {
      room.paused = !room.paused;
      room.pauseReason = room.paused ? "manual" : null;
      room.clock = 0;
      return true;
    }
    if (room.pauseVote === side) room.pauseVote = null;
    else if (room.pauseVote) {
      room.paused = !room.paused;
      if (!room.paused) resumeRequired.delete(room);
      room.pauseReason = room.paused ? "agreed" : null;
      room.pauseVote = null;
      room.clock = 0;
    } else room.pauseVote = side;
    return true;
  }

  // The rules engine uses human for permissions and manual interceptions.
  // Set it only while processing this authenticated player's command.
  const ids = list => Array.isArray(list) && list.length <= 100 && list.every(validId) ? [...new Set(list)] : [];
  const mapPoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && M.inMap(p);
  const route = list => Array.isArray(list) && list.length <= 32 && list.every(mapPoint);
  const ship = id => validId(id) && Object.hasOwn(s.bases, id) && s.bases[id].side === side;
  const flight = id => validId(id) && Object.hasOwn(s.flights, id) && s.flights[id].side === side;
  const contact = id => typeof id === "string" && id.startsWith("c-") ?
    Object.keys(s.intel[side]).find(key => contactId(room, side, key) === id) : undefined;
  if (s.phase === "end" || (s.phase === "setup" && room.ready[side])) return false;
  const prior = s.human;
  s.human = side;
  try {
    if (cmd.kind === "coordinate" && M.coordination) {
      const selected = ids(cmd.ids);
      const objective = cmd.target === "midway" ? "midway" : contact(cmd.target);
      if (!objective || selected.length < 2 || selected.length !== cmd.ids.length || !selected.every(flight) ||
          !mapPoint(cmd.point) || !route(cmd.route) || !Number.isFinite(cmd.meetAt) || !Number.isFinite(cmd.deadline) ||
          !Array.isArray(cmd.launches) || cmd.launches.length !== selected.length) return false;
      const clean = ({ x, y }) => ({ x, y });
      // Recompute arrivals and recovery for the submitted launch times
      // against the authenticated seat's current track and deck state.
      return M.scheduleCoordinated(s, side, { ids: selected, target: objective, point: clean(cmd.point),
        route: cmd.route.map(clean), meetAt: cmd.meetAt, deadline: cmd.deadline, fallback: cmd.fallback,
        launches: Object.fromEntries(selected.map((id, i) => [id, cmd.launches[i]])) });
    }
    if (cmd.kind === "coordDecision" && M.coordination) {
      const plan = s.coordinated?.find(p => p.side === side && p.id === cmd.plan);
      // The observed deadline also guards against a second delivery with a
      // fresh command ID after a wait or after the receipt cache rotates.
      if (!plan || plan.deadline !== cmd.deadline) return false;
      const pending = plan.awaiting;
      if (!M.resolveCoordination(s, plan, cmd.decision)) return false;
      if (pending && room.mode !== "pvp" && !s.coordinated.some(p => p.awaiting)) {
        room.paused = false;
        room.pauseReason = null;
        room.clock = 0;
      }
      return true;
    }
    if (cmd.kind === "restoreDeployment") return M.restoreDeployment(s);
    if (cmd.kind === "deploy") return ship(cmd.id) && mapPoint(cmd.pos) && M.deploy(s, s.bases[cmd.id], cmd.pos);
    if (cmd.kind === "patrolSetup") return flight(cmd.id) && mapPoint(cmd.pos) &&
      M.setOpeningPatrol(s, s.flights[cmd.id], cmd.field, cmd.pos);
    if (cmd.kind === "flightProfile") {
      const { level, maxSpeed } = cmd;
      if ((level !== undefined) === (maxSpeed !== undefined)) return false;
      return M.setFlightProfile(s, side, ids(cmd.ids).filter(flight),
        level === undefined ? { maxSpeed } : { level });
    }
    if (cmd.kind === "launchPriority") return flight(cmd.id) && M.setLaunchPriority(s, side, cmd.id);
    if (cmd.kind === "cancel") return ids(cmd.ids).filter(flight).filter(id => M.cancelOrder(s.flights[id]));
    if (cmd.kind === "course") return route(cmd.route) && M.setCourses(s, side, ids(cmd.ids), cmd.route);
    if (cmd.kind === "returnWave") {
      return Number.isSafeInteger(cmd.wave) && (cmd.route === undefined || route(cmd.route)) &&
        M.returnWave(s, side, cmd.wave, cmd.route);
    }
    if (cmd.kind === "shadow") return ship(cmd.id) && M.shadow(s, side, cmd.id, contact(cmd.target));
    if (cmd.kind !== "order" || !cmd.order) return false;

    const { kind, target, route: points } = cmd.order;
    if (typeof kind !== "string") return false;
    const selected = ids(cmd.ids).filter(flight);
    const { payload, requiresStrike } = cmd.order;
    if (payload !== undefined && (!M.draftMissions || kind !== "route" || !["bombs", "torpedo"].includes(payload))) return false;
    if (requiresStrike !== undefined && (!M.draftMissions || kind !== "route" || requiresStrike !== true)) return false;
    if (kind === "retarget") {
      const resolved = target === "midway" ? target : contact(target);
      return resolved && flight(cmd.id) ? M.retargetWave(s, side, cmd.id, resolved) : false;
    }
    const order = { kind };
    if (kind === "route" || kind === "search") {
      if (!route(points) || !points.length) return false;
      order.route = points;
      if (payload !== undefined) order.payload = payload;
      if (requiresStrike) order.requiresStrike = true;
    } else if (kind === "escort" || kind === "transfer") {
      if (!(kind === "escort" ? flight(target) : ship(target))) return false;
      order.target = target;
    } else if (["attack", "intercept", "follow"].includes(kind)) {
      order.target = kind === "attack" && target === "midway" ? target : contact(target);
      if (!order.target) return false;
      if (kind === "attack" && points !== undefined) {
        if (!M.draftMissions || !route(points) || !points.length) return false;
        order.route = points.map(({ x, y }) => ({ x, y }));
      }
    } else if (kind !== "patrol" && kind !== "return") return false;
    return M.order(s, side, selected, order);
  } finally {
    s.human = prior;
  }
}

function validId(id) {
  return typeof id === "string" && /^[a-z0-9-]{1,80}$/.test(id) && !["constructor", "prototype"].includes(id);
}
function cookie(room, key) {
  return "midway_seat=" + key + "; Path=" + contextOf(room).route.base + "/api/partida/" + room.id +
    "; HttpOnly; SameSite=Strict; Max-Age=604800" + (secure ? "; Secure" : "");
}
function playerSeat(req, room, sides = contextOf(room).sides) {
  const key = req.headers.cookie?.match(/(?:^|;\s*)midway_seat=([a-f0-9]{48})(?:;|$)/)?.[1];
  return seatForKey(room, key, sides);
}

function seatForKey(room, key, sides = contextOf(room).sides) {
  if (!key) return undefined;
  const hashed = hash(key);
  const side = sides.find(side => room.seats[side]?.hash === hashed);
  return side ? { side, key } : undefined;
}

// The old path sees the IC 004 seat, the new one sees the email session.
// Keep at most one pending confirmation per seat, outside persisted rooms.
const migrations = new Map();
const migrationSeconds = 60;
function migrationCookie(room, code) {
  return "midway_migration=" + code + "; Path=" + catalog.main.base + "/api/partida/" + room.id +
    "/migrar; HttpOnly; SameSite=Strict; Max-Age=" + (code ? migrationSeconds : 0) + (secure ? "; Secure" : "");
}

function prepareMigration(room, seat) {
  const entry = room.seats[seat.side];
  const pending = { code: token(), key: seat.key, expiresAt: Date.now() + migrationSeconds * 1000 };
  migrations.set(entry, pending);
  return migrationCookie(room, pending.code);
}

function consumeMigration(req, room) {
  const code = req.headers.cookie?.match(/(?:^|;\s*)midway_migration=([a-f0-9]{48})(?:;|$)/)?.[1];
  if (!code) return;
  for (const entry of Object.values(room.seats)) {
    const pending = migrations.get(entry);
    if (pending?.code !== code) continue;
    migrations.delete(entry);
    if (pending.expiresAt > Date.now()) return seatForKey(room, pending.key);
  }
}

async function migrate(req, res, room, seat) {
  if (!seat) return json(res, 401, { error: "seat" });
  await refreshRoom(req, room);
  if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
  if (!access.room(req, room, seat.side)) return json(res, 403, { error: "access" });
  res.appendHeader("Set-Cookie", cookie(room, seat.key));
  return json(res, 200, { migrated: true });
}

function seatedSide(req, room) {
  const account = supabase?.account(req);
  // IC 004 requires both the original seat cookie and its private binding.
  return account && room.players
    ? contextOf(room).sides.find(side => room.seats[side] && room.players[side] === account)
    : playerSeat(req, room)?.side;
}

async function switchSavedRoom(req, res, route, expectedView) {
  const input = await body(req);
  const accountId = supabase.account(req);
  const sessionKey = supabase.sessionKey(req);
  if (!expectedView || expectedView !== supabase.viewTag(req) || !accountId || !sessionKey) {
    return json(res, 401, { error: "session_changed" });
  }
  const confirmation = input?.confirmation;
  if (typeof input?.destination !== "string" || !/^[a-f0-9]{24}$/.test(input.destination) ||
      (confirmation !== undefined && (typeof confirmation !== "string" || !/^[a-f0-9]{48}$/.test(confirmation)))) {
    return json(res, 400, { error: "switch_selection" });
  }
  const destination = rooms.get(input.destination);
  if (!destination || contextOf(destination).route !== route) {
    return json(res, 403, { error: "switch_access" });
  }
  const before = Date.now();
  const active = activeControl(accountId, before);
  const pending = savedRoomSwitches.get(accountId);
  const confirming = confirmation !== undefined;
  if (confirming && (pending?.id !== confirmation || pending.sessionKey !== sessionKey ||
      pending.destination !== destination || pending.expiresAt <= before)) {
    return json(res, 409, { error: "switch_changed" });
  }
  const source = confirming ? pending.control.room : active?.room;
  if (source && contextOf(source).route !== route) {
    return json(res, 409, { error: "switch_changed" });
  }
  await Promise.all([refreshRoom(req, destination), source && source !== destination && refreshRoom(req, source)]);

  const now = Date.now();
  const current = activeControl(accountId, now);
  if (expectedView !== supabase.viewTag(req)) return json(res, 401, { error: "session_changed" });
  const targetSide = seatedSide(req, destination);
  if (rooms.get(destination.id) !== destination || !targetSide ||
      access.room(req, destination, targetSide) !== accountId) {
    return json(res, 403, { error: "switch_access" });
  }
  if (!confirming && (!current || current.room === destination)) return json(res, 200, { open: destination.id });
  const control = confirming ? pending.control : active;
  if (!control?.view || source !== control.room || rooms.get(source.id) !== source) {
    return json(res, 409, { error: "switch_changed" });
  }
  if (seatedSide(req, source) !== control.side || access.room(req, source, control.side) !== accountId) {
    return json(res, 403, { error: "switch_access" });
  }
  if (confirming && (savedRoomSwitches.get(accountId) !== pending || pending.expiresAt <= now)) {
    return json(res, 409, { error: "switch_changed" });
  }
  if (confirming && pending.committed && (!current || current.room === destination)) {
    return json(res, 200, { switched: destination.id });
  }
  const epoch = epochFor(source, control.side);
  if (current !== control || (confirming && (pending.committed || pending.epoch !== epoch)) ||
      !source.seen[control.side]?.session?.valid(now) ||
      playSessionStatus(playSessions.get(source)?.[control.side], now) !== "active") {
    return json(res, 409, { error: "switch_changed" });
  }
  if (!confirming) {
    const selection = { id: token(), sessionKey, destination, control, epoch, expiresAt: now + savedRoomSwitchWindow };
    savedRoomSwitches.set(accountId, selection);
    return json(res, 200, { confirmation: selection.id, destination: destination.id,
      source: { id: source.id, scenario: source.scenario, mode: source.mode, side: control.side, updatedAt: source.activeAt } });
  }
  if (!commitRoomSwitch(req, control, destination, targetSide, now)) {
    return json(res, 503, { error: "switch_save" });
  }
  pending.committed = true;
  return json(res, 200, { switched: destination.id });
}

// Keep only a digest and a live session check. A new process, a new login
// or a different room/kind yields a different link without writing a save.
const links = new Map();
function linkKind(room) {
  if (room.mode !== "pvp" || !room.players || room.state.phase === "end") return null;
  const guest = contextOf(room).engine.other(room.hostSide);
  if (room.seats[guest] && room.players[guest]) return "return";
  if (!room.seats[guest] && !room.players[guest] && room.state.phase === "setup") return "invite";
  return null;
}

function issueLink(session, room, kind) {
  const token = createHmac("sha256", bootKey).update(["link", room.id, kind, session.key].join(":")).digest("hex");
  links.set(hash(token), { room, kind, session });
  return { kind, token };
}

function validLink(room, side, input) {
  const kind = linkKind(room);
  if (!kind || kind !== (side ? "return" : "invite") ||
      (input?.invite !== undefined && input?.return !== undefined)) return false;
  const token = input?.[kind];
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return false;
  const link = links.get(hash(token));
  const host = room.players[room.hostSide];
  return link?.room === room && link.kind === kind && link.session.valid(Date.now()) &&
    access.enabled(host) && payments.allows(host, link.session.key);
}

function json(res, status, payload, extra = {}) {
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extra });
  res.end(JSON.stringify(payload));
}

async function body(req) {
  if (req.headers["content-type"] !== "application/json" || req.headers["x-midway"] !== "1" ||
      ![undefined, "same-origin", "none"].includes(req.headers["sec-fetch-site"]) ||
      (origin && req.headers.origin && req.headers.origin !== origin)) {
    throw Object.assign(new Error(), { status: 403 });
  }
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > 16384) throw Object.assign(new Error(), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString()); }
  catch { throw Object.assign(new Error(), { status: 400 }); }
}

const contentSecurityPolicy = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors ";

function matchesScenario(url, id) {
  if (["scenario", "definition", "saveVersion", "historyVersion", "roomId"].some(key => url.searchParams.has(key))) return false;
  const values = url.searchParams.getAll("scenarioId");
  return values.length === 0 || (values.length === 1 && values[0] === id);
}

function matchesInput(input, id, roomId) {
  return (input?.roomId === undefined || input.roomId === roomId) &&
    (input?.scenarioId === undefined || input.scenarioId === id) &&
    !["scenario", "definition", "saveVersion", "historyVersion"].some(key => Object.hasOwn(input ?? {}, key));
}

function clientAsset(res, context, roomId = null) {
  const { route, clientScript, format } = context;
  res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
  const values = {
    MidwayBasePath: route.base, MidwayPreviousBasePaths: route === catalog.main ? previousBasePaths : [],
    MidwayScenarioBases: catalog.bases, MidwayIdentity: roomId ? roomMetadata(rooms.get(roomId)) : format.metadata,
    MidwayRoomId: roomId
  };
  const bindings = Object.entries(values).map(([name, value]) => "const " + name + " = " + JSON.stringify(value) + ";\n");
  return res.end(bindings.join("") + clientScript);
}

async function dispatch(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Content-Security-Policy", contentSecurityPolicy + "'none'");
  if (pilots.size && !localRequest(req)) return json(res, 403, { error: "access" });
  const url = new URL(req.url, "http://localhost");
  for (const previous of previousBasePaths) {
    if (!url.pathname.startsWith(previous + "/")) continue;
    const oldPath = url.pathname.slice(previous.length);
    if (req.method === "GET" && /^\/partida\/[a-f0-9]{24}$/.test(oldPath)) {
      if (!matchesScenario(url, catalog.main.id)) return json(res, 404, { error: "scenario" });
      res.writeHead(307, { Location: basePath + oldPath + url.search });
      return res.end();
    }
    const migration = /^\/api\/partida\/([a-f0-9]{24})\/migrar$/.exec(oldPath);
    if (req.method === "POST" && migration) {
      const input = await body(req);
      if (!matchesScenario(url, catalog.main.id) || !matchesInput(input, catalog.main.id, migration[1])) {
        return json(res, 404, { error: "scenario" });
      }
      const room = rooms.get(migration[1]);
      if (!room || contextOf(room).route !== catalog.main) return missingRoom(req, res, catalog.main, migration[1]);
      const seat = playerSeat(req, room);
      if (seat && input?.prepare === true && supabase && !room.players) {
        return json(res, 202, { migrated: false }, { "Set-Cookie": prepareMigration(room, seat) });
      }
      return migrate(req, res, room, seat);
    }
  }
  if (basePath && url.pathname === basePath && req.method === "GET") {
    if (!matchesScenario(url, catalog.main.id)) return json(res, 404, { error: "scenario" });
    res.writeHead(308, { Location: basePath + "/" + url.search });
    return res.end();
  }
  if (!url.pathname.startsWith(basePath + "/")) return json(res, 404, { error: "missing" });
  const { route, path: pathname } = catalog.resolve(url.pathname.slice(basePath.length));
  const scenarioId = route.id;
  if (!matchesScenario(url, scenarioId)) return json(res, 404, { error: "scenario" });
  if (serveReferenceAsset(req, res, route.referenceAssets, pathname)) return;
  const pilot = pilots.get(scenarioId);
  // Website's shared email form posts to the selected base without a query.
  const accountForm = pathname.startsWith("/api/access/email/") && !url.search;
  if (pilot && !accountForm && (pathname === "/" || pathname.startsWith("/partida/") || pathname.startsWith("/api/")) &&
      (url.searchParams.size !== 1 || !url.searchParams.has("scenarioId"))) {
    return json(res, 404, { error: "scenario" });
  }
  // Only a precondition for an already open client. Legacy callers and
  // Website still use the same cookie and normal authorization checks.
  const expectedView = req.headers["x-midway-view"];
  // Renew only on existing same-origin reads. Never delay sign-out or
  // replay an order. Recheck the view after any in-flight provider call.
  if (payments && !pilot && req.method === "GET" &&
      (!expectedView || expectedView === supabase.viewTag(req)) &&
      (!req.headers.origin || req.headers.origin === origin) &&
      [undefined, "same-origin"].includes(req.headers["sec-fetch-site"]) &&
      (["/api/access", "/api/access/view", "/api/partidas"].includes(pathname) ||
        /^\/api\/partida\/[a-f0-9]{24}\/estado$/.test(pathname))) {
    await supabase.renew(req, access.enabled, payments);
  }
  if (pathname.startsWith("/api/") && expectedView !== undefined) {
    const currentView = supabase?.viewTag(req);
    if (expectedView !== currentView) {
      return json(res, 401, { error: currentView ? "session_changed" : "session_expired" });
    }
    // A session check never loads rooms. Pilot access also requires the
    // current individual grant, even with a matching session tag.
    if (req.method === "GET" && pathname === "/api/access/view") {
      if (payments && !access.enabled(supabase.account(req))) return json(res, 401, { error: "session_expired" });
      if (pilot && !pilot.admission(req).modes.length) return json(res, 403, { error: "access" });
      return json(res, 200, {});
    }
  }
  if (pathname === "" && req.method === "GET") {
    res.writeHead(308, { Location: route.base + "/" + url.search });
    return res.end();
  }
  if (websitePreview && route === catalog.main && req.method === "GET" && pathname === "/web") {
    res.writeHead(308, { Location: basePath + "/web/" });
    return res.end();
  }
  if (websitePreview && route === catalog.main && req.method === "GET" && pathname.startsWith("/web/")) {
    const relative = pathname.slice("/web/".length) || "index.html";
    const type = websiteTypes.get(path.extname(relative));
    if (!type || !/^[a-zA-Z0-9_./-]+$/.test(relative)) return json(res, 404, { error: "missing" });
    let file;
    try { file = fs.realpathSync(path.join(websitePreview, relative)); }
    catch { return json(res, 404, { error: "missing" }); }
    if (!file.startsWith(websitePreview + path.sep) || !fs.statSync(file).isFile()) {
      return json(res, 404, { error: "missing" });
    }
    res.writeHead(200, { "Content-Type": type });
    return res.end(fs.readFileSync(file));
  }
  if (req.method === "GET" && pathname === "/api/access") {
    if (payments && !pilot) await refreshPlayerPayment(req);
    const { signedIn, modes } = pilot ? pilot.admission(req) : access.options(req, scenarioId, route.current.modes);
    const accountEmail = signedIn && (publicDemo || payments) ? supabase?.sessionEmail(req) : null;
    const view = signedIn && supabase?.viewTag(req);
    if (view) res.setHeader("X-Midway-View", view);
    return json(res, 200, { signedIn, modes, pilotLogin,
      supabaseLogin: Boolean(supabase), accountSession: Boolean(supabase?.account(req)), publicDemo,
      ...(payments ? { publicPayments: true } : {}),
      ...(installed ? { savedRoomSwitch: true } : {}),
      scenarioId,
      ...(accountEmail ? { accountEmail } : {}) });
  }
  if (supabase && req.method === "POST" && pathname.startsWith("/api/access/email/")) {
    const operation = pathname.slice("/api/access/email/".length);
    const input = (await body(req)) ?? {};
    if (!matchesInput(input, scenarioId)) return json(res, 404, { error: "scenario" });
    const { email, token } = input;
    if (allowEmail && (operation === "send" || operation === "verify") && !allowEmail(operation, clientIp(req), email)) {
      return json(res, 429, { error: "limit" });
    }
    if (operation === "send") {
      await supabase.send(email);
      return json(res, 200, {});
    }
    if (operation === "verify") {
      const session = await supabase.verify(email, token, {
        bindDeveloperSession: Boolean(payments), includeEmail: publicDemo
      });
      invitations?.register(session.account);
      if (payments) {
        forgetSession(req);
        payments.recordVerifiedEmail(session.account, session.verifiedEmail, session.expiresAt, session.key);
      }
      return json(res, 200, {}, { "Set-Cookie": session.cookie });
    }
    if (operation === "logout") {
      if (payments) forgetSession(req);
      return json(res, 200, {}, { "Set-Cookie": supabase.clear() });
    }
  }
  if (req.method === "POST" && pathname === "/api/access/session" && pilotLogin) {
    const input = (await body(req)) ?? {};
    if (!matchesInput(input, scenarioId)) return json(res, 404, { error: "scenario" });
    const { reference } = input;
    if (!access.accept(reference)) return json(res, 403, { error: "access" });
    const cookie = cookieName + "=" + reference + "; Path=/; HttpOnly; SameSite=Strict" + (secure ? "; Secure" : "");
    return json(res, 200, {}, { "Set-Cookie": cookie });
  }
  if (pilot) return pilot.dispatch(req, res, route, pathname, {
    body, json, framePolicy: contentSecurityPolicy + "'self'"
  });
  if (installed && req.method === "POST" && pathname === "/api/switch-room") {
    return switchSavedRoom(req, res, route, expectedView);
  }
  if (req.method === "GET" && pathname === "/api/partidas") {
    const accountId = payments && supabase.account(req);
    if (accountId) {
      const hosts = new Set();
      for (const room of rooms.values()) {
        if (room.mode !== "demo" && Object.values(room.players ?? {}).includes(accountId)) {
          const host = room.players[room.hostSide];
          if (host !== accountId) hosts.add(host);
        }
      }
      await Promise.all([refreshPlayerPayment(req), ...Array.from(hosts, id => payments.refresh(id))]);
    }
    const games = access.games(req, rooms.values());
    if (games && pilots.size) {
      for (const local of pilots.values()) games.push(...local.games(req));
      games.sort((a, b) => b.updatedAt - a.updatedAt);
    }
    return games ? json(res, 200, { games }) : json(res, 401, { error: "access" });
  }
  if (req.method === "GET" && generatedAssets.has(pathname)) {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
    return res.end(generatedAssets.get(pathname));
  }
  if (req.method === "GET" && pathname === "/midway-configuration.js") {
    return clientAsset(res, route.current);
  }
  const page = /^\/partida\/([a-f0-9]{24})$/.exec(pathname);
  if (page || pages.has(pathname)) {
    const selected = url.searchParams.has("scenarioId");
    if (selected ? url.searchParams.size !== 1 : route !== catalog.main) return json(res, 404, { error: "scenario" });
  }
  if (page && req.method === "GET") {
    const room = rooms.get(page[1]);
    if (!room || contextOf(room).route !== route) return missingRoom(req, res, route, page[1]);
    // A direct link can carry an invitation in its fragment, which is never
    // sent to the server. Keep the public sign-in shell until admission.
    if (room.players && supabase?.account(req)) {
      const side = seatedSide(req, room);
      if (side) {
        await refreshRoom(req, room);
        if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
        if (!access.room(req, room, side)) return json(res, 403, { error: "access" });
      } else if (!(installed ? linkKind(room) : room.invitation)) return json(res, 404, { error: "missing" });
    }
  }
  if (req.method === "GET" && pathname.startsWith("/v07/") && loadBoard().files.has(pathname)) {
    const { type, body } = board.files.get(pathname);
    if (pathname === "/v07/review.html") {
      // A detached Midway viewer uses only the main media allowlist. Never
      // forward a room identifier, query or invitation to that document.
      if (route !== catalog.main) {
        res.writeHead(302, { Location: catalog.main.base + pathname });
        return res.end();
      }
      res.setHeader("Content-Security-Policy", contentSecurityPolicy + "'self'");
    }
    res.writeHead(200, { "Content-Type": type });
    return res.end(body);
  }
  const asset = assets.get(pathname);
  if (req.method === "GET" && asset) {
    res.writeHead(200, { "Content-Type": asset[1] });
    return res.end(fs.readFileSync(path.join(__dirname, "../interface/web", asset[0])));
  }
  if (req.method === "GET" && (page || pages.has(pathname))) {
    if (origin && basePath) res.setHeader("Content-Security-Policy", contentSecurityPolicy + "'self'");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    // The seat cookie is scoped to the room API, never the HTML page.
    // Ask there for the exact assets, with a public login fallback for visitors.
    const resource = name => page ? route.base + "/api/partida/" + page[1] + "/" + name + "?fallback=lobby"
      : route.base + "/" + name;
    return res.end(loadBoard().html.replaceAll("{{MIDWAY_BASE_PATH}}", route.base)
      .replace("{{MIDWAY_REVIEW_PATH}}", catalog.main.base + "/v07/review.html")
      .replace("{{MIDWAY_CONFIGURATION}}", resource("midway-configuration.js")));
  }
  if (scenarioId === "midway-1942" && !organizationPolicy.allowsRequest(req)) {
    return json(res, 403, { error: "access" });
  }
  if (req.method === "POST" && pathname === "/api/partidas") {
    const input = await body(req);
    if (!matchesInput(input, scenarioId) || (route !== catalog.main && input?.scenarioId !== scenarioId)) {
      return json(res, 404, { error: "scenario" });
    }
    const { modes, sides } = route.current;
    const mode = input?.mode ?? "pvp";
    if (!modes.includes(mode) || !sides.includes(input?.side) || !speeds.includes(input?.speed)) return json(res, 400, { error: "invalid" });
    if (payments && mode !== "demo") await refreshPlayerPayment(req);
    const accountId = access.create(req, scenarioId, mode);
    if (!accountId) return json(res, 403, { error: "access" });
    invitations?.register(accountId);
    const ip = clientIp(req);
    const now = Date.now();
    const throttle = creation.get(ip);
    if (rooms.size >= 50 || (throttle && now - throttle.since < 60_000 && throttle.count >= 6))
      return json(res, 429, { error: "limit" });
    creation.set(ip, throttle && now - throttle.since < 60_000 ?
      { since: throttle.since, count: throttle.count + 1 } : { since: now, count: 1 });
    const { room, hostKey } = create(route.current, input.side, input.speed, mode, accountId, req);
    return json(res, 201, { id: room.id, scenario: room.scenario }, { "Set-Cookie": cookie(room, hostKey) });
  }

  const match = /^\/api\/partida\/([a-f0-9]{24})\/(estado|entrar|switch-room|release-control|renew-play|leave-play|link|delete|orden|checkpoint|repeticion|chat|migrar|midway-configuration\.js)$/.exec(pathname);
  const room = match && rooms.get(match[1]);
  if (!room || contextOf(room).route !== route) return missingRoom(req, res, route, match?.[1]);
  const context = contextOf(room);
  const { engine: M } = context;
  const endpoint = match[2];
  if (endpoint === "checkpoint" && req.method !== "POST") {
    return json(res, 404, { error: "missing" });
  }
  // Parse before checking live permissions so a delayed POST cannot act with
  // a session/entitlement which expired while reading the request.
  const input = req.method === "POST" ? await body(req) : null;
  // A concurrent deletion can win while reading a body or refreshing P1.
  // Recheck identity after each wait before serving or saving this room.
  if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
  if (!matchesInput(input, room.scenario.id, room.id)) return json(res, 404, { error: "scenario" });
  if (endpoint === "migrar") {
    if (req.method !== "POST" || route !== catalog.main || room.players || !supabase?.account(req)) {
      return json(res, 404, { error: "missing" });
    }
    res.setHeader("Set-Cookie", migrationCookie(room, ""));
    return migrate(req, res, room, consumeMigration(req, room));
  }
  let side = seatedSide(req, room);
  if (endpoint === "link" || endpoint === "delete") {
    if (!installed || req.method !== "POST" || input?.scenarioId !== scenarioId) {
      return json(res, 404, { error: "missing" });
    }
    if (!expectedView || side !== room.hostSide || !room.players ||
        (input.side !== undefined && input.side !== side)) return json(res, 403, { error: "access" });
    if (endpoint === "delete" && input.confirm !== true) return json(res, 400, { error: "confirm" });
    await refreshRoom(req, room);
    if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
    const session = supabase.presence(req);
    if (supabase.viewTag(req) !== expectedView ||
        !session?.key || !access.room(req, room, side)) return json(res, 403, { error: "access" });
    if (endpoint === "delete") {
      deleteRoom(room);
      return json(res, 200, { deleted: true });
    }
    const kind = linkKind(room);
    if (!kind) return json(res, 403, { error: "access" });
    return json(res, 200, issueLink(session, room, kind));
  }
  if (endpoint === "entrar" && req.method === "POST") {
    const usingLink = installed && (input?.invite !== undefined || input?.return !== undefined);
    if (supabase?.account(req) && (side || usingLink || (room.invitation && input?.invite === room.invitation))) {
      await refreshRoom(req, room);
      if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
    }
    side = seatedSide(req, room);
    // Re-evaluate the live seat and issuer after asynchronous entitlement
    // checks. Admission, quota charging and binding below are synchronous.
    if (installed && (!side || usingLink) && !validLink(room, side, input)) {
      return json(res, 403, { error: "invite" });
    }
    if (input?.side !== undefined && input.side !== (side ?? M.other(room.hostSide))) {
      return json(res, 403, { error: "seat" });
    }
    const accountId = access.room(req, room, side);
    if (!accountId) return json(res, 403, { error: "access" });
    const now = Date.now();
    if (installed && rejectOtherRoom(res, activeControl(accountId, now), room)) return;
    if (side) {
      if (installed && usingLink && req.headers["x-midway-control-entry"] !== "1") {
        return json(res, 200, { joined: true });
      }
      if (!authorizeControl(req, res, accountId, room, side, now, { enter: true,
        transfer: usingLink ? undefined : input?.controlTransfer })) return;
      const status = checkPlaySession(room, side, now);
      if (status === "closed") {
        openPlaySession(room, side, now);
        room.version++;
      }
      if (status !== "warning") markPresent(room, side, req);
      return json(res, 200, snapshot(room, side));
    }
    if (!installed && (!room.invitation || input?.invite !== room.invitation)) return json(res, 403, { error: "invite" });
    let guestSponsored;
    if (invitations) {
      const hostAccount = room.players[room.hostSide];
      // Older verified Supabase sessions and existing hosted rooms already have authenticated profile IDs.
      invitations.register(accountId);
      invitations.register(hostAccount);
      const sponsored = !access.hasOwnSubscription(req, room.scenario.id);
      const start = payments.invitationStart(hostAccount, invitations.createdAt(hostAccount));
      if (sponsored && !Number.isFinite(start)) return json(res, 403, { error: "access" });
      const claim = invitations.accept({ room: room.id, host: hostAccount, guest: accountId, scenario: room.scenario.id, start, sponsored });
      if (claim.error) return json(res, claim.error === "invite" ? 403 : 409, { error: claim.error });
      guestSponsored = claim.sponsored;
    }
    const guest = M.other(room.hostSide);
    const key = token();
    const joined = { ...room, seats: { ...room.seats, [guest]: seat(key) },
      players: { ...room.players, [guest]: accountId }, seen: installed ? room.seen : { ...room.seen, [guest]: presence(req) },
      invitation: null, version: room.version + 1, activeAt: now,
      ...(invitations ? { guestSponsored } : {}) };
    persist(joined);
    Object.assign(room, joined);
    openPlaySession(room, guest, now);
    return json(res, 200, snapshot(room, guest), { "Set-Cookie": cookie(room, key) });
  }
  const assetRequest = req.method === "GET" && endpoint.endsWith(".js");
  if (side) await refreshRoom(req, room);
  if (rooms.get(room.id) !== room) return json(res, 404, { error: "missing" });
  const accountId = side && access.room(req, room, side);
  if (!accountId) {
    if (payments && side && room.seen[side]?.session?.key === supabase.sessionKey(req)) {
      delete room.seen[side];
      interrupt(room);
    }
    if (assetRequest && url.searchParams.get("fallback") === "lobby") {
      // Exactly the same public preview as the login page, no room metadata.
      return clientAsset(res, route.current);
    }
    return side ? json(res, 403, { error: "access" }) : json(res, 401, { error: "seat" });
  }
  if (input?.side !== undefined && input.side !== side) return json(res, 403, { error: "seat" });
  if (assetRequest) return clientAsset(res, context, room.id);
  const now = Date.now();
  if (endpoint === "switch-room" && req.method === "POST") {
    if (!installed) return json(res, 404, { error: "missing" });
    if (input?.confirm !== true || typeof input.destination !== "string" ||
        !/^[a-f0-9]{24}$/.test(input.destination) || input.destination === room.id) {
      return json(res, 400, { error: "switch_selection" });
    }

    const destination = rooms.get(input.destination);
    if (!destination || contextOf(destination).route !== route || !seatedSide(req, destination)) {
      return json(res, 409, { error: "switch_access" });
    }
    await refreshRoom(req, destination);
    const targetSide = seatedSide(req, destination);
    if (rooms.get(room.id) !== room || access.room(req, room, side) !== accountId ||
        (expectedView !== undefined && expectedView !== supabase.viewTag(req))) {
      return json(res, 403, { error: "access" });
    }
    if (rooms.get(destination.id) !== destination || !targetSide || !access.room(req, destination, targetSide)) {
      return json(res, 409, { error: "switch_access" });
    }

    // After the permission refresh, commit without yielding to another order,
    // a second confirmation or a simulation tick.
    const committedAt = Date.now();
    const current = viewControls.get(room)?.[side];
    const epoch = epochFor(room, side);
    const view = req.headers["x-midway-control"];
    const active = activeControl(accountId, committedAt);
    if (current?.view === view && input.epoch === epoch && current?.switchedTo === destination.id &&
        active?.room === destination) return json(res, 200, { switched: destination.id });
    if (!current || current !== active || current.view !== view || input.epoch !== epoch ||
        playSessionStatus(playSessions.get(room)?.[side], committedAt) !== "active") {
      return json(res, 409, { error: "switch_changed" });
    }

    if (!commitRoomSwitch(req, current, destination, targetSide, committedAt)) {
      return json(res, 503, { error: "switch_save" });
    }
    return json(res, 200, { switched: destination.id });
  }
  if (endpoint === "release-control" && req.method === "POST") {
    if (!installed) return json(res, 404, { error: "missing" });
    const current = viewControls.get(room)?.[side];
    // An unload can arrive after a transfer. Release only this document's control.
    if (current && current.view === req.headers["x-midway-control"]) releaseControl(current);
    return json(res, 200, {});
  }
  const entry = playSessions.get(room)?.[side];
  const status = checkPlaySession(room, side, now);
  // Check the view after asynchronous account authorization and before presence,
  // idempotency, or either order handler can accept the request.
  const readingReplay = endpoint === "repeticion" && req.method === "GET";
  const renewing = endpoint === "renew-play" && req.method === "POST";
  const departing = endpoint === "leave-play" && req.method === "POST";
  if (status === "closed" && !departing && (entry || renewing)) {
    return json(res, 410, { error: "play_session_closed" });
  }
  if (!readingReplay && !authorizeControl(req, res, accountId, room, side, now, {
    enter: endpoint === "estado" && req.method === "GET" && req.headers["x-midway-control-entry"] === "1"
  })) return;
  if (departing) {
    if (entry && input?.epoch !== epochFor(room, side)) return json(res, 409, { error: "play_session_changed" });
    if (entry) {
      entry.closed = true;
      if (installed) releaseControl(viewControls.get(room)[side]);
      checkPlaySession(room, side, now);
    }
    return json(res, 200, {});
  }
  if (renewing) {
    if (status === "warning" && input?.epoch === epochFor(room, side)) {
      openPlaySession(room, side, now, entry);
      room.version++;
      markPresent(room, side, req);
      return json(res, 200, snapshot(room, side));
    }
    return json(res, 409, snapshot(room, side));
  }
  // Existing authenticated clients can open the first lease on a saved seat.
  // A closed lease requires a new room entry.
  if (!entry) openPlaySession(room, side, now);
  if (status === "warning") {
    const readingState = endpoint === "estado" && req.method === "GET";
    if (installed && readingState) viewControls.get(room)[side].at = now;
    return json(res, readingState ? 200 : 422, snapshot(room, side));
  }
  if (!installed || !readingReplay) markPresent(room, side, req);
  if (endpoint === "estado" && req.method === "GET") return json(res, 200, snapshot(room, side));
  if (endpoint === "checkpoint") {
    // Persist the current room, never a state or history supplied by the caller.
    const seat = room.seats[side];
    if (waitingForResume(room) || input?.epoch !== epochFor(room, side) || input.revision !== seat.revision ||
        input.chartRevision !== (seat.chartRevision ?? 0)) return json(res, 409, { error: "changed" });
    if (input.side !== side || input.roomId !== room.id || input.scenarioId !== route.id ||
        !Object.keys(input).every(key => ["side", "roomId", "scenarioId", "epoch", "revision", "chartRevision", "chart"].includes(key)) ||
        !validChart(input.chart, room.state, side, M)) return json(res, 400, { error: "invalid" });
    const chartRevision = input.chartRevision + 1;
    const saved = { ...seat, chart: input.chart, chartRevision };
    const activeAt = Date.now();
    try {
      persist({ ...room, seats: { ...room.seats, [side]: saved }, activeAt });
    } catch {
      return json(res, 503, { error: "save_failed" });
    }
    room.seats[side] = saved;
    room.activeAt = activeAt;
    return json(res, 200, { chartRevision, time: room.state.time });
  }
  if (endpoint === "repeticion" && req.method === "GET") {
    if (room.state.phase !== "end") return json(res, 403, { error: "unfinished" });
    return json(res, 200, roomReplay(context.scenario, room));
  }
  if (endpoint === "chat" && req.method === "POST") {
    if (waitingForResume(room)) return json(res, 422, snapshot(room, side));
    const message = typeof input?.message === "string" ? input.message.trim() : "";
    if (!message || message.length > chatLength || /[\x00-\x1f\x7f]/.test(message) ||
        typeof input?.id !== "string" || !/^[a-f0-9-]{36}$/.test(input.id))
      return json(res, 400, { error: "invalid" });
    if (!room.seats[M.other(side)]) return json(res, 409, { error: "waiting" });
    const messages = room.chat ?? [];
    if (messages.some(entry => entry.side === side && entry.id === input.id))
      return json(res, 200, snapshot(room, side));
    const now = Date.now();
    if (now - (messages.findLast(entry => entry.side === side)?.at ?? 0) < chatInterval)
      return json(res, 429, { error: "limit" });
    const seq = (messages.at(-1)?.seq ?? 0) + 1;
    room.chat = [...messages.slice(1 - chatLimit), { id: input.id, seq, side, text: message, at: now }];
    room.version++;
    room.activeAt = now;
    persist(room);
    return json(res, 200, snapshot(room, side));
  }
  if (endpoint === "orden" && req.method === "POST") {
    if (!input?.cmd || typeof input.id !== "string" || !/^[a-f0-9-]{36}$/.test(input.id) || !Number.isSafeInteger(input.revision))
      return json(res, 400, { error: "invalid" });
    const entry = room.seats[side];
    if (room.organization && (["organization", "taskForce"].includes(input.cmd.kind) || entry.organization?.has(input.id))) {
      const status = organization.submit(context, room, side, input, epochFor(room, side), recordFrame, persist,
        waitingForResume(room), groupingEnabled);
      return json(res, status, snapshot(room, side));
    }
    if (installed && input.epoch !== epochFor(room, side)) return json(res, 409, snapshot(room, side));
    const previous = entry.recent.find(item => item.id === input.id);
    if (previous) return json(res, previous.ok ? 200 : 422, { ...snapshot(room, side), accepted: previous.accepted });
    if (input.epoch !== epochFor(room, side) || entry.revision !== input.revision) return json(res, 409, snapshot(room, side));
    if (waitingForResume(room) && input.cmd.kind !== "pause") return json(res, 422, snapshot(room, side));
    const previousForces = room.state.taskForces?.[side];
    const result = action(room, side, input.cmd);
    if (previousForces !== room.state.taskForces?.[side]) recordFrame(room);
    const accepted = Array.isArray(result) ? result : undefined;
    const ok = accepted ? accepted.length > 0 : Boolean(result);
    entry.recent = [...entry.recent.slice(-31), { id: input.id, ok, accepted }];
    entry.revision++;
    room.version++;
    room.activeAt = Date.now();
    persist(room);
    return json(res, ok ? 200 : 422, { ...snapshot(room, side), accepted });
  }
  return json(res, 405, { error: "method" });
}

const server = http.createServer((req, res) => dispatch(req, res).catch(error => {
  if (!error.status) console.error(error);
  if (!res.headersSent) json(res, error.status || 500, { error: "request" });
  else res.end();
}));
server.requestTimeout = 15_000;
server.listen(port, host, () => console.log("Midway listening at http://" + host + ":" + server.address().port));

let last = performance.now();
let lastSave = last;
setInterval(() => {
  const now = performance.now();
  const elapsed = Math.min((now - last) / 1000, 1);
  last = now;
  const wallTime = Date.now();
  for (const room of rooms.values()) {
    for (const side of Object.keys(room.seats)) checkPlaySession(room, side, wallTime);
    if (room.state.phase !== "play") continue;
    if (room.paused && !room.pauseVote && (room.mode !== "pvp" || waitingForResume(room))) continue;
    const { engine: M, sides } = contextOf(room);
    if (!sides.every(side => isPresent(room, side, wallTime))) {
      interrupt(room);
      continue;
    }
    if (room.paused) continue;
    room.clock += elapsed * M.SCALE / 60 * room.speed;
    while (room.clock >= .25 && room.state.phase === "play") {
      room.clock -= .25;
      const pending = M.coordination && room.state.coordinated?.length;
      M.tick(room.state);
      room.version++;
      const ended = room.state.phase === "end";
      if (ended || room.state.time % 1 === 0 || (room.organization && organization.changedHome(room))) recordFrame(room);
      if (!ended && pending && room.mode !== "pvp" && room.state.coordinated.some(p => p.awaiting)) {
        room.paused = true;
        room.pauseReason = "manual";
        room.clock = 0;
        persist(room);
        break;
      }
      if (!ended && pending && pending !== room.state.coordinated.length) persist(room);
      if (ended) {
        room.activeAt = Date.now();
        persist(room);
      }
    }
  }
  if (now - lastSave >= 5000) {
    lastSave = now;
    supabase?.sweep();
    for (const accountId of accountControls.keys()) activeControl(accountId, wallTime);
    for (const [accountId, selection] of savedRoomSwitches) {
      if (selection.expiresAt <= wallTime) savedRoomSwitches.delete(accountId);
    }
    for (const [digest, link] of links) {
      if (!link.session.valid(wallTime) || !rooms.has(link.room.id) || link.kind !== linkKind(link.room)) links.delete(digest);
    }
    for (const room of rooms.values()) {
      if (Date.now() - Math.max(room.activeAt, room.lastOrganizationAt ?? 0) > lifetime) {
        fs.rmSync(path.join(dataDir, room.id + ".bin"), { force: true });
        rooms.delete(room.id);
      } else if (room.state.phase === "play" && !room.paused) persist(room);
    }
    for (const [ip, info] of creation) if (Date.now() - info.since > 60_000) creation.delete(ip);
    for (const [entry, pending] of migrations) if (wallTime >= pending.expiresAt) migrations.delete(entry);
  }
}, 100).unref();

for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => {
  server.close(() => {
    for (const room of rooms.values()) persist(room);
    process.exit(0);
  });
});
