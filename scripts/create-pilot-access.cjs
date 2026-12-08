"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { randomBytes } = require("node:crypto");
const { digest } = require("../server/authorization/policy.cjs");

if (process.argv.length !== 3) throw new Error("Usage: node scripts/create-pilot-access.cjs NEW_PRIVATE_DIRECTORY");
const directory = path.resolve(process.argv[2]);
fs.mkdirSync(directory, { mode: 0o700 });
const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
const accounts = {
  "pilot-host": { enabled: true, subscriptions: { "midway-1942": { status: "approved", expiresAt } } },
  "pilot-free": { enabled: true },
  "pilot-guest": { enabled: true }
};
const references = Object.fromEntries(Object.keys(accounts).map(id => [id, randomBytes(32).toString("hex")]));
const store = Object.fromEntries(Object.entries(references).map(([accountId, ref]) =>
  [digest(ref), { accountId, expiresAt }]));

function write(name, data) {
  fs.writeFileSync(path.join(directory, name), JSON.stringify(data, null, 2) + "\n", { mode: 0o600, flag: "wx" });
}
write("access.json", { schemaVersion: 1, accounts, references: store });
write("references.json", references);
console.log("Created a local pilot store and three 24-hour test references in " + directory);
