"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const v8 = require("node:v8");
const { createAuthority, openAuthority } = require("./authority.cjs");

const east = "a".repeat(24);
const west = "b".repeat(24);
const split = (from, ...elements) => ({ kind: "split", from, elements });
const request = (requestId, revision, order) => ({ requestId, revision, order });

// Only the test supervisor can compare private checkpoints.
function checkpoint(directory, id = east) {
  const db = new DatabaseSync(path.join(directory, id + ".sqlite"), { readOnly: true });
  try {
    const { paper, ledger } = db.prepare("SELECT paper, ledger FROM checkpoint WHERE id = ?").get(id);
    const { state, history } = v8.deserialize(paper);
    return { paper, history, events: JSON.parse(state.lineage).events, ledger: JSON.parse(ledger) };
  } finally {
    db.close();
  }
}

function exercise(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "t06c-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const [ada, bea] = createAuthority(directory, east);
  const room = openAuthority(directory, east);
  const iris = room.view(ada).counters[0].ref;
  const fern = room.view(bea).counters[0].ref;
  return { directory, room, ada, bea, iris, fern, read: () => checkpoint(directory) };
}

module.exports = { east, west, split, request, checkpoint, exercise };
