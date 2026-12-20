"use strict";

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const { loadScenario } = require("../server/scenario-content.cjs");
const { readCapabilities } = require("../server/scenario-capabilities.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { projectClassifications } = require("../server/adapters/midway-1942/counters.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { library, midway, temporary, fixture, bases } = require("./scenario-fixture.cjs");

const kate = "akagi-kate-1";
const scout = "akagi-katescout-1";
const roleFile = path.join("scenarios", midway, "deployment", "roles.json");
const needsRoles = { skip: !fs.existsSync(path.join(library, roleFile)) && "Library predates ROLES" };

test("F01 isolated capability check: a naval sighting grants no course to an air-only selection", () => {
  const { engine } = createSimulation(loadScenario(library, midway));
  const game = engine.create({ rng: () => 0.5 });
  assert.equal(engine.start(game), true);
  const target = game.bases.akagi;
  const seen = state => engine.known(state, "us").find(c => c.id === target.id);
  engine.tick(game);
  assert.equal(seen(game), undefined);

  // Place the target under an opening patrol. Let the normal engine decide
  // which contacts exist, with both fleets still present.
  const scout = Object.values(game.flights).find(g => g.opening && g.side === "us");
  target.pos = { ...engine.getPosition(scout) };
  engine.tick(game);
  const contact = seen(game);
  assert.equal(contact.kind, "naval");
  assert.equal(contact.live, true);
  assert.equal(contact.source, "visual");
  assert.equal(engine.known(game, "us").some(c => c.id === "kaga"), false);

  // Restrict only the input to the existing order and planning functions.
  // Never start, tick, save or score this reduced set as a Midway game.
  const air = {
    ...game,
    bases: Object.fromEntries(Object.entries(game.bases).filter(([, b]) => b.island || b.side !== "us")),
    flights: Object.fromEntries(Object.entries(game.flights).filter(([, g]) => g.base === "midway"))
  };
  assert.deepEqual(seen(air), contact);
  const route = [{ ...game.bases.midway.pos }];
  const patrol = { kind: "patrol" };
  const fighter = Object.values(air.flights).find(g => engine.validOrder(air, g, patrol));
  assert.deepEqual(engine.order(air, "us", [fighter.id], patrol), [fighter.id]);
  const before = structuredClone(air.bases);
  for (const id of [...Object.keys(air.bases), fighter.id]) {
    assert.equal(engine.coursePlan(air, "us", [id], route), null);
    assert.equal(engine.setCourses(air, "us", [id], route), false);
  }
  assert.deepEqual(air.bases, before);
  assert.equal(engine.setCourses(game, "jp", [contact.id], route), true);
  assert.deepEqual(target.route, route);
});

test("F01 classifies by primary role and filters by all assigned roles throughout a sortie", needsRoles, () => {
  const scenario = loadScenario(library, midway);
  const simulation = createSimulation(scenario);
  const { engine } = simulation;
  const { classification, features } = readCapabilities({ ...simulation, scenario }).variants[0];
  assert.ok(classification.byPrimaryRole["torpedo-bomber"].includes(kate));
  assert.ok(!classification.byPrimaryRole.reconnaissance.includes(kate));
  assert.ok(classification.byPrimaryRole.reconnaissance.includes(scout));
  assert.ok(classification.byRole.reconnaissance.includes(kate));
  assert.ok(classification.byRole["torpedo-bomber"].includes(scout));
  assert.ok(!features.search.includes(kate));
  assert.ok(features.search.includes(scout));

  const state = engine.create({ human: "jp", rng: () => 0.5 });
  const group = state.flights[scout];
  const roles = () => projectClassifications(scenario, [], [state.flights[kate], group]);
  const before = structuredClone(roles());
  assert.ok(engine.start(state));
  const { x, y } = state.bases.akagi.pos;
  const search = { kind: "search", route: [{ x: x + 5, y }] };
  const patrol = { kind: "patrol" };
  assert.deepEqual(engine.order(state, "jp", [kate], search), []);
  assert.deepEqual(engine.order(state, "us", [scout], search), []);
  assert.deepEqual(engine.order(state, "jp", [scout], search), [scout]);
  for (let tick = 0; tick < 40 && group.state !== "air"; tick++) engine.tick(state);
  assert.equal(group.state, "air");
  assert.equal(group.order.kind, "search");
  assert.deepEqual(roles(), before);
  assert.deepEqual(engine.order(state, "jp", [scout], patrol), []);
  assert.deepEqual(engine.order(state, "jp", [scout], { kind: "return" }), [scout]);
  for (let tick = 0; tick < 40 && group.state === "air"; tick++) engine.tick(state);
  assert.equal(group.state, "service");
  assert.equal(group.order, null);
  assert.deepEqual(roles(), before);
  assert.deepEqual(engine.order(state, "jp", [scout], patrol), []);
});

test("F01 validates each inheritance layer and preserves the room definition without role files", needsRoles, t => {
  const root = temporary(t);
  for (const dir of ["units", path.join("scenarios", midway)]) {
    fs.cpSync(path.join(library, dir), path.join(root, dir), { recursive: true, dereference: true });
  }
  const file = path.join(root, roleFile);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const load = () => loadScenario(root, midway);
  const definition = definitionFor(load());
  data.modelOverrides = {
    "ww2-pacific.kate": { roles: ["reconnaissance", "torpedo-bomber"], primaryRole: "reconnaissance" }
  };
  data.instanceOverrides[scout] = { primaryRole: "torpedo-bomber" };
  fs.writeFileSync(file, JSON.stringify(data));
  const { roles } = load();
  assert.equal(roles.get(kate).classification.primaryRole, "reconnaissance");
  assert.deepEqual(roles.get(scout).classification, {
    family: "air", roles: ["reconnaissance", "torpedo-bomber"], primaryRole: "torpedo-bomber"
  });
  data.modelOverrides["ww2-pacific.kate"].roles = ["torpedo-bomber"];
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(load, /Invalid roles or primary role: ww2-pacific.kate/);
  delete data.modelOverrides;
  data.instanceOverrides[scout].primaryRole = "carrier";
  fs.writeFileSync(file, JSON.stringify(data));
  assert.throws(load, /Invalid roles or primary role: akagi-katescout-1/);
  fs.rmSync(file);
  assert.equal(load().roles.get(scout).classification.primaryRole, "torpedo-bomber");
  fs.rmSync(path.join(root, "units", "roles.json"));
  assert.equal(load().roles.size, 0);
  assert.deepEqual(definitionFor(load()), definition);
});

test("F01 live room projects classifications to the owning seat and rejects unauthorized orders", needsRoles, async t => {
  const { login, request } = await fixture(t);
  const [jp, us] = await Promise.all([login("host"), login("one")]);
  const base = bases[midway] + "/api";
  const { data: { id } } = await request(base + "/partidas", jp, { scenarioId: midway, mode: "pvp", side: "jp", speed: 4 }, 201);
  const room = base + "/partida/" + id;
  const view = async account => (await request(room + "/estado", account)).data;
  const jpSetup = await view(jp);
  await request(room + "/entrar", us, { invite: jpSetup.invite });
  const command = async (account, cmd, status = 200) => {
    const { epoch, revision } = await view(account);
    return (await request(room + "/orden", account, { id: randomUUID(), epoch, revision, cmd }, status)).data;
  };
  await command(jp, { kind: "ready" });
  await command(us, { kind: "ready" });
  const { game } = await view(jp);
  const { x, y } = game.bases.akagi.pos;
  const search = { kind: "search", route: [{ x, y }] };
  assert.equal(game.flights[kate].classification.primaryRole, "torpedo-bomber");
  assert.equal(game.flights[scout].classification.primaryRole, "reconnaissance");
  assert.equal((await view(us)).game.flights[scout], undefined);
  assert.deepEqual((await command(us, { kind: "order", ids: [scout], order: search }, 422)).accepted, []);
  assert.deepEqual((await command(jp, { kind: "order", ids: [kate], order: search }, 422)).accepted, []);
  const issued = await command(jp, { kind: "order", ids: [scout], order: search });
  assert.deepEqual(issued.accepted, [scout]);
  assert.deepEqual(issued.game.flights[scout].classification, game.flights[scout].classification);
});
