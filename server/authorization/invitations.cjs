"use strict";

const fs = require("node:fs");

function anniversary(start, offset) {
  const date = new Date(start);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  const lastDay = new Date(date);
  lastDay.setUTCMonth(lastDay.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, lastDay.getUTCDate()));
  return date.getTime();
}

function invitationPeriod(start, now) {
  const first = new Date(start);
  const today = new Date(now);
  let months = (today.getUTCFullYear() - first.getUTCFullYear()) * 12 + today.getUTCMonth() - first.getUTCMonth();
  if (anniversary(start, months) > now) months--;
  return { since: anniversary(start, months), resetsAt: anniversary(start, months + 1) };
}

function openInvitations(file, limit) {
  const { DatabaseSync } = require("node:sqlite");
  fs.closeSync(fs.openSync(file, "a", 0o600));
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS player_profiles (
      account TEXT PRIMARY KEY NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sponsored_invitations (
      room TEXT PRIMARY KEY NOT NULL, host TEXT NOT NULL REFERENCES player_profiles(account),
      guest TEXT NOT NULL REFERENCES player_profiles(account), scenario TEXT NOT NULL, accepted_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS invitations_by_host_period ON sponsored_invitations(host, accepted_at);
  `);
  const register = db.prepare("INSERT OR IGNORE INTO player_profiles VALUES (?, ?)");
  const profile = db.prepare("SELECT created_at FROM player_profiles WHERE account = ?");
  const admission = db.prepare("SELECT host, guest, scenario FROM sponsored_invitations WHERE room = ?");
  const usage = db.prepare(`SELECT count(*) AS used, count(CASE WHEN scenario = ? THEN 1 END) AS sameScenario
    FROM sponsored_invitations WHERE host = ? AND accepted_at >= ? AND accepted_at < ?`);
  const insert = db.prepare("INSERT INTO sponsored_invitations VALUES (?, ?, ?, ?, ?)");

  function quota(host, scenario, start, now = Date.now()) {
    const { since, resetsAt } = invitationPeriod(start, now);
    const { used, sameScenario } = usage.get(scenario, host, since, resetsAt);
    return { used, limit, resetsAt, scenarioUsed: sameScenario > 0 };
  }

  return {
    register(account, now = Date.now()) { register.run(account, now); },
    createdAt(account) { return profile.get(account)?.created_at; },
    close() { db.close(); },
    quota,
    accept({ room, host, guest, scenario, start, sponsored }, now = Date.now()) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const existing = admission.get(room);
        let error = null;
        if (existing) {
          if (existing.host !== host || existing.guest !== guest || existing.scenario !== scenario) error = "invite";
        } else if (sponsored) {
          const current = quota(host, scenario, start, now);
          if (current.used >= limit) error = "invitation_limit";
          else if (current.scenarioUsed) error = "invitation_scenario";
          else insert.run(room, host, guest, scenario, now);
        }
        db.exec("COMMIT");
        return { error, sponsored: Boolean(existing) || sponsored };
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    }
  };
}

module.exports = { anniversary, invitationPeriod, openInvitations };
