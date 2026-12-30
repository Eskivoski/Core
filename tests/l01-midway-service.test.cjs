"use strict";

const assert = require("node:assert/strict");
const { spawn, spawnSync } = require("node:child_process");
const { createHash, randomBytes, randomInt, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { library: defaultLibrary, midway } = require("./scenario-fixture.cjs");
const { loadScenario } = require("../server/scenario-content.cjs");
const { assetDirectory } = require("../server/midway-v07-assets.cjs");
const { definitionFor } = require("../server/room-format.cjs");
const files = require("../scripts/midway-runtime-files.json");

const prefix = "/play/midway";
const library = process.env.M04_LIBRARY_DIR || defaultLibrary;
const definition = definitionFor(loadScenario(library, midway)).sha256;
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value), { mode: 0o600 });

function snapshot(root) {
  const result = {};
  for (const relative of fs.readdirSync(root, { recursive: true })) {
    const file = path.join(root, relative);
    result[relative] = fs.statSync(file).isDirectory() ? null :
      createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  }
  return result;
}

function install(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "l01-"));
  const runtime = path.join(root, "runtime");
  const privateDir = path.join(root, "private");
  const entry = path.join(runtime, "Core/server/midway-service.cjs");
  const users = { "host@example.test": randomUUID(), "guest@example.test": randomUUID() };
  const hostId = "supabase:" + users["host@example.test"];
  const env = {
    HOST: "127.0.0.1", PORT: "0", PUBLIC_ORIGIN: "https://games.example.test",
    PUBLIC_BASE_PATH: prefix, TRUSTED_PROXY_IP: "127.0.0.1",
    DATA_DIR: path.join(privateDir, "rooms"),
    MIDWAY_ACCESS_FILE: path.join(privateDir, "access.json"),
    MIDWAY_SESSION_SECRET_FILE: path.join(privateDir, "session.key"),
    MIDWAY_PAYMENTS_FILE: path.join(privateDir, "p1.json"),
    MIDWAY_SUPABASE_AUTH_URL: "https://identity.example.test/auth/v1",
    MIDWAY_SUPABASE_PUBLISHABLE_KEY: "local"
  };
  let child;
  async function stop() {
    if (child?.exitCode === null && child.signalCode === null) {
      const closed = once(child, "close");
      child.kill();
      await closed;
    }
  }
  t.after(async () => {
    await stop();
    fs.rmSync(root, { force: true, recursive: true, maxRetries: 5 });
  });

  function copy(source, component, name) {
    const file = path.join(runtime, component, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.copyFileSync(path.join(source, name), file);
  }
  assert.deepEqual(files, [...new Set(files)].sort());
  assert.deepEqual(files.filter(file => file.startsWith("scripts/")), ["scripts/validate-midway-v07-profiles.cjs"]);
  for (const name of files) {
    if (name !== "scripts/validate-midway-v07-profiles.cjs") {
      assert.match(name, /^(engine\/modules\/aeronaval|interface\/web(?:\/v07)?|server(?:\/(?:authorization|adapters\/midway-1942|rooms))?)\/[\w-]+\.\w+$/);
    }
    assert.doesNotMatch(name, /pilot|lifecycle|capabilities/);
    copy(path.join(__dirname, ".."), "Core", name);
  }
  const { units } = loadScenario(library, midway);
  const assets = new Set(["units/visual-profiles.json", "units/naval/silhouettes/carrier.svg"]);
  for (const file of fs.globSync("units/*/*.json", { cwd: library })) {
    const unit = JSON.parse(fs.readFileSync(path.join(library, file)));
    if (Object.hasOwn(units, unit.id)) {
      assets.add(file);
      assets.add(unit.silhouette);
    }
  }
  for (const file of ["scenario.json", "map.json", "objectives.json", "deployment/units.json", "deployment/balance.json"]) {
    assets.add("scenarios/" + midway + "/" + file);
  }
  const colors = "scenarios/" + midway + "/colors.json";
  if (fs.existsSync(path.join(library, colors))) assets.add(colors);
  for (const name of assets) copy(library, "Library", name);

  fs.mkdirSync(privateDir, { mode: 0o700 });
  const store = { schemaVersion: 1, accounts: {}, references: {} };
  const payments = { version: 2, environment: "sandbox", merchants: {}, plans: {}, subscriptions: {},
    developers: { [hostId]: "host@example.test" } };
  write(env.MIDWAY_ACCESS_FILE, store);
  write(env.MIDWAY_PAYMENTS_FILE, payments);
  fs.writeFileSync(env.MIDWAY_SESSION_SECRET_FILE, randomBytes(32).toString("hex"), { mode: 0o600 });

  async function start() {
    child = spawn(process.execPath, [entry], { env, cwd: root, windowsHide: true });
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Service did not listen")), 8000);
      let output = "";
      child.stderr.on("data", chunk => { output += chunk; });
      child.once("error", reject);
      child.once("exit", () => { clearTimeout(timeout); reject(new Error(output)); });
      child.stdout.on("data", chunk => {
        output += chunk;
        const match = /listening at (http:\/\/127\.0\.0\.1:\d+)\r?\n/.exec(output);
        if (match) { clearTimeout(timeout); resolve(match[1]); }
      });
    });
  }
  return { root, runtime, privateDir, entry, env, users, hostId, store, payments, start, stop };
}

test("L01 boots only the inventory and Midway data, serving the lobby and enforcing P1 across restart", async t => {
  const p = install(t);
  const before = snapshot(p.runtime);
  const code = String(randomInt(100000, 1000000));
  const auth = http.createServer(async (req, res) => {
    let source = "";
    for await (const chunk of req) source += chunk;
    const { email, token } = JSON.parse(source);
    if (req.url !== "/verify" || token !== code || !p.users[email]) return res.writeHead(400).end();
    res.end(JSON.stringify({ access_token: "mock", expires_in: 3600,
      user: { id: p.users[email], email, email_confirmed_at: new Date().toISOString() } }));
  });
  auth.listen(0, "127.0.0.1");
  await once(auth, "listening");
  t.after(() => auth.close());
  p.env.MIDWAY_SUPABASE_AUTH_URL = "http://127.0.0.1:" + auth.address().port;
  let origin = await p.start();
  async function request(route, status, cookie = "", body, headers = {}) {
    const result = await fetch(origin + prefix + route, {
      method: body ? "POST" : "GET", signal: AbortSignal.timeout(4000), redirect: "manual",
      headers: { Origin: p.env.PUBLIC_ORIGIN, "X-Midway": "1", "Content-Type": "application/json",
        "X-Midway-Client-IP": "192.0.2.1", Cookie: cookie, ...headers },
      body: JSON.stringify(body)
    });
    assert.equal(result.status, status, route + " returned " + result.status);
    return result;
  }
  async function login(email) {
    const response = await request("/api/access/email/verify", 200, "", { email, token: code });
    const cookie = response.headers.get("set-cookie");
    assert.ok(cookie.includes("Path=" + prefix + "; HttpOnly; SameSite=Lax; Secure"));
    return cookie.split(";")[0];
  }
  assert.equal((await fetch(origin + "/")).status, 404);
  assert.equal((await request("", 308)).headers.get("location"), prefix + "/");
  const html = await (await request("/?scenarioId=midway-1942", 200)).text();
  const assets = [...html.matchAll(/(?:src|href)="\/play\/midway(\/[^"]+\.(?:js|ico))"/g)];
  assert.deepEqual(assets.map(([, url]) => url), [
    "/favicon.ico", "/midway-configuration.js", "/text.js", "/room-transport.js",
    "/flight-operations.js", "/aeronaval-engine.js", "/engine.js", "/v07/session.js"
  ]);
  for (const retired of ["/game.js", "/interface.js", "/unit-art.js"]) await request(retired, 404);
  await request("/midway-v07-assets/manifest.json", 404);
  for (const [, route] of assets) {
    const source = await (await request(route, 200)).arrayBuffer();
    assert.ok(source.byteLength);
    if (route === "/midway-configuration.js") {
      const config = Buffer.from(source).toString();
      assert.ok(config.includes(definition));
      assert.ok(config.includes(JSON.stringify({ [midway]: prefix })));
    }
  }
  await request("/web/", 404);
  await request("/?scenarioId=t05a-circuit", 404);
  await request("/api/access/session", 404, "", {});
  const anonymous = await (await request("/api/access", 200)).json();
  assert.deepEqual(anonymous, { signedIn: false, modes: [], pilotLogin: false, supabaseLogin: true,
    accountSession: false, publicDemo: false, publicPayments: true, savedRoomSwitch: true, scenarioId: midway });
  const game = { mode: "pvp", side: "us", speed: 1 };
  await request("/api/partidas", 403, "", game);
  const guest = await login("guest@example.test");
  await request("/api/partidas", 403, guest, game);
  const host = await login("host@example.test");
  const access = await request("/api/access", 200, host);
  assert.ok((await access.json()).modes.includes("pvp"));
  const view = access.headers.get("x-midway-view");
  assert.ok(view);
  await request("/api/access/view", 401, guest, undefined, { "X-Midway-View": view });
  await request("/api/partidas", 403, host, game, { Origin: "https://other.example.test" });
  const { id } = await (await request("/api/partidas", 201, host, game)).json();
  assert.ok(fs.existsSync(path.join(p.env.DATA_DIR, id + ".bin")));
  assert.ok(fs.existsSync(path.join(p.env.DATA_DIR, "profiles-and-invitations.sqlite")));
  p.store.accounts[p.hostId] = { enabled: false };
  write(p.env.MIDWAY_ACCESS_FILE, p.store);
  await request("/api/partidas", 401, host);
  delete p.store.accounts[p.hostId];
  write(p.env.MIDWAY_ACCESS_FILE, p.store);
  await p.stop();
  p.env.LIBRARY_DIR = path.join(p.runtime, "Library");
  origin = await p.start();
  assert.deepEqual((await (await request("/api/access", 200, host)).json()).modes, ["demo"]);
  const renewed = await login("host@example.test");
  const { games } = await (await request("/api/partidas", 200, renewed)).json();
  assert.deepEqual(games.map(game => game.id), [id]);
  // The stub issues signed sessions without refresh tokens. Signing out
  // invalidates this exact link even when another host login is still live.
  const api = "/api/partida/" + id;
  const tag = (await request("/api/access", 200, renewed)).headers.get("x-midway-view");
  const { token } = await (await request(api + "/link", 200, renewed, { scenarioId: midway },
    { "X-Midway-View": tag })).json();
  assert.ok(/^[a-f0-9]{64}$/.test(token));
  await login("host@example.test");
  await request("/api/access/email/logout", 200, renewed, {});
  await request(api + "/entrar", 403, guest, { invite: token });
  await request(api + "/link", 401, renewed, { scenarioId: midway }, { "X-Midway-View": tag });
  await p.stop();
  const database = path.join(p.env.DATA_DIR, "profiles-and-invitations.sqlite");
  p.env.MIDWAY_INVITATIONS_DB = path.join(p.privateDir, "profiles.sqlite");
  fs.renameSync(database, p.env.MIDWAY_INVITATIONS_DB);
  origin = await p.start();
  await login("guest@example.test");
  await p.stop();
  assert.ok(!fs.existsSync(database));
  assert.deepEqual(snapshot(p.runtime), before);
});

test("the installed HTTPS service exposes the verified reference assets only after public opt-in",
  { skip: !process.env.M07_CHECK_ASSETS }, async t => {
    const p = install(t);
    const media = path.join(p.runtime, "Library", assetDirectory);
    fs.cpSync(path.join(library, assetDirectory), media, { recursive: true });
    const before = snapshot(p.runtime);
    const read = file => fs.readFileSync(path.join(media, file));
    const manifest = read("manifest.json");
    const assetRoute = "/midway-v07-assets/";
    let origin = await p.start();
    const request = (route, options) => fetch(origin + prefix + route,
      { signal: AbortSignal.timeout(5000), ...options });
    assert.equal((await request(assetRoute + "manifest.json")).status, 404);
    assert.match(await (await request("/")).text(), /data-media="false"/);
    await p.stop();

    p.env.MIDWAY_V07_PUBLIC_ASSETS = "1";
    origin = await p.start();
    const response = await request(assetRoute + "manifest.json");
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-cache");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.match(response.headers.get("content-security-policy"), /^default-src 'none'/);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), manifest);
    assert.match(await (await request("/")).text(), /data-media="true"/);
    const { files } = JSON.parse(manifest);
    for (const [file, { href, type, sha256 }] of Object.entries(files)) {
      const asset = await request(assetRoute + href);
      assert.equal(asset.status, 200, file);
      assert.equal(asset.headers.get("content-type"), type, file);
      assert.equal(asset.headers.get("etag"), '"' + sha256 + '"', file);
      assert.deepEqual(Buffer.from(await asset.arrayBuffer()), read(file), file);
    }
    assert.equal((await request(assetRoute + "manifest.json", { method: "POST" })).status, 404);
    assert.equal((await request(assetRoute + "manifest.json?scenarioId=other")).status, 404);
    assert.equal((await request(assetRoute + "detection.wav")).status, 404);
    assert.equal((await fetch(origin + assetRoute + "manifest.json")).status, 404);
    await p.stop();
    assert.deepEqual(snapshot(p.runtime), before);
  });

test("L01 rejects unsafe routes, local modes and invalid private inputs before writing anything", t => {
  const p = install(t);
  const { env, runtime, privateDir } = p;
  const privateFile = path.join(privateDir, "invalid.json");
  function reject(change, diagnostic, entry = p.entry) {
    const before = snapshot(p.root);
    const result = spawnSync(process.execPath, [entry], { cwd: p.root, env: { ...env, ...change },
      windowsHide: true, timeout: 5000, encoding: "utf8" });
    const label = Object.keys(change).join(", ");
    assert.ifError(result.error);
    assert.equal(result.status, 1, label);
    assert.ok(result.stderr.includes(diagnostic ?? label), label + " failed for the wrong reason");
    assert.ok(!result.stderr.includes("invalid-private-content"));
    assert.ok(!result.stdout.includes("listening"), label);
    assert.deepEqual(snapshot(p.root), before, label);
  }
  reject({ MIDWAY_V07_REFERENCE_ASSETS: "1" }, "Reference assets require loopback");
  const publicMedia = { MIDWAY_V07_PUBLIC_ASSETS: "1" };
  reject(publicMedia, "Public reference assets require the installed HTTPS service",
    path.join(runtime, "Core/server/server.cjs"));
  reject({ ...publicMedia, PUBLIC_ORIGIN: "http://127.0.0.1" }, "PUBLIC_ORIGIN");
  reject({ ...publicMedia, HOST: "0.0.0.0" }, "HOST");
  reject({ ...publicMedia, TRUSTED_PROXY_IP: "" }, "TRUSTED_PROXY_IP");
  reject({ ...publicMedia, MIDWAY_V07_REFERENCE_ASSETS: "1" }, "Reference assets require loopback");
  for (const [name, values] of Object.entries({
    PUBLIC_ORIGIN: ["", "http://example.test", "https://example.test/path", "https://user@example.test"],
    PUBLIC_BASE_PATH: ["", "/other", prefix + "/"],
    HOST: ["0.0.0.0"], PORT: ["", "-1", "65536"],
    TRUSTED_PROXY_IP: ["", "192.0.2.1"],
    SCENARIO_ID: ["t05a-circuit"], SCENARIO_CATALOG_FILE: [privateFile], PREVIOUS_BASE_PATHS: ["/old"],
    HISTORICAL_PILOT_PLAYERS_FILE: [privateFile], CIRCUIT_PILOT_PLAYERS_FILE: [privateFile],
    MIDWAY_WEBSITE_PREVIEW_DIR: [runtime], MIDWAY_PILOT_LOGIN: ["1"], MIDWAY_PUBLIC_DEMO_ONLY: ["1"],
    MIDWAY_PILOT_ORGANIZATION: ["1"], MIDWAY_PILOT_GROUPING: ["1"],
    MIDWAY_V07_RULES: ["true", "2", "01"],
    MIDWAY_SUPABASE_AUTH_URL: ["", "http://example.test", "https://example.test/?bad"],
    MIDWAY_SUPABASE_PUBLISHABLE_KEY: ["", " "],
    LIBRARY_DIR: [library, "Library"], DATA_DIR: ["", "relative", p.root, path.join(runtime, "new", "rooms")],
    MIDWAY_INVITATIONS_DB: ["relative", env.MIDWAY_ACCESS_FILE, path.join(runtime, "Website", "db"),
      path.join(privateDir, "missing", "db")],
    MIDWAY_ACCESS_FILE: ["", privateDir, path.join(runtime, "access.json")],
    MIDWAY_PAYMENTS_FILE: ["", "relative", path.join(runtime, "p1.json")],
    MIDWAY_SESSION_SECRET_FILE: ["", path.join(runtime, "Core", "server", "server.cjs")]
  })) for (const value of values) reject({ [name]: value });
  reject({ MIDWAY_INVITATIONS_LIMIT: "-1" });
  reject({ MIDWAY_INVITATIONS_DB: path.join(env.DATA_DIR, "a".repeat(24) + ".bin") }, "DATA_DIR");
  write(privateFile, { ...p.store, references: { local: {} } });
  reject({ MIDWAY_ACCESS_FILE: privateFile });
  write(privateFile, { ...p.payments, merchants: { test: { credentialsFile: path.join(runtime, "file") } } });
  reject({ MIDWAY_PAYMENTS_FILE: privateFile }, "credentialsFile");
  write(privateFile, { ...p.payments, version: 1 });
  reject({ MIDWAY_PAYMENTS_FILE: privateFile }, "version 2");
  reject({ MIDWAY_SESSION_SECRET_FILE: privateFile }, "32-byte");
  fs.writeFileSync(privateFile, "invalid-private-content");
  reject({ MIDWAY_PAYMENTS_FILE: privateFile });
  reject({ MIDWAY_INVITATIONS_DB: privateFile });
  const link = path.join(privateDir, "alias");
  fs.symlinkSync(runtime, link, "junction");
  reject({ DATA_DIR: path.join(link, "new", "rooms") });
  reject({ MIDWAY_INVITATIONS_DB: path.join(link, "db.sqlite") });
  fs.mkdirSync(env.DATA_DIR);
  fs.symlinkSync(runtime, path.join(env.DATA_DIR, "b".repeat(24) + ".bin.tmp"), "junction");
  reject({ DATA_DIR: env.DATA_DIR });
});
