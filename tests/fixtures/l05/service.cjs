"use strict";

const assert = require("node:assert/strict");
const { execFileSync, spawn } = require("node:child_process");
const { createHash, randomBytes, randomInt, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const os = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { inventory } = require("../../../scripts/design-copy-files.cjs");
const { definitionFor } = require("../../../server/room-format.cjs");
const { loadScenario } = require("../../../server/scenario-content.cjs");

const host = "127.0.0.1";
const prefix = "/play/midway";
const definition = process.env.L05_DEFINITION_SHA256 ??
  "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de";
assert.match(definition, /^[a-f0-9]{64}$/, "L05_DEFINITION_SHA256 must be a lowercase SHA-256 digest");
const checkout = path.resolve(__dirname, "../../..");
const secret = () => randomBytes(32).toString("hex");

function directory(name, value = process.env[name]) {
  assert.ok(value && path.isAbsolute(value), name + " must be an absolute path");
  return fs.realpathSync.native(value);
}

function inputs() {
  const temp = directory("TMPDIR", os.tmpdir());
  const runtime = process.env.MIDWAY_RUNTIME_DIR === undefined ? null : directory("MIDWAY_RUNTIME_DIR");
  const source = runtime ? [] : [directory("WEBSITE_DIR"), directory("LIBRARY_DIR")];
  for (const root of [checkout, ...(runtime ? [runtime] : source)]) {
    const relative = path.relative(root, temp);
    assert.ok(path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep),
      "Place scratch outside the installation and sources");
  }
  return { temp, runtime, source };
}

function prepare({ runtime, source }, scratch) {
  if (runtime) {
    // The operator verifies the package against the external digest before running us.
    const before = inventory(runtime);
    const bytes = fs.readFileSync(path.join(runtime, "manifest.json"));
    if (process.env.MIDWAY_RUNTIME_SHA256 !== undefined) {
      assert.equal(createHash("sha256").update(bytes).digest("hex"), process.env.MIDWAY_RUNTIME_SHA256,
        "Unexpected runtime manifest digest");
    }
    const manifest = JSON.parse(bytes);
    assert.equal(manifest.format, "eskivoski.midway.runtime.v1");
    assert.equal(manifest.scenario.definition.sha256, definition, "Unexpected Midway definition");
    const files = Object.fromEntries([...before].filter(([key, hash]) => hash && key !== "manifest.json"));
    assert.deepEqual(files, manifest.files, "Unexpected runtime files or bytes");
    assert.ok(files["Core/server/midway-service.cjs"]);
    return { root: runtime, entry: "midway-service.cjs", check() {
      assert.deepEqual(inventory(runtime), before, "Runtime changed during acceptance");
    } };
  }

  const root = path.join(scratch, "source");
  const [site, library] = source;
  assert.deepEqual(fs.readdirSync(path.join(library, "scenarios")), ["midway-1942"]);
  for (const name of ["server", "engine", "interface/web"]) {
    fs.cpSync(path.join(checkout, name), path.join(root, "Core", name), { recursive: true });
  }
  for (const [source, name] of [[site, "Website"], [library, "Library"]]) {
    const target = path.join(root, name);
    fs.cpSync(source, target, { recursive: true, filter: file => path.basename(file) !== ".git" });
    // Reject links before editing settings or letting the service read the copy.
    inventory(target);
  }
  const scenario = loadScenario(path.join(root, "Library"), "midway-1942");
  assert.equal(definitionFor(scenario).sha256, definition, "Unexpected Midway definition");
  // Match the release builder's settings selection in the disposable copy.
  fs.copyFileSync(path.join(root, "Website/midway-settings.js"), path.join(root, "Website/pilot-settings.js"));
  return { root, entry: "midway-service.cjs" };
}

function certificates(scratch) {
  const cert = path.join(scratch, "cert.pem");
  const key = path.join(scratch, "key.pem");
  execFileSync(process.env.OPENSSL_BIN || "openssl", ["req", "-x509", "-newkey", "rsa:2048",
    "-nodes", "-days", "1", "-subj", "/CN=" + host, "-addext", "subjectAltName=IP:" + host,
    "-out", cert, "-keyout", key], { cwd: scratch, stdio: "ignore", windowsHide: true });
  return { cert: fs.readFileSync(cert), key: fs.readFileSync(key), file: cert };
}

function provider(tls) {
  const key = secret();
  const accounts = new Map(["host", "current-host", "guest", "current-guest", "third"]
    .map(role => [role + "@example.test", randomUUID()]));
  const inbox = new Map();
  const server = https.createServer(tls, async (req, res) => {
    const reply = (status, data = {}) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };
    if (req.method !== "POST" || req.headers.apikey !== key) return reply(403);
    try {
      let body = "";
      for await (const chunk of req) body += chunk;
      const { email, token, type, create_user } = JSON.parse(body);
      if (!accounts.has(email)) return reply(400);
      if (req.url === "/otp" && create_user === true) {
        inbox.set(email, String(randomInt(100000, 1000000)));
        return reply(200);
      }
      if (req.url !== "/verify" || type !== "email" || !inbox.has(email) || inbox.get(email) !== token) {
        return reply(400);
      }
      inbox.delete(email);
      reply(200, { access_token: secret(), expires_in: 3600,
        user: { id: accounts.get(email), email, email_confirmed_at: new Date().toISOString() } });
    } catch { reply(400); }
  });
  const developers = Object.fromEntries(["host@example.test", "current-host@example.test"]
    .map(email => ["supabase:" + accounts.get(email), email]));
  return { key, server, inbox, developers };
}

async function listen(server) {
  server.listen(0, host);
  await once(server, "listening");
  return server.address().port;
}

async function close(server) {
  if (!server?.listening) return;
  const closed = once(server, "close");
  server.close();
  server.closeAllConnections();
  await closed;
}

const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png",
  ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2",
  ".jpg": "image/jpeg"
};

function proxy(tls, config) {
  return https.createServer(tls, (req, res) => {
    const fail = status => { res.writeHead(status); res.end(); };
    if (!config.port || req.headers.host !== new URL(config.origin).host) return fail(400);
    if (req.url.startsWith(prefix + "/")) {
      const headers = { ...req.headers, "x-forwarded-proto": "https", "x-midway-client-ip": req.socket.remoteAddress };
      const upstream = http.request({ host, port: config.port, path: req.url, method: req.method, headers }, response => {
        res.writeHead(response.statusCode, response.headers);
        response.on("error", () => res.destroy()).pipe(res);
      });
      upstream.on("error", () => res.headersSent ? res.destroy() : fail(502));
      req.pipe(upstream);
      return;
    }
    const pathname = req.url.split("?")[0];
    const relative = pathname === "/" ? "index.html" : pathname.slice(1);
    const type = types[path.extname(relative)];
    if (req.method !== "GET" || !type || !config.assets.get(relative) ||
        (relative.includes("/") && !relative.startsWith("assets/"))) return fail(404);
    res.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store" });
    fs.createReadStream(path.join(config.site, relative)).on("error", () => res.destroy()).pipe(res);
  });
}

function environment(scratch, app, config, mail, tls) {
  function write(name, data) {
    const file = path.join(scratch, name);
    fs.writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data), { flag: "wx", mode: 0o600 });
    return file;
  }
  const remote = {};
  for (const flag of ["MIDWAY_REMOTE_ORGANIZATION", "MIDWAY_REMOTE_GROUPING"]) {
    if (process.env[flag] === "1") remote[flag] = "1";
  }
  return {
    ...remote, MIDWAY_V07_REFERENCE_ASSETS: "1", SystemRoot: process.env.SystemRoot, TMP: scratch, TEMP: scratch, TMPDIR: scratch,
    HOST: host, TRUSTED_PROXY_IP: host, PUBLIC_ORIGIN: config.origin, PUBLIC_BASE_PATH: prefix,
    LIBRARY_DIR: path.join(app.root, "Library"), SCENARIO_ID: "midway-1942",
    DATA_DIR: path.join(scratch, "rooms"), MIDWAY_INVITATIONS_DB: path.join(scratch, "profiles.sqlite"),
    MIDWAY_ACCESS_FILE: write("access.json", { schemaVersion: 1, accounts: {}, references: {} }),
    MIDWAY_PAYMENTS_FILE: write("payments.json", { version: 2, environment: "sandbox",
      merchants: {}, plans: {}, subscriptions: {}, developers: mail.developers }),
    MIDWAY_SESSION_SECRET_FILE: write("session", secret()), MIDWAY_SUPABASE_PUBLISHABLE_KEY: mail.key,
    NODE_EXTRA_CA_CERTS: tls.file, MIDWAY_SUPABASE_AUTH_URL: "https://" + host + ":" + mail.server.address().port
  };
}

async function service(run, { prepareSource } = {}) {
  const paths = inputs();
  const scratch = fs.mkdtempSync(path.join(paths.temp, "l05-"));
  const config = {};
  let web, mail, child, app;
  async function stop() {
    config.port = null;
    if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
    const exited = once(child, "close");
    child.kill();
    await exited;
  }
  try {
    app = prepare(paths, scratch);
    const tls = certificates(scratch);
    mail = provider(tls);
    await listen(mail.server);
    web = proxy(tls, config);
    config.origin = "https://" + host + ":" + await listen(web);
    config.site = path.join(app.root, "Website");
    config.assets = inventory(config.site);
    const env = environment(scratch, app, config, mail, tls);
    const entry = path.join(app.root, "Core/server", app.entry);
    if (prepareSource) {
      assert.ok(!paths.runtime, "Rehearsal settings are only for disposable source copies");
      prepareSource({ root: app.root, scratch, env });
    }

    async function boot(fast) {
      // Supply an explicit port for installation entry points that reject PORT=0.
      const probe = http.createServer();
      config.port = await listen(probe);
      await close(probe);
      const args = fast ? ["--require", require.resolve("./clock.cjs"), entry] : [entry];
      child = spawn(process.execPath, args, { env: { ...env, PORT: String(config.port) },
        cwd: app.root, stdio: "ignore", windowsHide: true });
      await once(child, "spawn");
      for (let attempt = 0; attempt < 100; attempt++) {
        assert.equal(child.exitCode, null, "Core exited during startup");
        const response = await fetch("http://" + host + ":" + config.port + prefix + "/api/access",
          { signal: AbortSignal.timeout(2000), redirect: "error" }).catch(() => null);
        if (response) {
          assert.equal(response.status, 200);
          const access = await response.json();
          assert.equal(access.publicPayments, true);
          assert.equal(access.pilotLogin, false);
          assert.equal(access.supabaseLogin, true);
          assert.equal(access.publicDemo, false);
          return;
        }
        await delay(100);
      }
      throw new Error("Core did not become ready");
    }

    await boot(false);
    await run({ origin: config.origin, inbox: mail.inbox, entry: app.entry, blockSave(id) {
      assert.match(id, /^[a-f0-9]{24}$/);
      const blocker = path.join(scratch, "rooms", id + ".bin.tmp");
      fs.mkdirSync(blocker);
      return () => fs.rmdirSync(blocker);
    }, async restart(fast) {
      assert.equal(child.exitCode, null);
      await stop();
      await boot(fast);
    } });
    assert.equal(child.exitCode, null);
  } finally {
    try {
      await stop();
      await Promise.all([close(web), close(mail?.server)]);
      app?.check?.();
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
    }
  }
}

module.exports = { service, definition, prefix };
