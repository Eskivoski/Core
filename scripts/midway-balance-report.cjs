"use strict";

// Reduce a complete sweep to a seed-level CSV. Accept either one JSONL file
// or multiple shards, in any order. Reject missing, duplicate and extra games.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { factors, seeds } = require("./midway-edition-sample.cjs");

const key = ({ factor, seed, demo, human, active }) => [factor, seed, demo, human, active].join("/");
const index = new Map();
for (const file of process.argv.slice(2)) {
  for (const line of fs.readFileSync(file, "utf8").trim().split(/\r?\n/)) {
    const row = JSON.parse(line);
    assert.ok(!index.has(key(row)), "Duplicate game " + key(row));
    index.set(key(row), row);
  }
}

const rows = [];
const ledger = new Map();
for (const factor of factors) for (const seed of seeds) for (const demo of [true, false]) {
  for (const human of ["us", "jp"]) for (const active of [false, true]) {
    const id = key({ factor, seed, demo, human, active });
    const row = index.get(id);
    assert.ok(row, "Missing game " + id);
    assert.equal(row.ai, human === "us" ? "jp" : "us");
    const control = index.get(key({ ...row, factor: "candidate" }));
    if (demo && factor === "forces") assert.deepEqual({ ...row, factor: "candidate" }, control);
    const margin = r => r[r.ai] - r[r.human];
    const record = {
      factor, seed, mode: demo ? "demo" : "full", ai: row.ai, opposition: active ? "active" : "passive",
      minutes: row.minutes, end: row.decidedByObjectives ? "objectives" : "limit",
      jp: row.jp, us: row.us, winner: row.winner, aiMarginChange: margin(row) - margin(control),
      midwayFirstClosed: row.closed.midway, midwayClosedMinutes: row.closedTime,
      installationsLeft: row.installations, sunk: row.sunk.join(" ")
    };
    for (const side of ["jp", "us"]) {
      for (const [field, value] of Object.entries(row.sides[side])) {
        assert.ok(value === null || Number.isFinite(value));
        record[side + "_" + field] = value;
      }
    }
    rows.push(record);
    const cell = [demo ? "Demo" : "Full", row.ai.toUpperCase(), active ? "Active" : "Passive"].join(" | ");
    if (!ledger.has(cell)) ledger.set(cell, new Map());
    const cells = ledger.get(cell);
    if (!cells.has(factor)) cells.set(factor, []);
    cells.get(factor).push({ delta: record.aiMarginChange, changed: row.winner !== control.winner });
  }
}
assert.equal(index.size, rows.length);
console.log(Object.keys(rows[0]).join(","));
for (const row of rows) console.log(Object.values(row).join(","));

// Paired margin distribution and count of outcome changes for each factor.
for (const [cell, columns] of ledger) {
  const values = factors.slice(1).map(factor => {
    const pairs = columns.get(factor);
    const d = pairs.map(p => p.delta).sort((a, b) => a - b);
    const middle = d.length / 2;
    const median = (d[middle - 1] + d[middle]) / 2;
    return [d[0], median, d.at(-1)].join("/") + " (" + pairs.filter(p => p.changed).length + ")";
  });
  console.error("| " + [cell, ...values].join(" | ") + " |");
}
