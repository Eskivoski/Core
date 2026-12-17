"use strict";

const fs = require("node:fs");
const { createHash, createHmac, randomBytes, timingSafeEqual } = require("node:crypto");

const name = "eskivoski_player";
const handlePattern = /(?:^|;\s*)eskivoski_player=r\.([a-f0-9]{64})(?:;|$)/;
const uuid = "[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}";
const userId = new RegExp("^" + uuid + "$");
const encodedAddress = "[A-Za-z0-9_-]{1,1360}";
const sessionPattern = new RegExp("(?:^|;\\s*)" + name + "=((" + uuid + ")\\.([0-9]{1,12})" +
  "(?:\\.([0-9a-f]{32})(?:\\.(" + encodedAddress + "))?|\\.e(" + encodedAddress + "))?)\\.([0-9a-f]{64})(?:;|$)");
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const invalid = status => Object.assign(new Error("Supabase authentication failed"), { status });

function createEmailLimiter() {
  const limits = { send: [30, 5, 1], verify: [120, 20, 6] };
  const counts = new Map();
  let resetsAt = 0;

  return (operation, ip, value) => {
    const now = Date.now();
    if (now >= resetsAt) {
      resetsAt = now + 60_000;
      counts.clear();
    }

    const email = typeof value === "string" && value.length <= 254 ? value.trim().toLowerCase() : "";
    const hash = createHash("sha256").update(email).digest("hex");
    const keys = [operation, operation + ":ip:" + ip, operation + ":email:" + hash];
    if (keys.some((key, index) => (counts.get(key) ?? 0) >= limits[operation][index])) return false;
    for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
    return true;
  };
}

function createSupabaseAuth({ url, key, secretFile, cookiePath, secure, emailDomain }) {
  const endpoint = new URL(url);
  if ((endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1")) ||
      endpoint.username || endpoint.password || endpoint.search || endpoint.hash || !key || !secretFile) {
    throw new Error("Invalid Supabase Auth configuration");
  }
  const secret = fs.readFileSync(secretFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error("Use a private 32-byte Supabase session secret");
  const base = endpoint.toString().replace(/\/+$/, "");
  const attributes = "; Path=" + cookiePath + "; HttpOnly; SameSite=Lax" + (secure ? "; Secure" : "");
  const signature = value => createHmac("sha256", Buffer.from(secret, "hex"))
    .update(base + "\n" + value).digest("hex");

  async function post(route, data, timeout = 6000) {
    let response;
    try {
      response = await fetch(base + route, {
        method: "POST", headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(timeout)
      });
    } catch { throw invalid(503); }
    if (response.status === 429) throw invalid(429);
    if (!response.ok) throw invalid(response.status >= 500 ? 503 : 400);
    return response.json().catch(() => { throw invalid(503); });
  }

  function emailOf(value) {
    const email = typeof value === "string" ? value.trim().toLowerCase() : "";
    if (email.length > 254 || !emailPattern.test(email) ||
        (emailDomain && !email.endsWith("@" + emailDomain))) throw invalid(400);
    return email;
  }

  // Renewable P1 sessions use a browser-session handle. Neither provider
  // token goes into a cookie, a room or a log. The handle never outlives
  // its server-side authorization and is replaced on every new sign-in.
  const active = new Map();
  // Signed, non-renewable sessions have no handle to delete on sign-out.
  const revoked = new Map();
  function discard(session) {
    active.delete(session.mac);
    session.refresh = null;
    session.expiresAt = 0;
  }
  function expiryOf(session) {
    if (!userId.test(session?.user?.id ?? "") || !session.user.email_confirmed_at ||
        typeof session.access_token !== "string" || !session.access_token.trim() ||
        !Number.isSafeInteger(session.expires_in) || session.expires_in < 1) throw invalid(503);
    const now = Math.floor(Date.now() / 1000);
    const limit = now + Math.min(3600, session.expires_in);
    const expires = session.expires_at === undefined ? limit : session.expires_at;
    if (!Number.isSafeInteger(expires) || expires <= now) throw invalid(503);
    return Math.min(limit, expires);
  }
  function update(entry, session, expiry) {
    if (typeof session.refresh_token !== "string" || !session.refresh_token.trim()) throw invalid(503);
    entry.refresh = session.refresh_token;
    entry.expiresAt = expiry * 1000;
    entry.renewAt = entry.expiresAt - Math.min(120_000, (entry.expiresAt - Date.now()) / 3);
  }
  function readSession(req) {
    const handle = handlePattern.exec(req.headers.cookie ?? "");
    if (handle) {
      const entry = active.get(signature(handle[1]));
      if (entry && entry.expiresAt <= Date.now()) discard(entry);
      return entry?.refresh ? entry : null;
    }
    const match = sessionPattern.exec(req.headers.cookie ?? "");
    if (!match) return null;
    const [, value, id, expiry, key, developerEmail, publicEmail, mac] = match;
    if (Number(expiry) <= Date.now() / 1000 || revoked.has(mac)) return null;
    const encodedEmail = developerEmail ?? publicEmail;
    return timingSafeEqual(Buffer.from(mac, "hex"), Buffer.from(signature(value), "hex"))
      ? { account: "supabase:" + id, key: key ?? null, mac, expiresAt: Number(expiry) * 1000,
        email: encodedEmail ? Buffer.from(encodedEmail, "base64url").toString("utf8") : null } : null;
  }

  async function rotate(entry, enabled, payments) {
    try {
      const next = await post("/token?grant_type=refresh_token", { refresh_token: entry.refresh }, 3500);
      if (!next?.user?.email_confirmed_at || "supabase:" + next.user.id !== entry.account ||
          emailOf(next.user.email) !== entry.email || !enabled(entry.account)) throw invalid(400);
      // A late reply cannot undo expiry, sign-out or a different login.
      if (!entry.refresh || entry.expiresAt <= Date.now()) return;
      const expiry = expiryOf(next);
      update(entry, next, expiry);
      payments.recordVerifiedEmail(entry.account, entry.email, entry.expiresAt, entry.key);
    } catch (error) {
      // Temporary outages may use only the remaining verified lifetime.
      if (error.status === 429 || error.status === 503) {
        entry.renewAt = Date.now() + 15_000;
        return;
      }
      // An authoritative rejection still withdraws the test grant if
      // the request crossed the local deadline while waiting for Auth.
      discard(entry);
      payments.forgetSession(entry.account, entry.key, true);
    }
  }

  return {
    sweep() {
      for (const entry of active.values()) if (entry.expiresAt <= Date.now()) discard(entry);
      for (const [mac, expiry] of revoked) if (expiry <= Date.now()) revoked.delete(mac);
    },
    async renew(req, enabled, payments) {
      const entry = readSession(req);
      if (!entry?.refresh) return;
      if (!enabled(entry.account)) {
        discard(entry);
        payments.forgetSession(entry.account, entry.key, true);
        return;
      }
      if (Date.now() < entry.renewAt) return;
      entry.pending ??= rotate(entry, enabled, payments).finally(() => { entry.pending = null; });
      await entry.pending;
    },
    forget(req, payments, revokeSigned = false) {
      const entry = readSession(req);
      if (!entry) return;
      if (entry.refresh) discard(entry);
      else if (revokeSigned) revoked.set(entry.mac, entry.expiresAt);
      payments.forgetSession(entry.account, entry.key);
    },
    // No HTTP request or provider token belongs in a persisted room.
    presence(req) {
      const entry = readSession(req);
      if (!entry) return null;
      const { key, mac, expiresAt } = entry;
      return { key, valid: entry.refresh ? now => now < active.get(mac)?.expiresAt :
        now => now < expiresAt && !revoked.has(mac) };
    },
    async send(email) {
      await post("/otp", { email: emailOf(email), create_user: true });
    },
    async verify(email, token, { bindDeveloperSession = false, includeEmail = false } = {}) {
      if (typeof token !== "string" || !/^\d{6,10}$/.test(token)) throw invalid(400);
      const requestedEmail = emailOf(email);
      const session = await post("/verify", { email: requestedEmail, token, type: "email" });
      const expiry = expiryOf(session);
      const maxAge = expiry - Math.floor(Date.now() / 1000);
      const key = bindDeveloperSession ? randomBytes(16).toString("hex") : null;
      const verifiedEmail = typeof session.user.email === "string" &&
        session.user.email.toLowerCase() === requestedEmail ? requestedEmail : null;
      if (bindDeveloperSession && !verifiedEmail) throw invalid(503);
      if (key && session.refresh_token) {
        const handle = randomBytes(32).toString("hex");
        const entry = { account: "supabase:" + session.user.id, email: verifiedEmail, key, mac: signature(handle) };
        update(entry, session, expiry);
        active.set(entry.mac, entry);
        return { cookie: name + "=r." + handle + attributes, account: entry.account,
          verifiedEmail, expiresAt: entry.expiresAt, key };
      }
      const encodedEmail = verifiedEmail && (key || includeEmail)
        ? Buffer.from(verifiedEmail, "utf8").toString("base64url") : null;
      const emailField = !key && encodedEmail ? "e" + encodedEmail : encodedEmail;
      const value = [session.user.id, expiry, key, emailField].filter(Boolean).join(".");
      return { cookie: name + "=" + value + "." + signature(value) + attributes + "; Max-Age=" + maxAge,
        account: "supabase:" + session.user.id, verifiedEmail, expiresAt: expiry * 1000, key };
    },
    account(req) {
      return readSession(req)?.account ?? null;
    },
    sessionKey(req) {
      return readSession(req)?.key ?? null;
    },
    // A view can detect a replaced cookie without learning a session secret,
    // account ID or email. This tag alone never establishes a session.
    viewTag(req) {
      const session = readSession(req);
      return session ? signature("view:" + session.mac).slice(0, 32) : null;
    },
    sessionEmail(req) {
      return readSession(req)?.email ?? null;
    },
    clear() { return name + "=" + attributes + "; Max-Age=0"; }
  };
}

module.exports = { createEmailLimiter, createSupabaseAuth };
