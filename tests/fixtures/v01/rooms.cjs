"use strict";

const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { DatabaseSync } = require("node:sqlite");
const { isDeepStrictEqual } = require("node:util");
const { historicalPilot, air } = require("../h06/pilot.cjs");
const { midway } = require("../t07/pilot.cjs");
const { concurrentWrites } = require("./parallel.cjs");

const digest = value => createHash("sha256").update(value).digest("hex");
const post = (url, cookie, body) => ({ url, cookie, body });
const turn = ({ epoch, revision, game }, index = 0) => ({ epoch, revision, order: game.actions[index] });
const command = ({ epoch, revision }, cmd) => ({ epoch, revision, id: randomUUID(), cmd });

function room(p, { id, scenario }) {
  const historical = scenario.id === air;
  const base = p.basePath + (historical ? "/britain" : "") + "/api/partida/" + id + "/";
  const url = operation => base + operation + "?scenarioId=" + scenario.id;
  const file = path.join(p.saves, historical ? "historical-air" : "", id + ".bin");
  return {
    id, scenario, url,
    hash: () => digest(fs.readFileSync(file)),
    order: (cookie, body) => post(url("orden"), cookie, body),
    join: (cookie, invite) => post(url("entrar"), cookie, { invite }),
    async open(cookie, seat) {
      const { data } = await p.request(url("estado"), cookie);
      assert.equal(data.roomId, id);
      assert.deepEqual(data.scenario, scenario);
      assert.equal(data.seat ?? data.game.human, seat);
      assert.match(data.epoch, /^[a-f0-9]{24}$/);
      assert.ok(!/supabase:|@example\.test|"players"|"seats"|"secret"|"pending"/.test(JSON.stringify(data)));
      if (historical) {
        assert.ok(data.game.units.every(unit => unit.side === seat));
        assert.ok(data.game.bases.every(base => base.side === seat));
      } else {
        assert.deepEqual(Object.keys(data.game.intel), [seat]);
        assert.deepEqual(Object.keys(data.game.events), [seat]);
        assert.ok(Object.values(data.game.flights).every(flight => flight.side === seat));
      }
      return data;
    }
  };
}

async function setup(t) {
  const p = await historicalPilot(t);
  const batch = concurrentWrites(t, p);
  const list = p.basePath + "/api/partidas";
  const britain = p.basePath + "/britain/api/";
  const query = "?scenarioId=" + air;
  async function login(name) {
    const { cookie } = await p.request(p.basePath + "/api/access/email/verify", null,
      { email: name + "@example.test", token: "123456" });
    return cookie.split(";")[0];
  }
  const [host, guest, third] = await Promise.all(["host", "one", "two"].map(login));
  const naval = post(list, host, { scenarioId: midway, mode: "pvp", side: "us", speed: 4 });
  const flight = cookie => post(britain + "partidas" + query, cookie, { scenarioId: air, mode: "local" });
  const created = await batch([naval, flight(host), naval, flight(guest)]);
  assert.deepEqual(created.map(r => r.status), [201, 201, 201, 201]);
  assert.deepEqual(created.map(r => r.data.scenario.id), [midway, air, midway, air]);
  assert.equal(new Set(created.map(r => r.data.id)).size, 4);
  const [first, a, second, b] = created.map(r => room(p, r.data));

  async function games(cookie, expected) {
    const { data } = await p.request(list, cookie);
    const rows = data.games.toSorted((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(rows.map(row => row.id), expected.map(([room]) => room.id).sort());
    for (const [room, side, phase] of expected) {
      const row = rows.find(entry => entry.id === room.id);
      assert.ok(Number.isFinite(row.updatedAt));
      assert.deepEqual(row, { id: room.id, scenario: room.scenario, side, phase,
        mode: room.scenario.id === air ? "local" : "pvp", updatedAt: row.updatedAt });
    }
    return rows;
  }

  const grant = p.host.subscriptions[air];
  function setRAF(enabled) {
    p.host.subscriptions[air] = enabled ? grant : { ...grant, status: "revoked" };
    p.saveStore();
  }
  return { p, batch, login, host, guest, third, first, second, a, b, games, setRAF,
    modes: async cookie => (await p.request(britain + "access" + query, cookie)).data.modes };
}

// Compare the actual database rows, including timestamps. Never print
// profile identifiers, seat secrets, invitation links or private orders.
function persisted(p, joined, rooms) {
  const db = new DatabaseSync(path.join(p.saves, "profiles-and-invitations.sqlite"), { readOnly: true });
  try {
    const profiles = db.prepare("SELECT account, created_at FROM player_profiles ORDER BY account").all();
    const invitations = db.prepare("SELECT * FROM sponsored_invitations").all();
    const account = name => "supabase:" + p.users[name + "@example.test"];
    assert.ok(isDeepStrictEqual(profiles.map(row => row.account), ["host", "one", "two"].map(account).sort()));
    assert.ok(profiles.every(row => Number.isSafeInteger(row.created_at)));
    assert.equal(invitations.length, 1);
    const [entry] = invitations;
    assert.ok(entry.room === joined.id && entry.host === account("host") && entry.guest === account("one") &&
      entry.scenario === midway && Number.isSafeInteger(entry.accepted_at));
    return { saves: rooms.map(room => room.hash()), profiles: digest(JSON.stringify(profiles)),
      invitations: digest(JSON.stringify(invitations)), grants: digest(fs.readFileSync(path.join(p.root, "access.json"))) };
  } finally {
    db.close();
  }
}

module.exports = { setup, turn, command, persisted };
