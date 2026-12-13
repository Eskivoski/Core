"use strict";

const { createHash } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");

// Hash resolved data, including the shapes actually served. Ignore file layout,
// whitespace and object key order. Preserve deployment and other array order.
function definitionFor({ manifest, deployment, balance, map, objectives, units, artwork, counters }) {
  const data = { manifest, deployment, balance, map, objectives, units, artwork };
  if (counters?.size) data.counters = Object.fromEntries(counters);
  const canonical = JSON.stringify(data, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return Object.freeze({ schemaVersion: 1, sha256: createHash("sha256").update(canonical).digest("hex") });
}

function roomMetadata({ scenario, definition, saveVersion, historyVersion }) {
  return { scenario, definition, saveVersion, historyVersion };
}

function unversioned(room) {
  return !["saveVersion", "historyVersion", "definition"].some(key => Object.hasOwn(room, key));
}

function createRoomFormat(content, restore, { saveVersion = 1, historyVersion = 1 } = {}) {
  const { id, version, ruleset, rulesVersion } = content.manifest;
  const metadata = Object.freeze({
    scenario: Object.freeze({ id, version, ruleset, rulesVersion }),
    definition: definitionFor(content), saveVersion, historyVersion
  });

  function recover(room, roomId) {
    if (room?.id !== roomId || !Number.isFinite(room.activeAt)) throw new Error("Invalid room header");
    // Missing *all* format markers denotes a pre-versioned file. Never fill
    // in partial or unknown versions by assuming today's content.
    const legacy = unversioned(room);
    function check(field) {
      const expected = metadata[field];
      if (!isDeepStrictEqual(room[field], expected)) {
        throw new Error("Incompatible " + field + ": saved " + JSON.stringify(room[field]) +
          ", available " + JSON.stringify(expected));
      }
    }
    if (legacy) {
      // Only a pre-account IC 004 file may omit the scenario altogether.
      if (Object.hasOwn(room, "scenario") || Object.hasOwn(room, "players")) check("scenario");
    } else {
      for (const field of Object.keys(metadata)) check(field);
    }
    restore(room, legacy);
    // Only upgrade in memory. Persist on the next normal write.
    return Object.assign(room, metadata);
  }
  return { metadata, recover };
}

module.exports = { createRoomFormat, definitionFor, roomMetadata, unversioned };
