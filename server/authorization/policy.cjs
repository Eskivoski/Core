"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");

const referencePattern = /^[a-f0-9]{64}$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const cookieName = "eskivoski_access";

function createPolicy(storePath, verifiedAccount = () => null, publicDemo = false, payments = null, sessionKey = () => null) {
  function current() {
    // Read through the current store so revocations take effect on the next request.
    const data = JSON.parse(fs.readFileSync(storePath, "utf8"));
    if (data.schemaVersion !== 1 || !data.accounts || !data.references) throw new Error("Invalid authorization store");
    return data;
  }

  function account(data, id) {
    return typeof id === "string" && Object.hasOwn(data.accounts, id) && data.accounts[id].enabled === true
      ? data.accounts[id] : null;
  }

  function hasSubscription(data, id, scenarioId, key) {
    if (publicDemo) return false;
    // P1 verifies Midway only. Do not silently grant another scenario to every
    // subscriber. Test entries additionally require a local scenario grant.
    if (payments) {
      if (!id || (Object.hasOwn(data.accounts, id) && !account(data, id)) || !payments.allows(id, key)) return false;
      if (scenarioId === "midway-1942") return true;
    }
    const entitlement = account(data, id)?.subscriptions?.[scenarioId];
    return entitlement?.status === "approved" && Number.isFinite(entitlement.expiresAt) &&
      entitlement.expiresAt > Date.now();
  }

  function subject(data, reference) {
    if (typeof reference !== "string" || !referencePattern.test(reference)) return null;
    const key = digest(reference);
    const session = Object.hasOwn(data.references, key) && data.references[key];
    return session && !session.revoked && Number.isFinite(session.expiresAt) && session.expiresAt > Date.now() &&
      account(data, session.accountId) ? session.accountId : null;
  }

  function requestReference(req) {
    return req.headers.cookie?.match(/(?:^|;\s*)eskivoski_access=([a-f0-9]{64})(?:;|$)/)?.[1];
  }

  function identify(data, req) {
    const verified = verifiedAccount(req);
    if (verified) return !Object.hasOwn(data.accounts, verified) || account(data, verified) ? verified : null;
    return publicDemo || payments ? null : subject(data, requestReference(req));
  }

  // Legacy account bindings stay in the private store. Never copy them into
  // room.players, which would let an email session replace the original seat.
  function playersFor(room, data) {
    return room.players ?? (data ?? current()).legacyRooms?.[room.id];
  }

  function entitled(data, req, id, room, players) {
    const scenarioId = room.scenario.id;
    const host = players?.[room.hostSide];
    if (room.mode === "demo") return true;
    const key = sessionKey(req);
    const guest = players?.[Object.keys(room.seats).find(side => side !== room.hostSide)];
    // A verified lab host going offline does not unseat an existing guest.
    // Never use this for host actions, invitations or a commercial grant.
    const seatedGuest = payments && scenarioId === "midway-1942" && room.mode === "pvp" &&
      room.players && id === guest && id !== host && !room.invitation &&
      (!Object.hasOwn(data.accounts, host) || account(data, host)) && payments.verifiedTestHost(host);
    if (!seatedGuest && !hasSubscription(data, host, scenarioId, id === host ? key : undefined)) return false;
    // Older saves granted existing guests access through the host before sponsorship was recorded.
    return !payments || id !== guest || room.guestSponsored !== false || hasSubscription(data, id, scenarioId, key);
  }

  current();
  return {
    enabled(id) {
      const data = current();
      return !Object.hasOwn(data.accounts, id) || Boolean(account(data, id));
    },
    hostAccount: room => playersFor(room)?.[room.hostSide],
    accept: reference => !payments && Boolean(subject(current(), reference)),
    hasOwnSubscription(req, scenarioId) {
      const data = current();
      return hasSubscription(data, identify(data, req), scenarioId, sessionKey(req));
    },
    options(req, scenarioId, modes) {
      const data = current();
      const id = identify(data, req);
      const paid = hasSubscription(data, id, scenarioId, sessionKey(req));
      return { signedIn: Boolean(id), modes: id ? modes.filter(mode => mode === "demo" || paid) : [] };
    },
    create(req, scenarioId, mode) {
      const data = current();
      const id = identify(data, req);
      return id && (mode === "demo" || hasSubscription(data, id, scenarioId, sessionKey(req))) ? id : null;
    },
    room(req, room, side) {
      const data = current();
      const id = identify(data, req);
      if (!id) return null;
      const players = playersFor(room, data);
      const host = players?.[room.hostSide];
      if (!entitled(data, req, id, room, players)) return null;
      if (side) return players?.[side] === id ? id : null;
      return room.mode === "pvp" && room.players && id !== host ? id : null;
    },
    games(req, rooms) {
      if (!verifiedAccount(req)) return null;
      const data = current();
      const id = identify(data, req);
      if (!id) return null;
      const games = [];
      for (const room of rooms) {
        const side = Object.keys(room.seats).find(side => room.seats[side] && room.players?.[side] === id);
        if (side && entitled(data, req, id, room, room.players)) {
          const midway = room.scenario.id === "midway-1942";
          games.push({ id: room.id, scenario: room.scenario, mode: room.mode, side,
            ...(midway ? { role: side === room.hostSide ? "host" : "guest",
              joined: room.mode !== "pvp" || Object.keys(room.seats).some(key => key !== room.hostSide && room.seats[key]),
              paused: Boolean(room.paused) } : {}),
            phase: room.state.phase, updatedAt: room.activeAt });
        }
      }
      return games.sort((a, b) => b.updatedAt - a.updatedAt);
    }
  };
}

module.exports = { cookieName, createPolicy, digest };
