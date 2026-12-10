"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { invitationPeriod, openInvitations } = require("../server/authorization/invitations.cjs");

test("monthly invitation periods keep the subscription day after a shorter month", () => {
  const start = Date.parse("2024-01-31T16:30:00Z");
  const february = Date.parse("2024-02-29T16:30:00Z");
  const march = Date.parse("2024-03-31T16:30:00Z");
  assert.deepEqual(invitationPeriod(start, february - 1), { since: start, resetsAt: february });
  assert.deepEqual(invitationPeriod(start, february), { since: february, resetsAt: march });
  assert.deepEqual(invitationPeriod(start, march), { since: march, resetsAt: Date.parse("2024-04-30T16:30:00Z") });
});

test("the shared store counts only verified sponsored guests across distinct scenarios", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "midway-invitations-"));
  const file = path.join(root, "profiles.sqlite");
  const store = openInvitations(file, 3);
  const otherProcess = openInvitations(file, 3);
  t.after(() => {
    otherProcess.close();
    store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  const start = Date.parse("2024-01-31T16:30:00Z");
  const now = Date.parse("2024-03-10T12:00:00Z");
  const claim = { room: "room-1", scenario: "midway", host: "host", guest: "guest", start, sponsored: true };
  store.register("host", start);
  assert.throws(() => store.accept(claim, now), /FOREIGN KEY/);
  store.register("guest", now);
  otherProcess.register("guest", now + 1);
  assert.equal(store.createdAt("guest"), now);
  assert.deepEqual(store.accept(claim, now), { error: null, sponsored: true });
  assert.deepEqual(otherProcess.accept({ ...claim, sponsored: false }, now), { error: null, sponsored: true });
  assert.equal(otherProcess.accept({ ...claim, guest: "another" }, now).error, "invite");
  assert.equal(otherProcess.accept({ ...claim, room: "room-2" }, now).error, "invitation_scenario");
  assert.equal(otherProcess.accept({ ...claim, room: "room-2", scenario: "ardennes" }, now).error, null);
  assert.equal(store.accept({ ...claim, room: "room-3", scenario: "desert" }, now).error, null);
  assert.equal(otherProcess.accept({ ...claim, room: "room-4", scenario: "britain" }, now).error, "invitation_limit");
  assert.deepEqual(store.accept({ ...claim, room: "room-4", sponsored: false }, now), { error: null, sponsored: false });
  const resetsAt = Date.parse("2024-03-31T16:30:00Z");
  assert.deepEqual(store.quota("host", "midway", start, now), { used: 3, limit: 3, resetsAt, scenarioUsed: true });
  assert.equal(otherProcess.accept({ ...claim, room: "room-5" }, resetsAt).error, null);
  assert.equal(store.quota("host", "midway", start, resetsAt).used, 1);

  const newLimit = openInvitations(file, 1);
  try {
    assert.equal(newLimit.accept({ ...claim, room: "room-6", scenario: "britain" }, resetsAt).error, "invitation_limit");
    assert.equal(newLimit.quota("host", "britain", start, resetsAt).used, 1);
  } finally { newLimit.close(); }
});
