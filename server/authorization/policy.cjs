"use strict";

const fs = require("node:fs");
const { createHash } = require("node:crypto");

const referencePattern = /^[a-f0-9]{64}$/;
const digest = value => createHash("sha256").update(value).digest("hex");
const cookieName = "eskivoski_access";

function createPolicy(storePath) {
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

  function hasSubscription(data, id, scenarioId) {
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

  current();
  return {
    accept: reference => Boolean(subject(current(), reference)),
    options(req, scenarioId, modes) {
      const data = current();
      const id = subject(data, requestReference(req));
      const paid = hasSubscription(data, id, scenarioId);
      return { signedIn: Boolean(id), modes: id ? modes.filter(mode => mode === "demo" || paid) : [] };
    },
    create(req, scenarioId, mode) {
      const data = current();
      const id = subject(data, requestReference(req));
      return id && (mode === "demo" || hasSubscription(data, id, scenarioId)) ? id : null;
    },
    room(req, scenarioId, room, side) {
      const data = current();
      const id = subject(data, requestReference(req));
      if (!id) return null;
      const players = room.players ?? data.legacyRooms?.[room.id];
      const host = players?.[room.hostSide];
      if (room.mode !== "demo" && !hasSubscription(data, host, scenarioId)) return null;
      if (side) return players?.[side] === id ? id : null;
      return room.mode === "pvp" && room.players && id !== host ? id : null;
    }
  };
}

module.exports = { cookieName, createPolicy, digest };
