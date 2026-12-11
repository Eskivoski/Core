"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPayments } = require("../server/authorization/paypal.cjs");

test("the Welcome Pack keeps access for one paid cycle and renews only with a new approval", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "eskivoski-pack-"));
  const credentials = path.join(root, "merchant-token");
  fs.writeFileSync(credentials, "sandbox-client:sandbox-secret");
  const file = path.join(root, "pay.json");
  const player = "supabase:e49e5801-504e-4d60-bf93-d62b7a0747fe";
  const existingPlayer = "supabase:a61a9042-e2b8-4b99-83f3-f0e111a08851";
  const planId = "P-ALREADYCONFIGURED";
  const productId = "PROD-12345678901234567";
  const existingId = "I-ALREADYLINKED";
  const amount = { value: "30.00", currency_code: "EUR" };
  const config = {
    version: 2, environment: "sandbox", merchants: { shop: { credentialsFile: credentials } },
    plans: { current: { merchant: "shop", id: planId, productId, amount: "30.00", currency: "EUR",
      intervalUnit: "MONTH", intervalCount: 6, totalCycles: 1 } },
    subscriptions: { [existingPlayer]: { plan: "current", id: existingId } }, developers: {},
    welcomePack: { enabled: true, plan: "current", databaseFile: path.join(root, "pack.sqlite"),
      scenarios: [{ id: "midway-1942", title: "Midway" }],
      seller: { name: "Test Seller", address: "Test address", email: "seller@example.test" },
      returnPage: "https://game.example.test/" }
  };
  fs.writeFileSync(file, JSON.stringify(config));
  const stores = [];
  function openPayments() {
    const payments = createPayments(file, payPal);
    stores.push(payments.welcomePack);
    return payments;
  }
  t.after(() => {
    for (const store of stores) store.close();
    fs.rmSync(root, { recursive: true, force: true });
  });
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-01-15T12:00:00Z") });
  const subscriptions = new Map();
  const requestIds = new Map();
  const transactions = new Map();
  let loseApprovalResponse = false;
  let realPlanPrice = amount.value;
  let realPlanCycles = 1;
  let realPlanStatus = "ACTIVE";

  function subscription(id, account, status) {
    return { id, custom_id: account, plan_id: planId, status, start_time: new Date().toISOString(),
      links: [{ rel: "approve", href: "https://www.sandbox.paypal.com/webapps/billing/subscriptions?token=" + id }] };
  }
  function completedCharge(id, value = amount) {
    const sales = transactions.get(id) ?? [];
    sales.push({ id: "SALE00000" + (sales.length + 1), time: new Date().toISOString(), status: "COMPLETED",
      amount_with_breakdown: { gross_amount: value } });
    transactions.set(id, sales);
  }
  subscriptions.set(existingId, subscription(existingId, existingPlayer, "ACTIVE"));
  completedCharge(existingId);

  async function payPal(target, options) {
    const url = new URL(target);
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com");
    const route = url.pathname;
    if (route === "/v1/oauth2/token") return Response.json({ access_token: "mock", expires_in: 3600 });
    assert.equal(options.headers.Authorization, "Bearer mock");
    if (route === "/v1/billing/plans/" + planId) return Response.json({
      id: planId, product_id: productId, status: realPlanStatus, payment_preferences: { auto_bill_outstanding: false },
      billing_cycles: [{ tenure_type: "REGULAR", total_cycles: realPlanCycles,
        frequency: { interval_unit: "MONTH", interval_count: 6 },
        pricing_scheme: { fixed_price: { ...amount, value: realPlanPrice } } }]
    });
    if (route === "/v1/billing/subscriptions" && options.method === "POST") {
      const requestId = options.headers["PayPal-Request-Id"];
      const body = JSON.parse(options.body);
      assert.match(requestId, /^[0-9a-f-]{36}$/);
      assert.equal(body.plan_id, planId);
      assert.equal(body.custom_id, player);
      assert.match(body.application_context.return_url, /^https:\/\/game\.example\.test\/\?pack=complete/);
      if (!requestIds.has(requestId)) {
        const id = "I-SUBSCRIPTION" + (requestIds.size + 1);
        subscriptions.set(id, subscription(id, player, "APPROVAL_PENDING"));
        requestIds.set(requestId, id);
      }
      if (loseApprovalResponse) throw new Error("response lost after creation");
      return Response.json(subscriptions.get(requestIds.get(requestId)));
    }
    const [, id, list] = route.match(/^\/v1\/billing\/subscriptions\/([A-Z0-9-]+)(\/transactions)?$/);
    const since = Date.parse(url.searchParams.get("start_time"));
    return list
      ? Response.json({ transactions: (transactions.get(id) ?? []).filter(sale => Date.parse(sale.time) >= since) })
      : Response.json(subscriptions.get(id));
  }

  let payments = openPayments();
  let pack = payments.welcomePack;
  assert.equal(pack.offer.renewal, "manual");
  const offer = pack.offer.key;
  const firstTerm = Date.parse("2026-07-15T12:00:00Z");
  assert.equal((await pack.create(player, "wrong offer")).status, "offer-changed");
  assert.deepEqual(await pack.create(existingPlayer, offer), { status: "paid", paidThrough: firstTerm });
  assert.equal(requestIds.size, 0, "an already linked subscription is reused");
  realPlanPrice = "35.00";
  await assert.rejects(pack.create(player, offer), /advertised offer/);
  assert.equal(requestIds.size, 0, "a price mismatch prevents PayPal checkout");
  realPlanPrice = "30.00";
  realPlanCycles = 0;
  await assert.rejects(pack.create(player, offer), /advertised offer/);
  assert.equal(requestIds.size, 0, "the current offer rejects unlimited billing cycles");
  realPlanCycles = 1;
  realPlanStatus = "CREATED";
  await assert.rejects(pack.create(player, offer), /not active/);
  assert.equal(requestIds.size, 0, "a draft may be checked but cannot open checkout");
  realPlanStatus = "ACTIVE";
  loseApprovalResponse = true;
  await assert.rejects(pack.create(player, offer), /response lost/);

  payments = openPayments();
  pack = payments.welcomePack;
  loseApprovalResponse = false;
  const newId = "I-SUBSCRIPTION1";
  const approval = await pack.create(player, offer);
  assert.match(approval.approvalUrl, /token=I-SUBSCRIPTION1$/);
  assert.deepEqual(await pack.create(player, offer), approval);
  assert.equal(requestIds.size, 1, "retry and restart do not create a duplicate subscription");
  const stranger = "supabase:9ebae56a-0dc9-45d0-beba-f3419b584150";
  assert.equal((await pack.finish(stranger)).status, "unavailable");
  assert.equal((await pack.finish(player)).status, "approval");

  subscriptions.get(newId).status = "ACTIVE";
  await payments.refresh(player);
  assert.equal((await pack.finish(player)).status, "pending");
  assert.equal(payments.allows(player, null, "midway-1942"), false);
  subscriptions.get(newId).status = "EXPIRED";
  assert.equal((await pack.create(player, offer)).status, "pending", "an unconfirmed first charge prevents a duplicate enrollment");
  completedCharge(newId);
  assert.deepEqual(await pack.finish(player), { status: "paid", paidThrough: firstTerm });
  await payments.refresh(player, null, true);
  assert.equal(payments.allows(player, null, "midway-1942"), true);
  assert.equal(payments.allows(player, null, "another-scenario"), false);

  assert.equal((await pack.create(player, offer)).status, "paid", "PayPal expiry preserves the paid period");
  assert.equal(requestIds.size, 1);
  t.mock.timers.setTime(firstTerm);
  assert.equal((await pack.finish(player)).status, "ended");
  await payments.refresh(player);
  assert.equal(payments.allows(player, null, "midway-1942"), false);
  assert.equal(requestIds.size, 1, "expiry does not initiate a new payment");
  assert.match((await pack.create(player, offer)).approvalUrl, /token=I-SUBSCRIPTION2$/);

  config.welcomePack.enabled = false;
  fs.writeFileSync(file, JSON.stringify(config));
  const closed = openPayments().welcomePack;
  assert.equal(closed.offer, null);
  assert.deepEqual(await closed.create(player, offer), { status: "unavailable" });

  config.environment = "live";
  config.welcomePack.databaseFile = path.join(root, "unopened-live-db.sqlite");
  fs.writeFileSync(file, JSON.stringify(config));
  const liveCalls = [];
  const checker = createPayments(file, async (target, options) => {
    const url = new URL(target);
    assert.equal(url.origin, "https://api-m.paypal.com");
    liveCalls.push([options.method, url.pathname]);
    if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "mock", expires_in: 3600 });
    return Response.json({
      id: planId, product_id: productId, status: "CREATED", payment_preferences: { auto_bill_outstanding: false },
      billing_cycles: [{ tenure_type: "REGULAR", total_cycles: 1,
        frequency: { interval_unit: "MONTH", interval_count: 6 }, pricing_scheme: { fixed_price: amount } }]
    });
  }, { checkOnly: true });
  assert.deepEqual(await checker.verifyLiveOffer(), {
    environment: "live", checkoutEnabled: false, planId, planStatus: "CREATED", productId, amount: "30.00",
    currency: "EUR", intervalCount: 6, intervalUnit: "MONTH", totalCycles: 1
  });
  assert.deepEqual(liveCalls, [["POST", "/v1/oauth2/token"], ["GET", "/v1/billing/plans/" + planId]]);
  assert.equal(fs.existsSync(config.welcomePack.databaseFile), false);
});
