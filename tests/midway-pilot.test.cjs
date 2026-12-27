"use strict";

const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { randomBytes, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const v8 = require("node:v8");
const { test } = require("node:test");
const { digest } = require("../server/authorization/policy.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const { createSimulation } = require("../server/adapters/midway-1942/simulation.cjs");
const { projectCounters } = require("../server/adapters/midway-1942/counters.cjs");

const { library, legacyLibrary } = require("./scenario-fixture.cjs");
const scenarioId = "midway-1942";
const expiresAt = Date.now() + 3600000;
const paid = { status: "approved", expiresAt };
const hostReference = randomBytes(32).toString("hex");
const freeReference = randomBytes(32).toString("hex");
const guestReference = randomBytes(32).toString("hex");
const replacementReference = randomBytes(32).toString("hex");

async function start(store, dataDir, base = "", previous = "", serverFile = path.join(__dirname, "../server/server.cjs"), extraEnv = {}, nodeArgs = []) {
  const child = spawn(process.execPath, [...nodeArgs, serverFile], {
    env: { ...process.env, HOST: "127.0.0.1", PORT: "0", PUBLIC_ORIGIN: "",
      PUBLIC_BASE_PATH: base, PREVIOUS_BASE_PATHS: previous, TRUSTED_PROXY_IP: "",
      LIBRARY_DIR: library, SCENARIO_ID: scenarioId, SCENARIO_CATALOG_FILE: "", MIDWAY_ACCESS_FILE: store,
      MIDWAY_PILOT_LOGIN: "1", DATA_DIR: dataDir, ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"]
  });
  const origin = await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => {
      child.kill();
      reject(new Error(output || "Server did not start"));
    }, 5000);
    child.once("error", error => { clearTimeout(timeout); reject(error); });
    child.once("exit", code => { clearTimeout(timeout); reject(new Error("Server exited: " + code + "\n" + output)); });
    child.stderr.on("data", chunk => { output += chunk; });
    child.stdout.on("data", chunk => {
      output += chunk;
      const url = /listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(output)?.[1];
      if (url) { clearTimeout(timeout); resolve(url); }
    });
  });
  return {
    origin, base,
    async stop() {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const closed = once(child, "close");
      child.kill();
      await closed;
    }
  };
}

function request(server, route, { data, cookies = [], oldPath = false } = {}) {
  const headers = {};
  if (cookies.length) headers.Cookie = cookies.join("; ");
  if (data) Object.assign(headers, { "Content-Type": "application/json", "X-Midway": "1" });
  return fetch(server.origin + (oldPath ? "" : server.base) + route, {
    method: data ? "POST" : "GET", headers,
    body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(3000)
  });
}

function cookie(response) {
  return response.headers.get("set-cookie").split(";")[0];
}

async function signIn(server, reference) {
  const response = await request(server, "/api/access/session", { data: { reference } });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  return cookie(response);
}

function createRoom(server, mode, account) {
  return request(server, "/api/partidas", { data: { mode, side: "us", speed: 1 }, cookies: account ? [account] : [] });
}

function action(server, api, cookies, snapshot, cmd) {
  return request(server, api + "/orden", {
    cookies, data: { cmd, epoch: snapshot.epoch, revision: snapshot.revision, id: randomUUID() }
  });
}

test("Supabase account recovers its saved seat and cannot list or open another account's rooms", async t => {
  const firstUser = "e49e5801-504e-4d60-bf93-d62b7a0747fe";
  const secondUser = "8c53589c-38c8-4305-b29d-c66364efdc25";
  const developerId = "a61a9042-e2b8-4b99-83f3-f0e111a08851";
  const users = new Map([["host@example.test", firstUser], ["guest@example.test", secondUser]]);
  const codes = new Map();
  const provider = http.createServer(async (req, res) => {
    const data = JSON.parse((await new Response(req).text()));
    const id = users.get(data.email);
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/v1/otp" && id && data.create_user) {
      codes.set(data.email, "123456");
      return res.end("{}");
    }
    if (req.url === "/auth/v1/verify" && id && data.type === "email" && codes.get(data.email) === data.token) {
      codes.delete(data.email);
      return res.end(JSON.stringify({ access_token: "provider-token", expires_in: 3600,
        user: { id, email: data.email, email_confirmed_at: new Date().toISOString() } }));
    }
    res.writeHead(400);
    res.end("{}");
  });
  provider.listen(0, "127.0.0.1");
  await once(provider, "listening");
  t.after(() => provider.close());

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "midway-supabase-"));
  const store = path.join(root, "access.json");
  const secret = path.join(root, "session-key");
  fs.writeFileSync(secret, randomBytes(32).toString("hex"), { mode: 0o600 });
  fs.writeFileSync(store, JSON.stringify({ schemaVersion: 1, accounts: {
    ["supabase:" + firstUser]: { enabled: true, subscriptions: { [scenarioId]: paid } }
  }, references: {} }));
  const server = await start(store, path.join(root, "saves"), "/pilot", "", undefined, {
    MIDWAY_SUPABASE_AUTH_URL: `http://127.0.0.1:${provider.address().port}/auth/v1`,
    MIDWAY_SUPABASE_PUBLISHABLE_KEY: "test-key", MIDWAY_SESSION_SECRET_FILE: secret
  });
  t.after(async () => { await server.stop(); fs.rmSync(root, { force: true, recursive: true }); });
  const login = async email => {
    assert.equal((await request(server, "/api/access/email/send", { data: { email } })).status, 200);
    const response = await request(server, "/api/access/email/verify", { data: { email, token: "123456" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("set-cookie"), /Path=\/pilot; HttpOnly; SameSite=Lax/);
    assert.doesNotMatch(response.headers.get("set-cookie"), /provider-token/);
    return cookie(response);
  };
  const firstSession = await login("host@example.test");
  const created = await createRoom(server, "demo", firstSession);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const api = "/api/partida/" + id;
  const firstCookies = [firstSession, cookie(created)];
  const setup = await (await request(server, api + "/estado", { cookies: firstCookies })).json();
  assert.equal((await action(server, api, firstCookies, setup, { kind: "ready" })).status, 200);

  const secondBrowser = [await login("host@example.test")];
  const list = await (await request(server, "/api/partidas", { cookies: secondBrowser })).json();
  assert.deepEqual(list.games.map(game => [game.id, game.mode, game.side, game.phase]), [[id, "demo", "us", "play"]]);
  const recovered = await request(server, api + "/estado", { cookies: secondBrowser });
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).game.human, "us");
  const other = [await login("guest@example.test")];
  assert.deepEqual(await (await request(server, "/api/partidas", { cookies: other })).json(), { games: [] });
  assert.equal((await request(server, api + "/estado", { cookies: [...other, cookie(created)] })).status, 401);
  assert.equal((await request(server, "/api/partidas", { cookies: [secondBrowser[0] + "0"] })).status, 401);
  assert.equal((await createRoom(server, "ai", other[0])).status, 403);

  await t.test("public access offers only demos, isolates saves and limits repeated email requests", async t => {
    const publicServer = await start(store, path.join(root, "public-saves"), "/play/midway", "", undefined, {
      PUBLIC_ORIGIN: "https://demo.example.test",
      MIDWAY_PILOT_LOGIN: "0", MIDWAY_PUBLIC_DEMO_ONLY: "1",
      MIDWAY_SUPABASE_AUTH_URL: `http://127.0.0.1:${provider.address().port}/auth/v1`,
      MIDWAY_SUPABASE_PUBLISHABLE_KEY: "test-key", MIDWAY_SESSION_SECRET_FILE: secret
    });
    t.after(() => publicServer.stop());

    const publicAccess = await request(publicServer, "/api/access");
    const anonymous = await publicAccess.json();
    assert.match(publicAccess.headers.get("content-security-policy"), /frame-ancestors 'none'/);
    assert.match((await request(publicServer, "/demo")).headers.get("content-security-policy"), /frame-ancestors 'self'/);
    assert.deepEqual(anonymous, { signedIn: false, modes: [], pilotLogin: false,
      supabaseLogin: true, accountSession: false, publicDemo: true, scenarioId });
    assert.equal((await request(publicServer, "/api/access?scenarioId=other-scenario")).status, 404);
    assert.equal((await request(publicServer, "/api/access/session", { data: { reference: hostReference } })).status, 404);
    const sessions = [];
    for (const email of users.keys()) {
      assert.equal((await request(publicServer, "/api/access/email/send", { data: { email } })).status, 200);
      assert.equal((await request(publicServer, "/api/access/email/send", { data: { email } })).status, 429);
      const verified = await request(publicServer, "/api/access/email/verify", { data: { email, token: "123456" } });
      assert.equal(verified.status, 200);
      assert.match(verified.headers.get("set-cookie"), /Path=\/play\/midway; HttpOnly; SameSite=Lax; Secure/);
      sessions.push(cookie(verified));
    }

    const [entitled, free] = sessions;
    for (const [index, email] of [...users.keys()].entries()) {
      const session = sessions[index];
      const eligibility = await (await request(publicServer, "/api/access", { cookies: [session] })).json();
      assert.deepEqual(eligibility.modes, ["demo"]);
      assert.equal(eligibility.accountEmail, email);
      assert.equal((await createRoom(publicServer, "ai", session)).status, 403);
      assert.equal((await createRoom(publicServer, "pvp", session)).status, 403);
    }

    const demo = await createRoom(publicServer, "demo", free);
    assert.equal(demo.status, 201);
    const { id } = await demo.json();
    const list = await (await request(publicServer, "/api/partidas", { cookies: [free] })).json();
    assert.deepEqual(list.games.map(game => game.id), [id]);
    assert.equal((await request(publicServer, `/api/partida/${id}/estado`, { cookies: [free] })).status, 200);
    assert.deepEqual(await (await request(publicServer, "/api/partidas", { cookies: [entitled] })).json(), { games: [] });
    assert.equal((await request(publicServer, `/api/partida/${id}/estado`, { cookies: [entitled] })).status, 401);
  });

  await t.test("P1 validates paid hosts, admits verified sponsored guests, and skips PayPal for developers", async t => {
    const port = provider.address().port;
    const credentials = path.join(root, "merchant-token");
    const configuration = path.join(root, "payments.json");
    const preload = path.join(root, "paypal-fixture.cjs");
    fs.writeFileSync(credentials, "sandbox-client:sandbox-secret");
    fs.writeFileSync(configuration, JSON.stringify({
      version: 2, environment: "sandbox",
      merchants: { sandbox: { credentialsFile: credentials } },
      plans: { monthly: { merchant: "sandbox", id: "P-MONTHLY01", intervalUnit: "MONTH", intervalCount: 1, amount: "12.00", currency: "EUR" } },
      subscriptions: { ["supabase:" + firstUser]: { plan: "monthly", id: "I-SUBSCRIPTION1" } },
      developers: { ["supabase:" + developerId]: "dev@example.test" }
    }));
    const requests = path.join(root, "paypal-requests");
    const subscriptionStart = new Date(Date.now() - 1000).toISOString();
    fs.writeFileSync(preload, `
const fs = require("node:fs");
const fetchProvider = globalThis.fetch;
globalThis.fetch = async (target, options) => {
  const url = new URL(target);
  if (url.hostname === "127.0.0.1") return fetchProvider(target, options);
  fs.appendFileSync(${JSON.stringify(requests)}, url.pathname + "\\n");
  if (url.origin !== "https://api-m.sandbox.paypal.com") return new Response(null, { status: 404 });
  if (url.pathname === "/v1/oauth2/token" && options.method === "POST" &&
      options.headers.Authorization === "Basic " + Buffer.from("sandbox-client:sandbox-secret").toString("base64")) {
    return Response.json({ access_token: "mock", expires_in: 60 });
  }
  if (options.headers.Authorization !== "Bearer mock") return new Response(null, { status: 401 });
  const time = new Date(Date.now() - 10).toISOString();
  if (url.pathname === "/v1/billing/subscriptions/I-SUBSCRIPTION1") return Response.json({
    id: "I-SUBSCRIPTION1", plan_id: "P-MONTHLY01", custom_id: "supabase:" + ${JSON.stringify(firstUser)},
    status: "ACTIVE", start_time: ${JSON.stringify(subscriptionStart)}
  });
  if (url.pathname === "/v1/billing/plans/P-MONTHLY01") return Response.json({
    id: "P-MONTHLY01", payment_preferences: { auto_bill_outstanding: false }, billing_cycles: [{ tenure_type: "REGULAR", frequency: { interval_unit: "MONTH", interval_count: 1 },
      pricing_scheme: { fixed_price: { value: "12.00", currency_code: "EUR" } } }]
  });
  if (url.pathname === "/v1/billing/subscriptions/I-SUBSCRIPTION1/transactions") return Response.json({
    transactions: [{ id: "SALE0000001", status: "COMPLETED", time,
      amount_with_breakdown: { gross_amount: { value: "12.00", currency_code: "EUR" } } }]
  });
  return new Response(null, { status: 404 });
};
`);
    users.set("dev@example.test", developerId);
    const makePaymentsServer = async () => {
      const instance = await start(store, path.join(root, "payments-saves"), "/play/midway", "", undefined, {
        PUBLIC_ORIGIN: "https://demo.example.test", MIDWAY_PILOT_LOGIN: "0", MIDWAY_PUBLIC_DEMO_ONLY: "0",
        MIDWAY_PAYMENTS_FILE: configuration,
        MIDWAY_SUPABASE_AUTH_URL: `http://127.0.0.1:${port}/auth/v1`,
        MIDWAY_SUPABASE_PUBLISHABLE_KEY: "test-key", MIDWAY_SESSION_SECRET_FILE: secret
      }, ["--require", preload]);
      t.after(() => instance.stop());
      return instance;
    };
    const paymentsServer = await makePaymentsServer();
    const login = async (email, server = paymentsServer) => {
      assert.equal((await request(server, "/api/access/email/send", { data: { email } })).status, 200);
      const verified = await request(server, "/api/access/email/verify", { data: { email, token: "123456" } });
      assert.equal(verified.status, 200);
      return cookie(verified);
    };
    const eligibility = async (session, server = paymentsServer) => (await request(server, "/api/access", {
      cookies: session ? [session] : []
    })).json();
    assert.deepEqual(await eligibility(), { signedIn: false, modes: [], pilotLogin: false,
      supabaseLogin: true, accountSession: false, publicDemo: false, publicPayments: true, scenarioId });
    const found = await request(paymentsServer, "/api/access?scenarioId=" + scenarioId);
    assert.equal((await found.json()).scenarioId, scenarioId);
    assert.equal((await request(paymentsServer, "/api/access?scenarioId=other-scenario")).status, 404);
    const oldDeveloper = await login("dev@example.test", server);
    const developer = await login("dev@example.test");
    assert.deepEqual((await eligibility(oldDeveloper)).modes, ["demo"]);
    assert.equal((await eligibility(oldDeveloper)).accountEmail, undefined);
    const developerAccess = await eligibility(developer);
    assert.deepEqual(developerAccess.modes, ["demo", "ai", "pvp"]);
    assert.equal(developerAccess.accountEmail, "dev@example.test");
    assert.equal((await createRoom(paymentsServer, "ai", developer)).status, 201);
    assert.equal((await createRoom(paymentsServer, "pvp", developer)).status, 201);
    assert.equal(fs.existsSync(requests), false);
    const free = await login("guest@example.test");
    assert.deepEqual((await eligibility(free)).modes, ["demo"]);
    assert.equal((await createRoom(paymentsServer, "demo", free)).status, 201);
    assert.equal((await createRoom(paymentsServer, "ai", free)).status, 403);
    assert.equal((await createRoom(paymentsServer, "pvp", free)).status, 403);
    assert.equal(fs.existsSync(requests), false);
    const paidSession = await login("host@example.test");
    assert.deepEqual((await eligibility(paidSession)).modes, ["demo", "ai", "pvp"]);
    assert.equal((await createRoom(paymentsServer, "ai", paidSession)).status, 201);
    const created = await createRoom(paymentsServer, "pvp", paidSession);
    assert.equal(created.status, 201);
    const { id } = await created.json();
    const room = "/api/partida/" + id;
    const snapshot = await (await request(paymentsServer, room + "/estado", { cookies: [paidSession] })).json();
    assert.ok(snapshot.invite);
    assert.equal(snapshot.invitationQuota.limit, 3);
    assert.equal(snapshot.invitationQuota.used, 0);
    const join = session => request(paymentsServer, room + "/entrar", {
      data: { invite: snapshot.invite }, cookies: [session]
    });
    assert.equal((await join()).status, 403);
    const [guestJoin, guestRetry] = await Promise.all([join(free), join(free)]);
    assert.equal(guestJoin.status, 200);
    assert.equal(guestRetry.status, 200);
    const guestState = await guestJoin.json();
    assert.equal(guestState.joined, true);
    assert.equal(guestState.invitationQuota, undefined);
    assert.equal((await join(developer)).status, 403);
    const hostState = await (await request(paymentsServer, room + "/estado", { cookies: [paidSession] })).json();
    assert.equal(hostState.invitationQuota.used, 1);
    assert.equal((await action(paymentsServer, room, [paidSession], hostState, { kind: "ready" })).status, 200);
    const started = await action(paymentsServer, room, [free], guestState, { kind: "ready" });
    assert.equal(started.status, 200);
    assert.equal((await started.json()).game.phase, "play");
    const guestGames = await (await request(paymentsServer, "/api/partidas", { cookies: [free] })).json();
    assert.ok(guestGames.games.some(game => game.id === id));
    assert.deepEqual((await eligibility(free)).modes, ["demo"]);

    const second = await createRoom(paymentsServer, "pvp", paidSession);
    assert.equal(second.status, 201);
    const secondRoom = "/api/partida/" + (await second.json()).id;
    const secondState = await (await request(paymentsServer, secondRoom + "/estado", { cookies: [paidSession] })).json();
    const joinSecond = (instance, session) => request(instance, secondRoom + "/entrar", {
      data: { invite: secondState.invite }, cookies: [session]
    });
    const denied = await joinSecond(paymentsServer, free);
    assert.equal(denied.status, 409);
    assert.deepEqual(await denied.json(), { error: "invitation_scenario" });
    assert.equal((await joinSecond(paymentsServer, developer)).status, 200);
    const afterOwnAccess = await (await request(paymentsServer, secondRoom + "/estado", { cookies: [paidSession] })).json();
    assert.equal(afterOwnAccess.invitationQuota.used, 1);
    assert.equal((await request(paymentsServer, "/api/access/email/logout", { cookies: [developer], data: {} })).status, 200);
    assert.deepEqual((await eligibility(developer)).modes, ["demo"]);
    assert.equal((await request(paymentsServer, secondRoom + "/estado", { cookies: [developer] })).status, 403);
    assert.equal(fs.readFileSync(requests, "utf8").trim().split(/\r?\n/).length, 4);

    await paymentsServer.stop();
    const savedRoomFile = path.join(root, "payments-saves", id + ".bin");
    const legacyRoom = v8.deserialize(fs.readFileSync(savedRoomFile));
    delete legacyRoom.guestSponsored;
    fs.writeFileSync(savedRoomFile, v8.serialize(legacyRoom));
    const restarted = await makePaymentsServer();
    assert.equal((await request(restarted, room + "/estado", { cookies: [free] })).status, 200);
    assert.equal((await request(restarted, secondRoom + "/estado", { cookies: [developer] })).status, 403);
    const restored = await (await request(restarted, room + "/estado", { cookies: [paidSession] })).json();
    assert.equal(restored.invitationQuota.used, 1);
    await restarted.stop();
    const changed = JSON.parse(fs.readFileSync(configuration, "utf8"));
    changed.plans.monthly.id = "P-DIFFERENT";
    changed.developers = {};
    fs.writeFileSync(configuration, JSON.stringify(changed));
    const changedServer = await makePaymentsServer();
    assert.deepEqual((await eligibility(paidSession, changedServer)).modes, ["demo"]);
    assert.deepEqual((await eligibility(developer, changedServer)).modes, ["demo"]);
    assert.equal((await request(changedServer, room + "/estado", { cookies: [paidSession] })).status, 403);
    assert.equal((await request(changedServer, room + "/estado", { cookies: [free] })).status, 403);
  });
});

test("Midway resolves unique content IDs, constrains overrides and keeps balance off the browser projection", t => {
  const scenario = loadScenario(library, scenarioId);
  assert.equal(scenario.manifest.id, scenarioId);
  assert.equal(scenario.elements.size, 67);
  assert.equal(Object.keys(scenario.units).length, 26);
  assert.equal(scenario.elements.get("midway-1942.instance.tone-e13a-2"), "ww2-pacific.e13a");
  assert.equal(scenario.deployment.groups.find(group => group.id === "tone-e13a-2").firstLaunchAt, 30);
  const { engine, clientScript } = createSimulation(scenario);
  assert.equal(engine.TYPES.e13a.defense, 0.1);
  assert.equal(engine.TYPES.e13a.fuel, 300);
  assert.deepEqual(engine.MAP, { width: 275, height: 200 });
  assert.match(scenario.artwork.carrier, /^M/i);
  assert.match(scenario.artwork.e13a, /^M/i);
  assert.doesNotMatch(clientScript, /"defense"|tone-e13a-2/);
  assert.doesNotMatch(clientScript, /yorktown-wildcat-1|VF-3|us-naval-air/);

  const copy = fs.mkdtempSync(path.join(os.tmpdir(), "midway-library-"));
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }));
  const directories = ["units", "scenarios"];
  if (fs.existsSync(path.join(library, "assets", "midway"))) directories.push("assets");
  for (const dir of directories) {
    fs.cpSync(path.join(library, dir), path.join(copy, dir), { recursive: true });
  }
  const deploymentFile = path.join(copy, "scenarios/midway-1942/deployment/units.json");
  const deployment = JSON.parse(fs.readFileSync(deploymentFile));
  const rewrite = () => fs.writeFileSync(deploymentFile, JSON.stringify(deployment));
  if (scenario.counters.size) {
    const historical = deployment.groups[0].historical;
    historical.profileId = "us-army-air";
    rewrite();
    assert.equal(loadScenario(copy, scenarioId).counters.get(deployment.groups[0].id).profile.id, "us-army-air");
    historical.profileId = "unknown";
    rewrite();
    assert.throws(() => loadScenario(copy, scenarioId), /Unknown visual profile/);
    delete historical.profileId;
    const typeId = deployment.groups[0].typeId;
    deployment.groups[0].typeId = "jp-naval-air";
    rewrite();
    assert.throws(() => loadScenario(copy, scenarioId), /Unknown unit ID/);
    deployment.groups[0].typeId = typeId;
  }
  deployment.unitOverrides = { "ww2-pacific.e13a": { fuel: 290 } };
  rewrite();
  assert.equal(createSimulation(loadScenario(copy, scenarioId)).engine.TYPES.e13a.fuel, 290);
  assert.equal(loadScenario(library, scenarioId).units["ww2-pacific.e13a"].fuel, 300);
  deployment.unitOverrides["ww2-pacific.e13a"].id = "changed";
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Invalid unit override/);
  delete deployment.unitOverrides;
  deployment.groups[0].id = deployment.surface[0].id;
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Duplicate content ID/);
  deployment.groups[0].id = "different-instance";
  deployment.groups[0].typeId = "ww2-pacific.missing";
  rewrite();
  assert.throws(() => loadScenario(copy, scenarioId), /Unknown unit ID/);
});

test("Midway counters preserve separate Wildcat IDs and assignments through landing and diversion",
  { skip: !fs.existsSync(path.join(library, "units", "visual-profiles.json")) }, () => {
    const scenario = loadScenario(library, scenarioId);
    const { engine } = createSimulation(scenario);
    const game = engine.create({ human: "us", rng: () => 0.5 });
    const first = game.flights["yorktown-wildcat-1"];
    const second = game.flights["yorktown-wildcat-2"];
    const counters = () => projectCounters(scenario, Object.values(game.bases), Object.values(game.flights));
    const before = counters();
    const original = before.get(first.id);
    assert.equal(original.scenarioId, scenarioId);
    assert.equal(original.typeId, before.get(second.id).typeId);
    assert.equal(original.entryId, first.id);
    assert.notEqual(original.instanceId, before.get(second.id).instanceId);
    assert.equal(original.designation, "VF-3");
    assert.equal(original.profile.id, "us-naval-air");
    assert.equal(original.part, undefined);
    assert.equal(before.get(second.id).part, undefined);
    assert.equal(before.get("midway-wildcat-1").affiliation, "us-marine-air");
    assert.equal(before.get("midway-fortress-1").profile.id, "us-army-air");
    assert.equal(before.get("akagi").formation, "CarDiv 1");

    assert.equal(engine.start(game), true);
    assert.ok(engine.order(game, "us", [first.id], { kind: "transfer", target: "hornet" }));
    assert.equal(counters().get(first.id).assignmentId, "yorktown");
    for (let tick = 0; tick < 240 && first.home !== "hornet"; tick++) engine.tick(game);
    assert.deepEqual(counters().get(first.id), { ...original, assignmentId: "hornet" });
    assert.deepEqual(counters().get(second.id), before.get(second.id));

    // Let the engine close a dispersed group after its elements recover at two bases.
    second.state = "air";
    second.elements = ["yorktown", "enterprise"].map(landing => ({
      status: "landed", count: second.count / 2, landing, serviceRemaining: 25, landedAt: game.time,
      ...(engine.draftMissions ? { ammo: engine.fighterAmmo } : {})
    }));
    engine.tick(game);
    const detached = Object.values(game.flights).find(group => group.name.diverted);
    const parts = counters();
    assert.equal(parts.get(second.id).part, undefined);
    assert.equal(parts.get(detached.id).part, undefined);
    assert.equal(parts.get(detached.id).entryId, second.id);
    assert.equal(parts.get(detached.id).originId, "yorktown");
    assert.equal(detached.base, "enterprise");
    assert.equal(parts.get(detached.id).assignmentId, engine.draftMissions ? "yorktown" : "enterprise");
    assert.equal(parts.get(detached.id).profile.id, original.profile.id);
    assert.equal(parts.get(first.id).part, undefined);
  });

test("the IC 004 ZIP's actual binary saves resume with their original seat and a verified account binding",
  { skip: !process.env.MIDWAY_LEGACY_SERVER, timeout: 15000 }, async t => {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "midway-original-saves-"));
    const file = path.join(dataDir, "access.json");
    let server = await start(file, dataDir, "", "", process.env.MIDWAY_LEGACY_SERVER);
    t.after(async () => { await server.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });
    const cases = [];
    for (const mode of ["demo", "ai", "pvp"]) {
      const created = await createRoom(server, mode);
      assert.equal(created.status, 201);
      const { id } = await created.json();
      const api = "/api/partida/" + id;
      const hostSeat = [cookie(created)];
      const { invite } = await (await request(server, api + "/estado", { cookies: hostSeat })).json();
      const players = { us: "legacy-host" };
      let guestSeat;
      if (mode === "pvp") {
        const joined = await request(server, api + "/entrar", { data: { invite } });
        assert.equal(joined.status, 200);
        players.jp = "legacy-guest";
        guestSeat = [cookie(joined)];
      }
      for (const seat of [hostSeat, guestSeat].filter(Boolean)) {
        const snapshot = await (await request(server, api + "/estado", { cookies: seat })).json();
        assert.equal((await action(server, api, seat, snapshot, { kind: "ready" })).status, 200);
      }
      cases.push({ id, api, mode, players, hostSeat, guestSeat });
    }

    await server.stop();
    fs.writeFileSync(file, JSON.stringify({
      schemaVersion: 1,
      accounts: {
        "legacy-host": { enabled: true, subscriptions: { [scenarioId]: paid } },
        "legacy-guest": { enabled: true }
      },
      references: {
        [digest(hostReference)]: { accountId: "legacy-host", expiresAt },
        [digest(guestReference)]: { accountId: "legacy-guest", expiresAt }
      },
      legacyRooms: Object.fromEntries(cases.map(({ id, players }) => [id, players]))
    }));
    const compatible = legacyLibrary(t);
    if (compatible !== library) {
      const saves = cases.map(({ id }) => path.join(dataDir, id + ".bin"));
      const bytes = saves.map(save => fs.readFileSync(save));
      server = await start(file, dataDir);
      const account = await signIn(server, hostReference);
      for (const { api, hostSeat } of cases) {
        const blocked = await request(server, api + "/estado", { cookies: [account, ...hostSeat] });
        assert.equal(blocked.status, 409);
        assert.equal((await blocked.json()).error, "incompatible_room");
      }
      await server.stop();
      for (const [i, save] of saves.entries()) assert.deepEqual(fs.readFileSync(save), bytes[i]);
    }
    server = await start(file, dataDir, "", "", undefined, { LIBRARY_DIR: compatible });
    const host = await signIn(server, hostReference);
    const guest = await signIn(server, guestReference);
    for (const { api, mode, hostSeat, guestSeat } of cases) {
      const resumes = guestSeat ? [[host, hostSeat, "us"], [guest, guestSeat, "jp"]] : [[host, hostSeat, "us"]];
      for (const [account, seat, side] of resumes) {
        const state = await request(server, api + "/estado", { cookies: [account, ...seat] });
        assert.equal(state.status, 200);
        const snapshot = await state.json();
        assert.equal(snapshot.mode, mode);
        assert.equal(snapshot.game.human, side);
        assert.equal(snapshot.game.phase, "play");
      }
    }
  });

test("the extracted IC 004 and the Library-backed pilot agree through the final state from historical starts",
  { skip: !process.env.MIDWAY_LEGACY_SERVER, timeout: 15000 }, t => {
    const original = require(path.join(path.dirname(process.env.MIDWAY_LEGACY_SERVER), "simulation.cjs")).engine;
    const scenario = loadScenario(legacyLibrary(t), scenarioId);
    const pilot = createSimulation(scenario).engine;
    function seededRandom() {
      let seed = 1642;
      const rng = () => {
        rng.draws++;
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      rng.draws = 0;
      return rng;
    }
    function create(engine, options) {
      const game = engine.create({ ...options, rng: seededRandom() });
      game.randomState = 1642;
      assert.equal(game.rng.draws, 0);
      return game;
    }
    function compare({ rng, ...actual }, { rng: referenceRng, ...expected }, label) {
      assert.equal(rng.draws, referenceRng.draws, "Different random draw count in " + label);
      assert.ok(isDeepStrictEqual(actual, expected), "Different state in " + label);
    }
    // IC 004 draws for reversal, a Japanese split, two lane limits and each carrier's radius.
    for (const [mode, human, computerSide, deploymentDraws] of [
      ["demo", "us", "jp", 6], ["demo", "jp", "us", 4], ["ai", "us", "jp", 8], ["ai", "jp", "us", 6], ["pvp", "us", null, 0]
    ]) {
      const label = mode + "/" + human;
      const options = { demo: mode === "demo", human, computerSide };
      const actual = create(pilot, options);
      const reference = create(original, options);
      compare(actual, reference, label + " before deployment");
      assert.equal(pilot.start(actual), true);
      assert.equal(original.start(reference), true);
      assert.equal(actual.rng.draws, 0, label);
      assert.equal(reference.rng.draws, deploymentDraws, label);

      // Only IC 004 randomizes the computer fleet. Give the reference the historical
      // positions and lanes from the scenario and a fresh simulation stream before tick 1.
      if (computerSide) {
        for (const { id, side, start, demo } of scenario.deployment.surface) {
          if (side !== computerSide || !start || (options.demo && !demo)) continue;
          const ship = reference.bases[id];
          ship.pos = original.sectorPoint(side, start.fraction, options.demo ? demo.range : start.range);
          ship.stationLane = start.fraction;
        }
        reference.rng = seededRandom();
      }
      compare(actual, reference, label + " at minute zero");
      for (let tick = 1; tick <= 4 * 430 && actual.phase === "play"; tick++) {
        pilot.tick(actual);
        original.tick(reference);
        compare(actual, reference, label + " at tick " + tick);
      }
      assert.equal(actual.phase, "end", label);
      assert.equal(reference.phase, "end", label);
    }
  });

test("three modes use isolated access rules, and saved seats survive restart and base-path migration", { timeout: 20000 }, async t => {
  const activeScenario = loadScenario(library, scenarioId);
  const { id, version, ruleset, rulesVersion } = activeScenario.manifest;
  const activeIdentity = { id, version, ruleset, rulesVersion };
  const activeDefinition = definitionFor(activeScenario);
  const compatible = legacyLibrary(t);
  const legacyDefinition = definitionFor(loadScenario(compatible, scenarioId));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "midway-access-"));
  const file = path.join(dataDir, "access.json");
  const fixture = {
    schemaVersion: 1,
    accounts: {
      "acct-host": { enabled: true, subscriptions: { [scenarioId]: paid } },
      "acct-free": { enabled: true },
      "acct-guest": { enabled: true, subscriptions: { "another-scenario": paid } }
    },
    references: Object.fromEntries([
      [hostReference, "acct-host"], [freeReference, "acct-free"], [guestReference, "acct-guest"],
      [replacementReference, "acct-host"]
    ].map(([ref, accountId]) => [digest(ref), { accountId, expiresAt }]))
  };
  function saveFixture() {
    fs.writeFileSync(file + ".next", JSON.stringify(fixture), { mode: 0o600 });
    fs.renameSync(file + ".next", file);
  }
  saveFixture();
  let server = await start(file, dataDir);
  t.after(async () => { await server.stop(); fs.rmSync(dataDir, { recursive: true, force: true }); });

  assert.equal((await createRoom(server, "demo")).status, 403);
  assert.equal((await request(server, "/access.json")).status, 404);
  assert.equal((await request(server, "/server/authorization/policy.cjs")).status, 404);
  assert.equal((await request(server, "/api/access/session", { data: { reference: "invalid" } })).status, 403);
  const [host, free, guest] = await Promise.all([hostReference, freeReference, guestReference].map(ref => signIn(server, ref)));
  for (const [account, modes] of [[host, ["demo", "ai", "pvp"]], [free, ["demo"]], [guest, ["demo"]]]) {
    const response = await request(server, "/api/access", { cookies: [account] });
    assert.deepEqual((await response.json()).modes, modes);
  }
  for (const mode of ["ai", "pvp"]) assert.equal((await createRoom(server, mode, free)).status, 403);

  const rooms = {};
  for (const [mode, account] of [["demo", free], ["ai", host], ["pvp", host], ["pvp", host]]) {
    const response = await createRoom(server, mode, account);
    assert.equal(response.status, 201);
    const { id } = await response.json();
    const api = "/api/partida/" + id;
    const hostSeat = [account, cookie(response)];
    const state = await (await request(server, api + "/estado", { cookies: hostSeat })).json();
    assert.deepEqual(state.scenario, activeIdentity);
    assert.deepEqual(state.definition, activeDefinition);
    if (rooms.pvp && mode === "pvp") {
      const wrongRoom = await request(server, api + "/entrar", {
        data: { invite: rooms.pvp.invite }, cookies: [guest]
      });
      assert.equal(wrongRoom.status, 403);
      continue;
    }
    const ready = await action(server, api, hostSeat, state, { kind: "ready" });
    assert.equal(ready.status, 200);
    rooms[mode] = { api, hostSeat, definition: activeDefinition };
    if (mode === "pvp") {
      const invite = state.invite;
      rooms.pvp.invite = invite;
      const join = await request(server, api + "/entrar", { data: { invite }, cookies: [guest] });
      assert.equal(join.status, 200);
      const guestSeat = [guest, cookie(join)];
      const guestState = await join.json();
      if (activeScenario.counters.size) {
        assert.equal(state.game.flights["yorktown-wildcat-1"].counter.designation, "VF-3");
        assert.equal(guestState.game.flights["akagi-zero-1"].counter.designation, "A6M2");
        assert.equal(guestState.game.bases.midway.counter, undefined);
        assert.doesNotMatch(JSON.stringify(guestState.game), /VF-3|yorktown-wildcat|TF 17/);
        assert.doesNotMatch(JSON.stringify(state.game), /akagi-zero|CarDiv 1/);
      }
      const started = await action(server, api, guestSeat, guestState, { kind: "ready" });
      assert.equal(started.status, 200);
      assert.equal((await started.json()).game.phase, "play");
      rooms.pvp.guestSeat = guestSeat;
      assert.equal((await request(server, api + "/entrar", { data: { invite }, cookies: [free] })).status, 403);
    } else {
      assert.equal((await ready.json()).game.phase, "play");
    }
  }

  await server.stop();
  // Create the pre-versioned demo with its own historical definition.
  server = await start(file, dataDir, "", "", undefined, { LIBRARY_DIR: compatible });
  const created = await createRoom(server, "demo", free);
  assert.equal(created.status, 201);
  const { id: legacyId } = await created.json();
  const legacyApi = "/api/partida/" + legacyId;
  const legacySeat = [free, cookie(created)];
  const legacyState = await (await request(server, legacyApi + "/estado", { cookies: legacySeat })).json();
  assert.deepEqual(legacyState.definition, legacyDefinition);
  assert.equal((await action(server, legacyApi, legacySeat, legacyState, { kind: "ready" })).status, 200);
  await server.stop();

  const legacyFile = path.join(dataDir, legacyId + ".bin");
  const legacy = v8.deserialize(fs.readFileSync(legacyFile));
  delete legacy.players;
  delete legacy.scenario;
  delete legacy.definition;
  delete legacy.saveVersion;
  delete legacy.historyVersion;
  fs.writeFileSync(legacyFile, v8.serialize(legacy));
  const catalog = path.join(dataDir, "catalog.json");
  fs.writeFileSync(catalog, JSON.stringify([{ id: scenarioId, launchBase: "./",
    previousLibraries: compatible === library ? [] : [compatible] }]));
  server = await start(file, dataDir, "/play", "/", undefined, { SCENARIO_CATALOG_FILE: catalog });
  const legacyAccess = await request(server, legacyApi + "/migrar", {
    oldPath: true, data: {}, cookies: legacySeat
  });
  assert.equal(legacyAccess.status, 403);
  fixture.legacyRooms = { [legacyId]: { us: "acct-free" } };
  saveFixture();

  const legacyRoom = { api: legacyApi, hostSeat: legacySeat, definition: legacyDefinition };
  for (const { api, hostSeat, guestSeat, definition } of [...Object.values(rooms), legacyRoom]) {
    let active;
    for (const seat of [hostSeat, guestSeat].filter(Boolean)) {
      const migrated = await request(server, api + "/migrar", { oldPath: true, data: {}, cookies: seat });
      assert.equal(migrated.status, 200);
      assert.match(migrated.headers.get("set-cookie"), new RegExp("Path=/play" + api + ";"));
      const resumed = await request(server, api + "/estado", { cookies: [seat[0], cookie(migrated)] });
      assert.equal(resumed.status, 200);
      const snapshot = await resumed.json();
      assert.deepEqual(snapshot.definition, definition);
      assert.equal(snapshot.game.phase, "play");
      assert.equal(snapshot.paused, true);
      if (seat === hostSeat) active = snapshot;
    }
    const resumedHost = await action(server, api, hostSeat, active, { kind: "pause", paused: true });
    assert.equal(resumedHost.status, 200);
    if (guestSeat) {
      assert.equal((await resumedHost.json()).paused, true);
      const guestState = await (await request(server, api + "/estado", { cookies: guestSeat })).json();
      const resumedGuest = await action(server, api, guestSeat, guestState, { kind: "pause", paused: true });
      assert.equal(resumedGuest.status, 200);
      assert.equal((await resumedGuest.json()).paused, false);
    } else {
      assert.equal((await resumedHost.json()).paused, false);
    }
  }

  fixture.references[digest(hostReference)].revoked = true;
  saveFixture();
  const blocked = await request(server, rooms.ai.api + "/estado", { cookies: rooms.ai.hostSeat });
  assert.equal(blocked.status, 403);
  const replacement = await signIn(server, replacementReference);
  assert.equal((await request(server, rooms.ai.api + "/estado", { cookies: [replacement, rooms.ai.hostSeat[1]] })).status, 200);
  assert.equal((await request(server, rooms.pvp.api + "/estado", { cookies: rooms.pvp.guestSeat })).status, 200);
  fixture.accounts["acct-host"].subscriptions[scenarioId] = { status: "revoked" };
  saveFixture();
  assert.equal((await request(server, rooms.pvp.api + "/estado", { cookies: rooms.pvp.guestSeat })).status, 403);
  assert.equal((await request(server, rooms.ai.api + "/estado", { cookies: [replacement, rooms.ai.hostSeat[1]] })).status, 403);
  assert.equal((await request(server, rooms.demo.api + "/estado", { cookies: rooms.demo.hostSeat })).status, 200);
});
