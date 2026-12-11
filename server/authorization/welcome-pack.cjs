"use strict";

const fs = require("node:fs");
const { createHash, randomUUID } = require("node:crypto");
const { isAbsolute } = require("node:path");

const subscriptionsPath = "/v1/billing/subscriptions";
const retryWindow = 72 * 3600_000; // PayPal's retention for subscription creation request IDs.

function openWelcomePack(config, environment, {
  plans, configuredSubscriptions, request, validateSalePlan, subscriptionEntitlement
}) {
  const { databaseFile, enabled, plan: planKey, scenarios, seller, returnPage } = config;
  const plan = plans.get(planKey);
  const page = new URL(returnPage);
  if (!plan || !isAbsolute(databaseFile) || typeof enabled !== "boolean" ||
      !Array.isArray(scenarios) || scenarios.length === 0 ||
      scenarios.some(item => !/^[a-z0-9-]+$/.test(item?.id ?? "") || typeof item.title !== "string" || !item.title.trim()) ||
      new Set(scenarios.map(item => item.id)).size !== scenarios.length ||
      page.username || page.password || page.search || page.hash ||
      (page.protocol !== "https:" && !(environment === "sandbox" && page.protocol === "http:" && page.hostname === "127.0.0.1")) ||
      (enabled && (!seller || ["name", "address", "email"].some(key => typeof seller[key] !== "string" || !seller[key].trim())))) {
    throw new Error("Invalid Welcome Pack configuration");
  }
  const paypalHost = environment === "live" ? "https://www.paypal.com" : "https://www.sandbox.paypal.com";
  const scenarioIds = scenarios.map(item => item.id);
  const offerKey = createHash("sha256").update(JSON.stringify([
    environment, plan.merchant, plan.id, plan.amount, plan.currency, plan.intervalCount, plan.intervalUnit,
    plan.totalCycles ?? 0, scenarioIds
  ])).digest("hex");
  const { DatabaseSync } = require("node:sqlite");
  fs.closeSync(fs.openSync(databaseFile, "a", 0o600));
  const db = new DatabaseSync(databaseFile);
  db.exec(`
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS welcome_pack_subscriptions (
      account TEXT NOT NULL, request_id TEXT PRIMARY KEY NOT NULL, created INTEGER NOT NULL,
      environment TEXT NOT NULL, plan TEXT NOT NULL, plan_id TEXT NOT NULL, merchant TEXT NOT NULL,
      scenarios TEXT NOT NULL, return_page TEXT NOT NULL, offer_key TEXT NOT NULL,
      subscription TEXT UNIQUE, approval_url TEXT, current INTEGER NOT NULL DEFAULT 1
    );
    CREATE UNIQUE INDEX IF NOT EXISTS welcome_pack_current
      ON welcome_pack_subscriptions(account) WHERE current = 1;
  `);
  const find = db.prepare("SELECT * FROM welcome_pack_subscriptions WHERE account = ? AND current = 1");
  const reserve = db.prepare(`INSERT OR IGNORE INTO welcome_pack_subscriptions
    (account, request_id, created, environment, plan, plan_id, merchant, scenarios, return_page, offer_key)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const bind = db.prepare(`UPDATE welcome_pack_subscriptions SET subscription = ?, approval_url = ?
    WHERE account = ? AND request_id = ? AND current = 1 AND subscription IS NULL`);
  const retire = db.prepare("UPDATE welcome_pack_subscriptions SET current = 0 WHERE account = ? AND request_id = ?");

  function planFor(row) {
    const stored = plans.get(row.plan);
    if (row.environment !== environment || stored?.id !== row.plan_id || stored.merchant !== row.merchant) {
      throw new Error("Welcome Pack enrollment requires its original PayPal plan and merchant");
    }
    return stored;
  }

  function binding(account) {
    if (!account) return null;
    const row = find.get(account);
    if (!row?.subscription) return null;
    try { planFor(row); } catch { return null; }
    return { id: row.subscription, plan: row.plan, scenarios: JSON.parse(row.scenarios) };
  }

  function approvalLink(remote) {
    const url = new URL(remote.links?.find(link => link.rel === "approve")?.href);
    if (url.origin !== paypalHost || url.username || url.password) throw new Error("Invalid PayPal approval link");
    return url.href;
  }

  async function inspect(account, subscription) {
    const status = await subscriptionEntitlement(account, subscription, { includeStatus: true });
    if (status?.paidThrough > Date.now()) return { status: "paid", paidThrough: status.paidThrough };
    if (status?.state === "APPROVAL_PENDING") return { status: "approval" };
    if (status?.state === "CANCELLED" || status?.state === "EXPIRED") {
      return { status: "ended" };
    }
    return { status: "pending" };
  }

  async function create(account, expectedOffer) {
    if (!enabled) return { status: "unavailable" };
    if (expectedOffer !== offerKey) return { status: "offer-changed" };
    const provisioned = configuredSubscriptions.get(account);
    if (provisioned) {
      const state = await inspect(account, provisioned);
      return state.status === "paid" ? state : { status: "linked" };
    }

    let row = find.get(account);
    if (row?.subscription) {
      const current = binding(account);
      if (!current) return { status: "linked" };
      const state = await inspect(account, current);
      if (state.status === "approval") {
        if (row.offer_key !== offerKey) return { status: "linked" };
        await validateSalePlan(plan);
        return { status: "approval", approvalUrl: row.approval_url };
      }
      if (state.status !== "ended") return state;
      retire.run(account, row.request_id);
    }

    await validateSalePlan(plan);
    reserve.run(account, randomUUID(), Date.now(), environment, planKey, plan.id, plan.merchant,
      JSON.stringify(scenarioIds), page.href, offerKey);
    row = find.get(account);
    if (row.offer_key !== offerKey || Date.now() - row.created >= retryWindow) {
      return { status: "linked" };
    }
    if (row.subscription) return { status: "pending" };
    const returnUrl = new URL(row.return_page);
    returnUrl.searchParams.set("pack", "complete");
    const cancelUrl = new URL(returnUrl);
    cancelUrl.searchParams.set("pack", "cancel");
    const remote = await request(planFor(row).merchant, subscriptionsPath, {
      plan_id: row.plan_id, custom_id: account, quantity: "1",
      application_context: {
        shipping_preference: "NO_SHIPPING", user_action: "SUBSCRIBE_NOW",
        return_url: returnUrl.href, cancel_url: cancelUrl.href
      }
    }, row.request_id);
    if (!/^I-[A-Z0-9-]{6,48}$/.test(remote.id ?? "") ||
        (remote.plan_id != null && remote.plan_id !== row.plan_id) ||
        (remote.custom_id != null && remote.custom_id !== account)) {
      throw new Error("Unexpected PayPal subscription");
    }
    const approvalUrl = approvalLink(remote);
    bind.run(remote.id, approvalUrl, account, row.request_id);
    const saved = find.get(account);
    if (saved?.subscription !== remote.id) throw new Error("Welcome Pack enrollment changed");
    return { status: "approval", approvalUrl: saved.approval_url };
  }

  return {
    origin: page.origin,
    offer: enabled ? { amount: plan.amount, currency: plan.currency, intervalCount: plan.intervalCount,
      intervalUnit: plan.intervalUnit, renewal: plan.totalCycles === 1 ? "manual" : "automatic",
      scenarios: scenarios.map(({ id, title }) => ({ id, title })),
      seller: { name: seller.name, address: seller.address, email: seller.email }, key: offerKey } : null,
    create,
    binding,
    close: () => db.close(),
    finish(account) {
      const subscription = configuredSubscriptions.get(account) ?? binding(account);
      return subscription ? inspect(account, subscription) : { status: "unavailable" };
    }
  };
}

module.exports = { openWelcomePack };
