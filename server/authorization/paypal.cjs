"use strict";

const fs = require("node:fs");

const accountId = /^supabase:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const paypalId = /^[A-Z0-9]{8,40}$/;
const emailAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const origins = new Map([
  ["sandbox", "https://api-m.sandbox.paypal.com"],
  ["live", "https://api-m.paypal.com"]
]);
const recheckMs = 30_000;

function createPayments(configPath, fetchPayPal = fetch) {
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const origin = origins.get(config.environment);
  if (config.version !== 1 || !origin) throw new Error("Invalid Midway payments configuration version or environment");
  const merchants = new Map(Object.entries(config.merchants).map(([name, merchant]) => {
    const credentials = fs.readFileSync(merchant.credentialsFile, "utf8").trim();
    if (!paypalId.test(merchant.id ?? "") || !/^[\w-]+:[\w-]+$/.test(credentials)) {
      throw new Error("Invalid PayPal merchant configuration");
    }
    return [name, { origin, id: merchant.id, credentials: Buffer.from(credentials).toString("base64") }];
  }));
  const orderIds = new Set();
  const purchases = new Map(Object.entries(config.purchases).map(([id, purchase]) => {
    if (!accountId.test(id) || !merchants.has(purchase.merchant) || !paypalId.test(purchase.orderId ?? "") ||
        orderIds.has(purchase.orderId) || typeof purchase.amount !== "string" ||
        !/^\d{1,9}(?:\.\d{1,2})?$/.test(purchase.amount) || Number(purchase.amount) <= 0 ||
        !/^[A-Z]{3}$/.test(purchase.currency ?? "") || !Number.isSafeInteger(purchase.expiresAt)) {
      throw new Error("Invalid or duplicate Midway PayPal order binding");
    }
    orderIds.add(purchase.orderId);
    return [id, purchase];
  }));
  const developers = new Map(Object.entries(config.developers).map(([id, email]) => {
    if (!accountId.test(id) || typeof email !== "string" || email !== email.trim().toLowerCase() ||
        email.length > 254 || !emailAddress.test(email)) throw new Error("Invalid Midway developer account");
    return [id, email];
  }));
  if (new Set(developers.values()).size !== developers.size) throw new Error("Duplicate Midway developer email");
  const verifiedDevelopers = new Map();
  const checks = new Map();

  async function json(merchant, path, headers, signal, body) {
    const response = await fetchPayPal(merchant.origin + path, {
      method: body ? "POST" : "GET", headers, body, redirect: "error", signal
    });
    if (!response.ok) throw new Error("PayPal request failed");
    return response.json();
  }

  async function accessToken(merchant, signal) {
    if (merchant.token?.expiresAt > Date.now()) return merchant.token.value;
    merchant.pendingToken ??= json(merchant, "/v1/oauth2/token", {
      Authorization: "Basic " + merchant.credentials, "Content-Type": "application/x-www-form-urlencoded"
    }, signal, "grant_type=client_credentials").then(token => {
      if (typeof token.access_token !== "string" || !token.access_token ||
          !Number.isSafeInteger(token.expires_in) || token.expires_in < 1) throw new Error("Invalid PayPal token");
      merchant.token = { value: token.access_token, expiresAt: Date.now() + Math.max(0, token.expires_in - 15) * 1000 };
      return merchant.token.value;
    }).finally(() => { delete merchant.pendingToken; });
    return merchant.pendingToken;
  }

  async function paid(purchase) {
    const merchant = merchants.get(purchase.merchant);
    const signal = AbortSignal.timeout(2500);
    const headers = { Authorization: "Bearer " + await accessToken(merchant, signal) };
    const order = await json(merchant, "/v2/checkout/orders/" + purchase.orderId, headers, signal);
    const units = order?.purchase_units;
    if (order?.id !== purchase.orderId || order.intent !== "CAPTURE" || order.status !== "COMPLETED" ||
        !Array.isArray(units) || units.length !== 1) return false;
    const [unit] = units;
    const captures = unit?.payments?.captures;
    if (unit?.payee?.merchant_id !== merchant.id ||
        !Array.isArray(captures) || captures.length !== 1 || !paypalId.test(captures[0]?.id ?? "")) return false;
    const capture = await json(merchant, "/v2/payments/captures/" + captures[0].id, headers, signal);
    const amount = capture?.amount;
    return capture?.id === captures[0].id && capture.status === "COMPLETED" && capture.final_capture === true &&
      amount?.currency_code === purchase.currency && typeof amount.value === "string" &&
      /^\d{1,9}(?:\.\d{1,2})?$/.test(amount.value) && Number(amount.value) === Number(purchase.amount);
  }

  function developer(id) {
    return verifiedDevelopers.get(id) > Date.now();
  }

  return {
    recordVerifiedEmail(id, email, expiresAt) {
      if (!developers.has(id)) return;
      if (developers.get(id) === email) verifiedDevelopers.set(id, expiresAt);
      else verifiedDevelopers.delete(id);
    },
    async refresh(id) {
      const purchase = purchases.get(id);
      if (developer(id) || !purchase || purchase.expiresAt <= Date.now()) return;
      const previous = checks.get(id);
      if (previous?.pending) return previous.pending;
      if (previous?.expiresAt > Date.now()) return;
      const check = { expiresAt: 0 };
      checks.set(id, check);
      check.pending = paid(purchase).catch(() => false).then(approved => {
        check.approved = approved;
        check.expiresAt = Date.now() + (approved ? recheckMs : 5_000);
      }).finally(() => { delete check.pending; });
      return check.pending;
    },
    allows(id) {
      if (developer(id)) return true;
      const check = checks.get(id);
      return purchases.get(id)?.expiresAt > Date.now() && check?.approved === true && check.expiresAt > Date.now();
    }
  };
}

module.exports = { createPayments };
