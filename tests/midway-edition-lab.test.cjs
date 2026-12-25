"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { test } = require("node:test");
const { verify } = require("../scripts/midway-edition-lab.cjs");
const { localServer, midway } = require("./scenario-fixture.cjs");
const { resumeRecoveredPlay } = require("./fixtures/midway-view.cjs");

const digest = "57c38bcc67cf97bb76a91fd7db637b0cb305f9c544953d8a4877dc51c8652ab7";
const location = process.env.MIDWAY_EDITION_LAB;

test("the lab rejects altered catalogs and cannot pass as a production runtime",
  { skip: !location }, t => {
    const root = path.resolve(location);
    verify(root, digest);
    const { spawnSync } = require("node:child_process");
    const result = spawnSync(process.execPath, [require.resolve("../scripts/midway-release.cjs"),
      "verify", "--dir", root, "--sha256", digest], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Invalid runtime manifest/);
    const copy = require("./scenario-fixture.cjs").temporary(t);
    fs.cpSync(root, copy, { recursive: true });
    fs.copyFileSync(path.join(copy, "E02.json"), path.join(copy, "E01.json"));
    assert.throws(() => verify(copy, digest), /Content changed: E01.json/);
  });

for (const organized of [false, true]) {
  test("E01 → E02 → E01 with packaged HTTP rooms, format " + (organized ? 2 : 1),
    { skip: !location }, async t => {
      const root = path.resolve(location);
      verify(root, digest);
      const { editions } = JSON.parse(fs.readFileSync(path.join(root, "manifest.json")));
      const catalog = edition => path.join(root, edition + ".json");
      const server = await localServer(t, {
        serverFile: path.join(root, "Core/server/server.cjs"),
        prepare({ users, store, host }) {
          for (const id of Object.values(users)) store.accounts["supabase:" + id] = host;
          return { catalogFile: catalog("E01"), settings: { MIDWAY_PILOT_ORGANIZATION: organized ? "1" : "0" } };
        }
      });
      const seats = [];
      async function state({ api, user, edition }) {
        const { data } = await server.request(api + "/estado", await server.login(user));
        assert.deepEqual(data.scenario, editions[edition].scenario);
        assert.deepEqual(data.definition, editions[edition].definition);
        assert.equal(data.saveVersion, organized ? 2 : 1);
        assert.equal(data.historyVersion, data.saveVersion);
        return data;
      }
      async function create(edition, user, mode) {
        const cookie = await server.login(user);
        const { data } = await server.request("/pilot/api/partidas", cookie,
          { scenarioId: midway, mode, side: "jp", speed: 1 }, 201);
        const api = "/pilot/api/partida/" + data.id;
        const seat = { api, user, edition, id: data.id };
        seats.push(seat);
        const command = async (side, cmd) => {
          const { epoch, revision } = await state(side);
          await server.request(api + "/orden", await server.login(side.user), { id: randomUUID(), epoch, revision, cmd });
        };
        if (mode === "pvp") {
          const { invite } = await state(seat);
          await server.request(api + "/entrar", await server.login("other"), { invite });
          const guest = { ...seat, user: "other" };
          seats.push(guest);
          await command(guest, { kind: "ready" });
        }
        await command(seat, { kind: "ready" });
        assert.equal((await state(seat)).game.phase, "play");
      }
      async function change(from, to) {
        await server.stop();
        const backup = path.join(server.root, "before-" + to);
        const active = server.overrides.DATA_DIR ?? server.saves;
        fs.cpSync(active, path.join(backup, "saves"), { recursive: true });
        fs.copyFileSync(catalog(from), path.join(backup, from + ".json"));
        for (const { id } of seats) {
          const file = id + ".bin";
          assert.ok(fs.readFileSync(path.join(backup, "saves", file)).equals(fs.readFileSync(path.join(active, file))));
        }
        // Restart from a separate restored copy, keeping the backup immutable.
        const restored = path.join(server.root, "restored-" + to);
        fs.cpSync(path.join(backup, "saves"), restored, { recursive: true });
        server.overrides.DATA_DIR = restored;
        server.overrides.SCENARIO_CATALOG_FILE = catalog(to);
        await server.start();
        for (const seat of seats) assert.equal((await state(seat)).game.phase, "play");
      }
      await create("E01", "host", "ai");
      await change("E01", "E02");
      await create("E02", "one", "pvp");
      await change("E02", "E01");
      await create("E01", "two", "ai");
      for (const seat of seats) {
        const view = await state(seat);
        assert.equal(view.game.human, seat.user === "other" ? "us" : "jp");
        if (seat.edition === "E02") assert.ok(view.waitingForResume && view.paused);
      }
      const { api } = seats.find(s => s.user === "one");
      const resumed = await resumeRecoveredPlay(server, api, await server.login("one"), await server.login("other"));
      assert.deepEqual(resumed.definition, editions.E02.definition);
      const guest = (await server.request(api + "/estado", await server.login("other"))).data;
      assert.equal(guest.waitingForResume, false);
      assert.equal(guest.pauseReason, "agreed");
      assert.equal(guest.game.time, resumed.game.time);
      verify(root, digest);
    });
}
