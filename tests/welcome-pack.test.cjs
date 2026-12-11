"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createPayments } = require("../server/authorization/paypal.cjs");

test("a one-time PayPal checkout binds access to the buyer, survives a restart and renews only on purchase", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "eskivoski-pack-"));
  const credentials = path.join(root, "merchant-token");
  fs.writeFileSync(credentials, "sandbox-client:sandbox-secret");
  const file = path.join(root, "pay.json");
  const config = {
    version: 2, environment: "sandbox", merchants: { shop: { credentialsFile: credentials } },
    plans: {}, subscriptions: {}, developers: {},
    welcomePack: { enabled: true, merchant: "shop", merchantId: "MERCHANTID123", amount: "30.00",
      currency: "EUR", months: 6, databaseFile: path.join(root, "pack.sqlite"),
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
  const player = "supabase:e49e5801-504e-4d60-bf93-d62b7a0747fe";
  const other = "supabase:a61a9042-e2b8-4b99-83f3-f0e111a08851";
  const orders = new Map();
  const keys = new Map();
  const captures = new Map();
  let capturesCalled = 0;
  let timeoutAfterCapture = false;
  async function payPal(target, options) {
    const url = new URL(target);
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com");
    const route = url.pathname;
    if (route === "/v1/oauth2/token") return Response.json({ access_token: "mock", expires_in: 3600 });
    assert.equal(options.headers.Authorization, "Bearer mock");
    const requestId = options.headers["PayPal-Request-Id"];
    if (route === "/v2/checkout/orders" && options.method === "POST") {
      const { purchase_units, payment_source } = JSON.parse(options.body);
      assert.equal(purchase_units[0].reference_id, requestId);
      assert.equal(purchase_units[0].amount.value, "30.00");
      assert.match(payment_source.paypal.experience_context.return_url, /^https:\/\/game\.example\.test\/\?pack=complete/);
      const id = keys.get(requestId) ?? "ORDER" + (keys.size + 1);
      if (!keys.has(requestId)) orders.set(id, { id, intent: "CAPTURE", status: "CREATED",
        purchase_units: [{ ...purchase_units[0], payee: { merchant_id: config.welcomePack.merchantId } }],
        links: [{ rel: "payer-action", href: "https://www.sandbox.paypal.com/checkoutnow?token=" + id }] });
      keys.set(requestId, id);
      return Response.json(orders.get(id));
    }
    if (route.startsWith("/v2/payments/captures/")) return Response.json(captures.get(route.split("/").at(-1)));
    const [, id, captureOperation] = route.match(/^\/v2\/checkout\/orders\/(ORDER\d+)(\/capture)?$/);
    const order = orders.get(id);
    if (captureOperation) {
      capturesCalled++;
      assert.equal(requestId, order.purchase_units[0].reference_id + "-capture");
      assert.equal(order.status, "APPROVED");
      const capture = { id: "CAPTURE" + capturesCalled, amount: order.purchase_units[0].amount,
        create_time: new Date().toISOString(), status: "COMPLETED" };
      captures.set(capture.id, capture);
      order.purchase_units[0].payments = { captures: [capture] };
      order.status = "COMPLETED";
      if (timeoutAfterCapture) throw new Error("response lost after capture");
    }
    return Response.json(order);
  }

  let payments = openPayments();
  let pack = payments.welcomePack;
  const offer = pack.offer.key;
  assert.equal((await pack.create(player, "wrong offer")).status, "offer-changed");
  assert.match((await pack.create(player, offer)).approvalUrl, /token=ORDER1$/);
  assert.match((await pack.create(player, offer)).approvalUrl, /token=ORDER1$/);
  assert.equal((await pack.finish(other, "ORDER1")).status, "unavailable");
  assert.equal((await pack.finish(player, "ORDER1")).status, "approval");
  assert.equal(payments.allows(player, null, "midway-1942"), false);
  orders.get("ORDER1").status = "APPROVED";
  orders.get("ORDER1").purchase_units[0].payee.merchant_id = "WRONGMERCHANT";
  await assert.rejects(pack.finish(player, "ORDER1"), /stored purchase/);
  assert.equal(capturesCalled, 0);
  orders.get("ORDER1").purchase_units[0].payee.merchant_id = config.welcomePack.merchantId;
  timeoutAfterCapture = true;
  await assert.rejects(pack.finish(player, "ORDER1"), /response lost/);

  payments = openPayments();
  pack = payments.welcomePack;
  const firstTerm = Date.parse("2026-07-15T12:00:00Z");
  assert.deepEqual(await pack.finish(player, "ORDER1"), { status: "paid", paidThrough: firstTerm });
  assert.deepEqual(await pack.finish(player, "ORDER1"), { status: "paid", paidThrough: firstTerm });
  assert.equal(capturesCalled, 1);
  assert.equal(payments.allows(player, null, "midway-1942"), true);
  assert.equal(payments.allows(other, null, "midway-1942"), false);
  assert.equal(payments.allows(player, null, "another-scenario"), false);

  timeoutAfterCapture = false;
  t.mock.timers.tick(60_000);
  assert.match((await pack.create(player, offer)).approvalUrl, /token=ORDER2$/);
  orders.get("ORDER2").status = "APPROVED";
  assert.deepEqual(await pack.finish(player, "ORDER2"), {
    status: "paid", paidThrough: Date.parse("2027-01-15T12:00:00Z")
  });
  assert.equal(capturesCalled, 2);

  // The renewed period starts at the end of the first period and does not replace it.
  captures.get("CAPTURE1").status = "REFUNDED";
  t.mock.timers.tick(60_000);
  await payments.refresh(player);
  assert.equal(payments.allows(player, null, "midway-1942"), false);
  t.mock.timers.setTime(firstTerm);
  await payments.refresh(player);
  assert.equal(payments.allows(player, null, "midway-1942"), true);
  t.mock.timers.setTime(Date.parse("2027-01-15T12:00:00Z"));
  await payments.refresh(player);
  assert.equal(payments.allows(player, null, "midway-1942"), false);
  assert.equal(capturesCalled, 2, "expiry does not initiate a payment");

  config.welcomePack.enabled = false;
  fs.writeFileSync(file, JSON.stringify(config));
  const closed = openPayments().welcomePack;
  assert.equal(closed.offer, null);
  assert.deepEqual(await closed.create(player, offer), { status: "unavailable" });
});
