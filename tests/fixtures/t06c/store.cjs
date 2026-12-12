"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const v8 = require("node:v8");
const { openPaperRoom } = require("../t06b/room.cjs");

// Keep T06B's file API private to a transaction. The only durable copy is
// the row containing both the unmodified T06B binary and the T06C ledger.
function withRoom(directory, id, operation, initialLedger) {
  assert.match(id, /^[a-f0-9]{24}$/);
  const create = initialLedger !== undefined;
  const file = path.join(directory, id + ".sqlite");
  if (!create && !fs.existsSync(file)) throw new Error("Missing room");
  const db = new DatabaseSync(file);
  try {
    db.exec("PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE");
    const scratch = fs.mkdtempSync(path.join(directory, "transaction-"));
    try {
      const bin = path.join(scratch, id + ".bin");
      if (create) {
        db.exec("CREATE TABLE checkpoint (id TEXT PRIMARY KEY, paper BLOB NOT NULL, ledger TEXT NOT NULL)");
        const room = openPaperRoom(scratch, id, { create: true });
        room.save();
        db.prepare("INSERT INTO checkpoint VALUES (?, ?, ?)")
          .run(id, fs.readFileSync(bin), JSON.stringify(initialLedger));
        db.exec("COMMIT");
        return;
      }

      const row = db.prepare("SELECT paper, ledger FROM checkpoint WHERE id = ?").get(id);
      assert.ok(row, "Missing checkpoint");
      fs.writeFileSync(bin, row.paper, { mode: 0o600 });
      const room = openPaperRoom(scratch, id);
      let paper = row.paper;
      const readJournal = () => JSON.parse(v8.deserialize(paper).state.lineage);
      const journal = readJournal();
      const ledger = JSON.parse(row.ledger);
      function capture() {
        room.save();
        paper = fs.readFileSync(bin);
        return readJournal().events.slice(journal.events.length);
      }
      function save() {
        db.prepare("UPDATE checkpoint SET paper = ?, ledger = ? WHERE id = ?")
          .run(paper, JSON.stringify(ledger), id);
      }
      const result = operation({ room, journal, ledger, capture, save });
      db.exec("COMMIT");
      return result;
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  } finally {
    // Closing also rolls back a failed operation, even after staging a save.
    db.close();
  }
}

module.exports = { withRoom };
