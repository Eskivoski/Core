"use strict";

const fs = require("node:fs");
const { randomUUID } = require("node:crypto");
const { isAbsolute } = require("node:path");
const { anniversary } = require("./invitations.cjs");

const paypalId = /^[A-Z0-9]{1,36}$/;
const quoteLifetime = 2 * 3600_000;
const freshFor = 30_000;

function openWelcomePack(config, environment, request) {
  const { databaseFile, enabled, merchant, merchantId, amount, currency, months, scenarios, seller, returnPage } = config;
  const page = new URL(returnPage);
  if (!isAbsolute(databaseFile) || typeof enabled !== "boolean" ||
      typeof amount !== "string" || !/^\d{1,7}\.\d{2}$/.test(amount) || Number(amount) <= 0 ||
      currency !== "EUR" || !Number.isInteger(months) || months < 1 || months > 12 ||
      !paypalId.test(merchantId ?? "") || !Array.isArray(scenarios) || scenarios.length === 0 ||
      scenarios.some(item => !/^[a-z0-9-]+$/.test(item?.id ?? "") || typeof item.title !== "string" || !item.title.trim()) ||
      new Set(scenarios.map(item => item.id)).size !== scenarios.length ||
      page.username || page.password || page.search || page.hash ||
      (page.protocol !== "https:" && !(environment === "sandbox" && page.protocol === "http:" && page.hostname === "127.0.0.1")) ||
      (enabled && (!seller || ["name", "address", "email"].some(key => typeof seller[key] !== "string" || !seller[key].trim())))) {
    throw new Error("Invalid Welcome Pack configuration");
  }
  const paypalHost = environment === "live" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com";
  const { DatabaseSync } = require("node:sqlite");
  fs.closeSync(fs.openSync(databaseFile, "a", 0o600));
  const db = new DatabaseSync(databaseFile);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS welcome_pack_orders (
      id TEXT PRIMARY KEY NOT NULL, account TEXT NOT NULL, created INTEGER NOT NULL,
      environment TEXT NOT NULL, merchant TEXT NOT NULL, merchant_id TEXT NOT NULL,
      amount TEXT NOT NULL, currency TEXT NOT NULL, months INTEGER NOT NULL, scenarios TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'open', paypal_order TEXT UNIQUE, approval_url TEXT,
      capture TEXT UNIQUE, starts INTEGER, ends INTEGER, checked INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS welcome_pack_pending ON welcome_pack_orders(account) WHERE state = 'open';
    CREATE INDEX IF NOT EXISTS welcome_pack_account ON welcome_pack_orders(account, state, ends);
  `);
  const find = db.prepare("SELECT * FROM welcome_pack_orders WHERE id = ?");
  const findOrder = db.prepare("SELECT * FROM welcome_pack_orders WHERE paypal_order = ? AND account = ?");
  const pending = db.prepare("SELECT * FROM welcome_pack_orders WHERE account = ? AND state = 'open'");
  const reserve = db.prepare(`INSERT OR IGNORE INTO welcome_pack_orders
    (id, account, created, environment, merchant, merchant_id, amount, currency, months, scenarios)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const bind = db.prepare("UPDATE welcome_pack_orders SET paypal_order = ?, approval_url = ? WHERE id = ? AND paypal_order IS NULL AND state = 'open'");
  const drop = db.prepare("UPDATE welcome_pack_orders SET state = 'void' WHERE id = ? AND state = 'open'");
  const settled = db.prepare("SELECT * FROM welcome_pack_orders WHERE account = ? AND state = 'paid' AND ends > ? ORDER BY ends DESC");
  const accept = db.prepare("UPDATE welcome_pack_orders SET state = 'paid', capture = ?, starts = ?, ends = ?, checked = ? WHERE id = ? AND state = 'open'");
  const mark = db.prepare("UPDATE welcome_pack_orders SET state = ?, checked = ? WHERE id = ? AND state = 'paid'");
  const refreshing = new Map();

  function amountMatches(value, row) {
    return value?.currency_code === row.currency && typeof value.value === "string" &&
      /^\d{1,7}(?:\.\d{1,2})?$/.test(value.value) && Number(value.value) === Number(row.amount);
  }

  function paypalOrderPath(row) {
    return "/v2/checkout/orders/" + row.paypal_order;
  }

  async function call(row, resource, body, requestId) {
    if (row.environment !== environment) throw new Error("Welcome Pack PayPal environment changed");
    return request(row.merchant, resource, body, requestId);
  }

  function approvalLink(order) {
    const raw = order.links?.find(link => ["approve", "payer-action"].includes(link.rel))?.href;
    const url = new URL(raw);
    if (url.origin !== paypalHost || url.username || url.password) throw new Error("Invalid PayPal approval link");
    return url.href;
  }

  function captureFrom(order, row) {
    const unit = order.purchase_units?.[0];
    if (order.id !== row.paypal_order || order.intent !== "CAPTURE" || order.purchase_units?.length !== 1 ||
        unit?.reference_id !== row.id || unit.payee?.merchant_id !== row.merchant_id || !amountMatches(unit.amount, row)) {
      throw new Error("PayPal order does not match the stored purchase");
    }
    const captures = unit.payments?.captures ?? [];
    if (captures.length > 1 || (captures.length && (!paypalId.test(captures[0].id) ||
        !amountMatches(captures[0].amount, row)))) throw new Error("Invalid PayPal capture");
    return captures[0];
  }

  function recordCapture(row, capture) {
    const now = Date.now();
    const paidAt = Date.parse(capture.create_time);
    if (!Number.isFinite(paidAt) || paidAt > now + 60_000 || paidAt < row.created - 60_000) {
      throw new Error("Invalid PayPal capture time");
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const last = settled.get(row.account, paidAt);
      const starts = Math.max(last?.ends ?? paidAt, paidAt);
      accept.run(capture.id, starts, anniversary(starts, row.months), now, row.id);
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  }

  async function finish(row) {
    if (row.state === "paid") return { status: "paid", paidThrough: row.ends };
    if (row.state !== "open" || !row.paypal_order) return { status: "unavailable" };
    let order = await call(row, paypalOrderPath(row));
    let capture = captureFrom(order, row);
    if (!capture && order.status === "APPROVED" && enabled) {
      await refresh(row.account);
      await call(row, paypalOrderPath(row) + "/capture", {}, row.id + "-capture");
      order = await call(row, paypalOrderPath(row));
      capture = captureFrom(order, row);
    }
    if (capture?.status === "COMPLETED") {
      recordCapture(row, capture);
      return { status: "paid", paidThrough: find.get(row.id).ends };
    }
    if (order.status === "VOIDED" || ["DECLINED", "FAILED", "REFUNDED", "PARTIALLY_REFUNDED"].includes(capture?.status)) {
      drop.run(row.id);
      return { status: "unavailable" };
    }
    return { status: capture ? "pending" : "approval" };
  }

  async function create(account, expectedOffer) {
    if (!enabled) return { status: "unavailable" };
    if (expectedOffer !== offerKey) return { status: "offer-changed" };
    let row = pending.get(account);
    if (row?.paypal_order) {
      const result = await finish(row);
      if (result.status !== "approval") return result;
      if (stillCurrent(row)) return { status: "approval", approvalUrl: row.approval_url };
      // An old link can only be approved at PayPal. Core will not capture it after voiding the local order.
      drop.run(row.id);
    } else if (row && !stillCurrent(row)) {
      drop.run(row.id);
    }
    reserve.run(randomUUID(), account, Date.now(), environment, merchant, merchantId, amount, currency, months,
      JSON.stringify(scenarios.map(item => item.id)));
    row = pending.get(account);
    if (row.paypal_order) return { status: "approval", approvalUrl: row.approval_url };
    const returnUrl = new URL(page);
    returnUrl.searchParams.set("pack", "complete");
    const cancelUrl = new URL(returnUrl);
    cancelUrl.searchParams.set("pack", "cancel");
    const order = await call(row, "/v2/checkout/orders", {
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: row.id,
        invoice_id: row.id,
        description: "Eskivoski Welcome Pack",
        amount: { currency_code: row.currency, value: row.amount }
      }],
      payment_source: { paypal: { experience_context: {
        shipping_preference: "NO_SHIPPING", user_action: "PAY_NOW",
        return_url: returnUrl.href, cancel_url: cancelUrl.href
      } } }
    }, row.id);
    if (!paypalId.test(order.id)) throw new Error("Invalid PayPal order ID");
    const approvalUrl = approvalLink(order);
    bind.run(order.id, approvalUrl, row.id);
    const saved = find.get(row.id);
    if (saved.state !== "open" || saved.paypal_order !== order.id) throw new Error("Welcome Pack order changed");
    return { status: "approval", approvalUrl: saved.approval_url };
  }

  async function refresh(account) {
    if (!account) return;
    const now = Date.now();
    const stale = settled.all(account, now).filter(row => row.checked <= now - freshFor);
    await Promise.all(stale.map(row => {
      if (!refreshing.has(row.id)) {
        const check = call(row, "/v2/payments/captures/" + row.capture).then(capture => {
          if (capture.id === row.capture && amountMatches(capture.amount, row)) {
            if (capture.status === "COMPLETED") mark.run("paid", Date.now(), row.id);
            if (["REFUNDED", "PARTIALLY_REFUNDED", "DECLINED", "FAILED"].includes(capture.status)) {
              mark.run("revoked", Date.now(), row.id);
            }
          }
        }).catch(() => {}).finally(() => refreshing.delete(row.id));
        refreshing.set(row.id, check);
      }
      return refreshing.get(row.id);
    }));
  }

  const offerKey = JSON.stringify([amount, currency, months, scenarios.map(item => item.id)]);
  function stillCurrent(row) {
    return Date.now() - row.created < quoteLifetime && row.environment === environment &&
      row.merchant === merchant && row.merchant_id === merchantId &&
      JSON.stringify([row.amount, row.currency, row.months, JSON.parse(row.scenarios)]) === offerKey;
  }

  function current(account, scenario, now = Date.now()) {
    return account && settled.all(account, now).find(row => row.starts <= now && row.checked > now - freshFor &&
      (!scenario || JSON.parse(row.scenarios).includes(scenario)));
  }

  return {
    origin: page.origin,
    offer: enabled ? { amount, currency, months, scenarios: scenarios.map(({ id, title }) => ({ id, title })),
      seller: { name: seller.name, address: seller.address, email: seller.email }, key: offerKey } : null,
    create,
    close: () => db.close(),
    refresh,
    current,
    finish(account, orderId) {
      const row = pending.get(account);
      if (!row || (orderId && row.paypal_order !== orderId)) {
      const previous = orderId && findOrder.get(orderId, account);
      return previous?.state === "paid"
        ? { status: "paid", paidThrough: previous.ends } : { status: "unavailable" };
      }
      return finish(row);
    }
  };
}

module.exports = { openWelcomePack };
