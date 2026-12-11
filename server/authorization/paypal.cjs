"use strict";

const fs = require("node:fs");
const { anniversary } = require("./invitations.cjs");
const { openWelcomePack } = require("./welcome-pack.cjs");
const accountId = /^supabase:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const paypalId = /^[A-Z0-9-]{8,50}$/;
const emailAddress = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const money = /^\d{1,9}(?:\.\d{1,2})?$/;
const origins = new Map([
  ["sandbox", "https://api-m.sandbox.paypal.com"],
  ["live", "https://api-m.paypal.com"]
]);
const intervalLimits = new Map([["DAY", 365], ["WEEK", 52], ["MONTH", 12], ["YEAR", 1]]);
const eligibleStatuses = new Set(["ACTIVE", "SUSPENDED", "CANCELLED", "EXPIRED"]);
const settledStatuses = new Set(["COMPLETED", "PARTIALLY_REFUNDED", "REFUNDED", "REVERSED"]);
const dayMs = 86_400_000;
const recheckMs = 30_000;

function countInMonths(plan) {
  return plan.intervalUnit === "YEAR" ? plan.intervalCount * 12 : plan.intervalCount;
}

function cycleEnd(paidAt, plan) {
  if (plan.intervalUnit === "DAY" || plan.intervalUnit === "WEEK") {
    return paidAt + plan.intervalCount * dayMs * (plan.intervalUnit === "WEEK" ? 7 : 1);
  }

  return anniversary(paidAt, countInMonths(plan));
}

function matchesAmount(amount, plan) {
  return amount?.currency_code === plan.currency && typeof amount.value === "string" &&
    money.test(amount.value) && Number(amount.value) === Number(plan.amount);
}

function createPayments(configPath, fetchPayPal = fetch, { checkOnly = false } = {}) {
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const origin = origins.get(config.environment);
  if (config.version !== 2 || !origin || Object.hasOwn(config, "purchases")) {
    throw new Error("Use Midway PayPal subscriptions configuration version 2");
  }
  const merchants = new Map(Object.entries(config.merchants).map(([name, merchant]) => {
    const credentials = fs.readFileSync(merchant.credentialsFile, "utf8").trim();
    if (!/^[\w-]+:[\w-]+$/.test(credentials)) throw new Error("Invalid PayPal merchant configuration");
    return [name, { origin, credentials: Buffer.from(credentials).toString("base64") }];
  }));
  const plans = new Map(Object.entries(config.plans).map(([name, plan]) => {
    if (!merchants.has(plan.merchant) || !paypalId.test(plan.id ?? "") || !plan.id.startsWith("P-") ||
        (plan.productId !== undefined && !/^PROD-[A-Z0-9]{17}$/.test(plan.productId)) ||
        (plan.totalCycles !== undefined && ![0, 1].includes(plan.totalCycles)) ||
        !Number.isInteger(plan.intervalCount) || plan.intervalCount < 1 ||
        !(plan.intervalCount <= intervalLimits.get(plan.intervalUnit)) ||
        typeof plan.amount !== "string" || !money.test(plan.amount) || Number(plan.amount) <= 0 ||
        !/^[A-Z]{3}$/.test(plan.currency ?? "")) throw new Error("Invalid Midway PayPal plan");
    return [name, plan];
  }));
  const subscriptionIds = new Set();
  const subscriptions = new Map(Object.entries(config.subscriptions).map(([account, subscription]) => {
    if (!accountId.test(account) || !plans.has(subscription.plan) ||
        !paypalId.test(subscription.id ?? "") || !subscription.id.startsWith("I-") ||
        subscriptionIds.has(subscription.id)) throw new Error("Invalid or duplicate Midway PayPal subscription binding");
    subscriptionIds.add(subscription.id);
    return [account, subscription];
  }));
  const developers = new Map(Object.entries(config.developers).map(([id, email]) => {
    if (!accountId.test(id) || typeof email !== "string" || email !== email.trim().toLowerCase() ||
        email.length > 254 || !emailAddress.test(email)) throw new Error("Invalid Midway developer account");
    return [id, email];
  }));
  if (new Set(developers.values()).size !== developers.size) throw new Error("Duplicate Midway developer email");
  const verifiedDevelopers = new Map();
  const checks = new Map();
  if (checkOnly) return { verifyLiveOffer };
  const welcomePack = config.welcomePack && openWelcomePack(config.welcomePack, config.environment, {
    plans, configuredSubscriptions: subscriptions, request, validateSalePlan, subscriptionEntitlement
  });

  async function json(merchant, path, headers, signal, body) {
    const response = await fetchPayPal(merchant.origin + path, {
      method: body ? "POST" : "GET", headers, body, redirect: "error", signal
    });
    if (!response.ok) throw new Error("PayPal request failed");
    return response.json();
  }

  async function accessToken(merchant) {
    if (merchant.token?.expiresAt > Date.now()) return merchant.token.value;
    merchant.pendingToken ??= json(merchant, "/v1/oauth2/token", {
      Authorization: "Basic " + merchant.credentials, "Content-Type": "application/x-www-form-urlencoded"
    }, AbortSignal.timeout(4000), "grant_type=client_credentials").then(token => {
      if (typeof token.access_token !== "string" || !token.access_token ||
          !Number.isSafeInteger(token.expires_in) || token.expires_in < 1) throw new Error("Invalid PayPal token");
      merchant.token = { value: token.access_token, expiresAt: Date.now() + Math.max(0, token.expires_in - 15) * 1000 };
      return merchant.token.value;
    }).finally(() => { delete merchant.pendingToken; });
    return merchant.pendingToken;
  }

  async function request(name, resource, data, requestId) {
    const merchant = merchants.get(name);
    const headers = { Authorization: "Bearer " + await accessToken(merchant) };
    if (data) Object.assign(headers, {
      "Content-Type": "application/json", "PayPal-Request-Id": requestId, Prefer: "return=representation"
    });
    return json(merchant, resource, headers, AbortSignal.timeout(5000), data && JSON.stringify(data));
  }

  function matchingCycle(remotePlan, plan) {
    const cycles = remotePlan?.billing_cycles;
    if (remotePlan?.id !== plan.id || cycles?.length !== 1 ||
        (plan.productId !== undefined && remotePlan.product_id !== plan.productId)) return null;
    const [cycle] = cycles;
    return cycle.tenure_type === "REGULAR" && cycle.frequency?.interval_unit === plan.intervalUnit &&
      cycle.frequency?.interval_count === plan.intervalCount && matchesAmount(cycle.pricing_scheme?.fixed_price, plan) &&
      (plan.totalCycles === undefined || cycle.total_cycles === plan.totalCycles) &&
      Number(remotePlan.payment_preferences?.setup_fee?.value ?? 0) === 0 &&
      remotePlan.payment_preferences?.auto_bill_outstanding === false ? cycle : null;
  }

  async function verifiedPlan(plan) {
    const remote = await request(plan.merchant, "/v1/billing/plans/" + plan.id);
    if (matchingCycle(remote, plan)?.total_cycles !== (plan.totalCycles ?? 0) ||
        (Number(remote?.taxes?.percentage ?? 0) !== 0 && remote.taxes?.inclusive !== true)) {
      throw new Error("The PayPal plan does not match the advertised offer");
    }
    return remote;
  }

  async function validateSalePlan(plan) {
    if ((await verifiedPlan(plan)).status !== "ACTIVE") throw new Error("The PayPal plan is not active");
  }

  async function verifyLiveOffer() {
    const plan = plans.get(config.welcomePack?.plan);
    if (config.environment !== "live" || config.welcomePack?.enabled !== false || !plan) {
      throw new Error("Use a Live payments configuration with a selected plan and Welcome Pack sales closed");
    }
    const remote = await verifiedPlan(plan);
    if (!["CREATED", "ACTIVE", "INACTIVE"].includes(remote.status)) throw new Error("Unknown PayPal plan status");
    return {
      environment: "live", checkoutEnabled: false, planId: plan.id, planStatus: remote.status,
      productId: remote.product_id, amount: plan.amount, currency: plan.currency,
      intervalCount: plan.intervalCount, intervalUnit: plan.intervalUnit, totalCycles: plan.totalCycles ?? 0
    };
  }

  async function subscriptionEntitlement(account, subscription, { includeStatus = false } = {}) {
    const plan = plans.get(subscription.plan);
    const merchant = merchants.get(plan.merchant);
    const headers = { Authorization: "Bearer " + await accessToken(merchant) };
    const signal = AbortSignal.timeout(5000);
    const endpoint = "/v1/billing/subscriptions/" + subscription.id;
    const [remote, remotePlan] = await Promise.all([
      json(merchant, endpoint, headers, signal),
      json(merchant, "/v1/billing/plans/" + plan.id, headers, signal)
    ]);
    const now = Date.now();
    const starts = Date.parse(remote?.start_time);
    if (remote?.id !== subscription.id || remote.custom_id !== account || remote.plan_id !== plan.id ||
        remote.plan_overridden === true || (remote.quantity != null && Number(remote.quantity) !== 1) ||
        !matchingCycle(remotePlan, plan)) return null;
    if (includeStatus && remote.status === "APPROVAL_PENDING") return { state: remote.status };
    if (!eligibleStatuses.has(remote.status) || !Number.isFinite(starts) || starts > now) return null;

    // A settled payment older than a full cycle cannot confer current access.
    const longestDays = plan.intervalUnit === "DAY" ? plan.intervalCount :
      plan.intervalUnit === "WEEK" ? plan.intervalCount * 7 : Math.min(countInMonths(plan) * 31, 366);
    const since = Math.max(starts, now - longestDays * dayMs);
    const range = new URLSearchParams({
      start_time: new Date(since).toISOString(),
      end_time: new Date(now + 1000).toISOString()
    });
    const history = await json(merchant, endpoint + "/transactions?" + range, headers, signal);
    if (!Array.isArray(history?.transactions) || history.total_pages > 1) return null;
    let latestTime = -Infinity;
    let latestPayment;
    for (const payment of history.transactions) {
      const time = Date.parse(payment?.time);
      if (!Number.isFinite(time) || time < since || time > now || !settledStatuses.has(payment?.status)) continue;
      if (time > latestTime || (time === latestTime && payment.status !== "COMPLETED")) {
        latestTime = time;
        latestPayment = payment;
      }
    }
    if (latestPayment?.status !== "COMPLETED" || !paypalId.test(latestPayment.id ?? "") ||
        !matchesAmount(latestPayment.amount_with_breakdown?.gross_amount, plan)) {
      if (!includeStatus) return null;
      // PayPal may report the end of the last cycle before its charge appears in the transactions API.
      if (plan.totalCycles === 1 && remote.status === "EXPIRED" && !latestPayment && cycleEnd(starts, plan) > now) {
        return { state: "AWAITING_PAYMENT" };
      }
      return { state: remote.status };
    }
    return { paidThrough: cycleEnd(latestTime, plan), starts, state: remote.status };
  }

  function developer(id, key) {
    const sessions = verifiedDevelopers.get(id);
    if (!sessions) return false;
    const now = Date.now();
    for (const [session, expiresAt] of sessions) {
      if (expiresAt <= now) sessions.delete(session);
    }
    if (sessions.size === 0) verifiedDevelopers.delete(id);
    // Only host entitlement checks can omit a request session key.
    return key === undefined ? sessions.size > 0 : sessions.has(key);
  }

  function paidAccess(id, scenario) {
    const check = checks.get(id);
    const now = Date.now();
    return check?.entitlement?.paidThrough > now && check.expiresAt > now &&
      (!check.scenarios || check.scenarios.includes(scenario)) ? check.entitlement : null;
  }

  async function refreshSubscription(id, force) {
    const subscription = subscriptions.get(id) ?? welcomePack?.binding(id);
    if (!subscription) return;
    const previous = checks.get(id);
    if (previous?.id === subscription.id) {
      if (previous.pending) {
        if (!force) return previous.pending;
        await previous.pending;
      }
      if (!force && previous.expiresAt > Date.now()) return;
    }
    const check = { id: subscription.id, scenarios: subscription.scenarios, expiresAt: 0 };
    checks.set(id, check);
    check.pending = subscriptionEntitlement(id, subscription).catch(() => null).then(entitlement => {
      check.entitlement = entitlement;
      check.expiresAt = Date.now() + (entitlement?.paidThrough > Date.now() ? recheckMs : 5_000);
    }).finally(() => { delete check.pending; });
    return check.pending;
  }

  return {
    welcomePack,
    recordVerifiedEmail(id, email, expiresAt, key) {
      if (!developers.has(id) || !key) return;
      if (developers.get(id) !== email) {
        verifiedDevelopers.delete(id);
        return;
      }
      developer(id);
      const sessions = verifiedDevelopers.get(id) ?? new Map();
      sessions.set(key, expiresAt);
      verifiedDevelopers.set(id, sessions);
    },
    forgetSession(id, key) {
      verifiedDevelopers.get(id)?.delete(key);
    },
    async refresh(id, key, force = false) {
      if (developer(id, key)) return;
      await refreshSubscription(id, force);
    },
    allows(id, key, scenario) {
      return developer(id, key) || Boolean(paidAccess(id, scenario));
    },
    invitationStart(id, profileCreatedAt, scenario) {
      return developer(id) ? profileCreatedAt : paidAccess(id, scenario)?.starts;
    }
  };

}

module.exports = { createPayments };
