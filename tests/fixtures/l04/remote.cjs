"use strict";

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const fs = require("node:fs");
const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
if (process.env.M04_LIBRARY_DIR) process.env.LIBRARY_DIR = process.env.M04_LIBRARY_DIR;
const { localServer, midway } = require("../../scenario-fixture.cjs");

const basePath = "/play/midway";
const organization = { MIDWAY_REMOTE_ORGANIZATION: "1" };
const both = { ...organization, MIDWAY_REMOTE_GROUPING: "1" };
const order = ({ epoch, revision }, cmd) => ({ epoch, revision, id: randomUUID(), cmd });

function certificate(root) {
  const key = path.join(root, "proxy.key");
  const cert = path.join(root, "proxy.crt");
  const gitOpenSSL = path.join(process.env.ProgramFiles || "", "Git/usr/bin/openssl.exe");
  const openssl = process.env.OPENSSL_BIN ||
    (process.platform === "win32" && fs.existsSync(gitOpenSSL) ? gitOpenSSL : "openssl");
  execFileSync(openssl, ["req", "-new", "-x509", "-nodes", "-days", "1",
    "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-subj", "/CN=127.0.0.1",
    "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert], { windowsHide: true, stdio: "pipe" });
  return { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
}

async function remote(t, flags = both) {
  const server = await localServer(t, { basePath, payments: true, prepare({ host }) {
    delete host.subscriptions;
    return {};
  } });
  const tls = certificate(server.root);
  const proxy = https.createServer(tls, (req, res) => {
    if (!req.url.startsWith(basePath + "/")) return res.writeHead(404).end();
    const upstream = http.request(server.origin + req.url, {
      method: req.method,
      headers: { ...req.headers, "x-forwarded-proto": "https", "x-midway-client-ip": req.socket.remoteAddress }
    }, response => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    });
    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });
  proxy.listen(0, "127.0.0.1");
  await once(proxy, "listening");
  t.after(() => {
    proxy.close();
    proxy.closeAllConnections();
  });
  const origin = "https://127.0.0.1:" + proxy.address().port;
  async function restart(options = flags) {
    for (const key of Object.keys(server.overrides)) delete server.overrides[key];
    Object.assign(server.overrides, {
      PUBLIC_ORIGIN: origin, TRUSTED_PROXY_IP: "127.0.0.1", NODE_ENV: "production", ...options
    });
    await server.start();
  }
  await restart();

  // Keep the session and invitation in memory. Report only the endpoint and status on failure.
  const controlView = require("node:crypto").randomUUID();
  async function request(endpoint, cookie, body, expected = 200, headers = {}) {
    const req = https.request(origin + basePath + endpoint, {
      method: body === undefined ? "GET" : "POST", ca: tls.cert, signal: AbortSignal.timeout(10000),
      headers: { Origin: origin, "Content-Type": "application/json", "X-Midway": "1", Cookie: cookie ?? "",
        "X-Midway-Control": controlView, "X-Midway-Control-Entry": "1", ...headers }
    });
    const pending = once(req, "response");
    req.end(JSON.stringify(body));
    const [res] = await pending;
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    assert.equal(res.statusCode, expected, endpoint + " returned " + res.statusCode);
    const content = Buffer.concat(chunks).toString();
    return { headers: res.headers, data: res.headers["content-type"].includes("application/json")
      ? JSON.parse(content) : content };
  }
  async function login(name) {
    const email = name + "@example.test";
    await request("/api/access/email/send", null, { email });
    const { headers } = await request("/api/access/email/verify", null, { email, token: "123456" });
    const cookie = headers["set-cookie"][0];
    assert.ok(cookie.includes("Path=" + basePath + "; HttpOnly; SameSite=Lax; Secure"));
    return cookie.split(";")[0];
  }
  async function create(host, mode = "pvp", speed = 0.5) {
    const { data: { id }, headers } = await request("/api/partidas", host,
      { mode, scenarioId: midway, side: "us", speed }, 201);
    const api = "/api/partida/" + id;
    const call = async (endpoint, ...args) => (await request(api + "/" + endpoint, ...args)).data;
    const view = (session, status) => call("estado", session, undefined, status);
    const act = async (session, cmd, status) => call("orden", session, order(await view(session), cmd), status);
    const file = path.join(server.saves, id + ".bin");
    return { id, api, file, call, view, act, seat: headers["set-cookie"][0].split(";")[0],
      bytes: () => fs.readFileSync(file), url: origin + basePath + "/partida/" + id + "?scenarioId=" + midway };
  }
  return { server, restart, request, login, create, origin, controlView };
}

module.exports = { remote, organization, both, order, basePath };
