"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createPayments } = require("../server/authorization/paypal.cjs");

test("PayPal access expires and is denied for a refund, pending capture, wrong amount or provider outage", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "midway-paypal-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const configuration = path.join(root, "payments.json");
  const credentials = path.join(root, "merchant-token");
  const account = "supabase:e49e5801-504e-4d60-bf93-d62b7a0747fe";
  const developer = "supabase:a61a9042-e2b8-4b99-83f3-f0e111a08851";
  const now = new Date();
  t.mock.timers.enable({ apis: ["Date"], now });
  const expiresAt = now.getTime() + 180_000;
  const config = {
    version: 1, environment: "sandbox",
    merchants: { shop: { id: "MIDWAYMERCHANT", credentialsFile: credentials } },
    purchases: { [account]: { merchant: "shop", orderId: "ORDER0000001", amount: "12.00", currency: "EUR", expiresAt } },
    developers: { [developer]: "dev@example.test" }
  };
  fs.writeFileSync(credentials, "sandbox-client:sandbox-secret");
  fs.writeFileSync(configuration, JSON.stringify(config));
  const paths = [];
  const capture = { id: "CAPTURE0001", status: "COMPLETED", final_capture: true,
    amount: { value: "12.00", currency_code: "EUR" } };
  let outage = false;
  const payments = createPayments(configuration, async target => {
    const url = new URL(target);
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com");
    paths.push(url.pathname);
    if (outage) return new Response(null, { status: 503 });
    if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "mock", expires_in: 3600 });
    if (url.pathname === "/v2/checkout/orders/ORDER0000001") return Response.json({
      id: "ORDER0000001", intent: "CAPTURE", status: "COMPLETED", purchase_units: [
        { payee: { merchant_id: "MIDWAYMERCHANT" }, payments: { captures: [{ id: capture.id }] } }
      ]
    });
    assert.equal(url.pathname, "/v2/payments/captures/CAPTURE0001");
    return Response.json(capture);
  });
  payments.recordVerifiedEmail(developer, "other@example.test", expiresAt);
  assert.equal(payments.allows(developer), false);
  payments.recordVerifiedEmail(developer, "dev@example.test", expiresAt);
  await payments.refresh(developer);
  assert.equal(payments.allows(developer), true);
  assert.deepEqual(paths, []);

  await Promise.all([payments.refresh(account), payments.refresh(account)]);
  assert.equal(payments.allows(account), true);
  assert.equal(paths.length, 3);
  for (const status of ["REFUNDED", "PARTIALLY_REFUNDED", "PENDING"]) {
    capture.status = status;
    t.mock.timers.tick(30_001);
    await payments.refresh(account);
    assert.equal(payments.allows(account), false, status);
  }
  capture.status = "COMPLETED";
  capture.amount.value = "11.99";
  t.mock.timers.tick(5_001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), false);
  capture.amount.value = "12.00";
  t.mock.timers.tick(5_001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), true);
  outage = true;
  t.mock.timers.tick(30_001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), false);
  outage = false;
  t.mock.timers.setTime(expiresAt);
  await payments.refresh(account);
  assert.equal(payments.allows(account), false);
  assert.equal(payments.allows(developer), false);

  config.purchases[developer] = config.purchases[account];
  fs.writeFileSync(configuration, JSON.stringify(config));
  assert.throws(() => createPayments(configuration), /duplicate Midway PayPal order binding/);
});
