"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { test } = require("node:test");
const { createPayments } = require("../server/authorization/paypal.cjs");

test("PayPal access follows completed subscription cycles and survives cancellation through the paid term", async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "midway-paypal-"));
  const file = path.join(root, "payments.json");
  const credentials = path.join(root, "credentials");
  t.after(() => {
    fs.unlinkSync(credentials);
    fs.unlinkSync(file);
    fs.rmdirSync(root);
  });
  const account = "supabase:e49e5801-504e-4d60-bf93-d62b7a0747fe";
  const developer = "supabase:a61a9042-e2b8-4b99-83f3-f0e111a08851";
  const gross = { currency_code: "EUR", value: "12.00" };
  const first = "2024-01-31T12:00:00.000Z";
  const renewed = "2024-02-29T12:00:00.000Z";
  const now = new Date("2024-02-01T12:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now });
  const config = {
    version: 2, environment: "sandbox", merchants: { shop: { credentialsFile: credentials } },
    plans: {
      monthly: { merchant: "shop", id: "P-MONTHLY01", intervalUnit: "MONTH", intervalCount: 1, amount: "12.00", currency: "EUR" },
      quarterly: { merchant: "shop", id: "P-QUARTER01", intervalUnit: "MONTH", intervalCount: 3, amount: "12.00", currency: "EUR" }
    },
    subscriptions: { [account]: { plan: "monthly", id: "I-SUBSCRIPTION1" } },
    developers: { [developer]: "dev@example.test" }
  };
  fs.writeFileSync(credentials, "sandbox-client:sandbox-secret");
  const writeConfig = () => fs.writeFileSync(file, JSON.stringify(config));
  writeConfig();
  const remote = { id: "I-SUBSCRIPTION1", plan_id: "P-MONTHLY01", custom_id: account, status: "APPROVAL_PENDING", start_time: first };
  const sales = [];
  const paths = [];
  let outage = false;
  function sale(id, time, status = "COMPLETED", amount = gross) {
    return { id, time, status, amount_with_breakdown: { gross_amount: amount } };
  }
  async function fixture(target) {
    const url = new URL(target);
    assert.equal(url.origin, "https://api-m.sandbox.paypal.com");
    paths.push(url.pathname);
    if (outage) return new Response(null, { status: 503 });
    if (url.pathname === "/v1/oauth2/token") return Response.json({ access_token: "mock", expires_in: 3600 });
    if (url.pathname === "/v1/billing/subscriptions/" + remote.id) return Response.json(remote);
    if (url.pathname === "/v1/billing/plans/" + remote.plan_id) return Response.json({
      id: remote.plan_id, payment_preferences: { auto_bill_outstanding: false }, billing_cycles: [{ tenure_type: "REGULAR",
        frequency: { interval_unit: "MONTH", interval_count: remote.plan_id === "P-MONTHLY01" ? 1 : 3 },
        pricing_scheme: { fixed_price: gross } }]
    });
    assert.equal(url.pathname, "/v1/billing/subscriptions/" + remote.id + "/transactions");
    return Response.json({ transactions: sales.filter(payment =>
      Date.parse(payment.time) >= Date.parse(url.searchParams.get("start_time")) &&
      Date.parse(payment.time) <= Date.parse(url.searchParams.get("end_time"))) });
  }
  const payments = createPayments(file, fixture);
  const developerExpiry = now.getTime() + 180_000;
  payments.recordVerifiedEmail(developer, "other@example.test", developerExpiry, "unverified-session");
  assert.equal(payments.allows(developer), false);
  payments.recordVerifiedEmail(developer, "dev@example.test", developerExpiry, "verified-session");
  await payments.refresh(developer, "verified-session");
  assert.equal(payments.allows(developer, "verified-session"), true);
  assert.equal(payments.verifiedTestHost(developer), false, "Merchant configurations keep normal P1 checks");
  assert.equal(payments.allows(developer, "unverified-session"), false);
  assert.equal(payments.allows(developer, null), false);
  assert.deepEqual(paths, []);

  await payments.refresh(account);
  assert.equal(payments.allows(account), false);
  remote.status = "ACTIVE";
  t.mock.timers.tick(5001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), false, "activation without payment");
  sales.push(sale("SALE0000001", first));
  t.mock.timers.tick(5001);
  paths.length = 0;
  await Promise.all([payments.refresh(account), payments.refresh(account)]);
  assert.equal(payments.allows(account), true);
  assert.equal(paths.length, 3);
  t.mock.timers.setTime(Date.parse(renewed));
  await payments.refresh(account);
  assert.equal(payments.allows(account), false, "January 31 plus one month ends on February 29");
  sales.push(sale("SALE0000002", renewed));
  t.mock.timers.tick(5001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), true);
  remote.status = "CANCELLED";
  t.mock.timers.tick(30_001);
  await payments.refresh(account);
  assert.equal(payments.allows(account), true, "cancellation preserves the paid period");

  t.mock.timers.setTime(Date.parse("2024-03-29T12:00:00.000Z"));
  await payments.refresh(account);
  assert.equal(payments.allows(account), false);
  config.subscriptions[account].plan = "quarterly";
  remote.plan_id = "P-QUARTER01";
  writeConfig();
  const quarterly = createPayments(file, fixture);
  await quarterly.refresh(account);
  assert.equal(quarterly.allows(account), true);
  for (const [status, amount] of [
    ["REFUNDED", gross], ["PARTIALLY_REFUNDED", gross], ["COMPLETED", { ...gross, value: "11.99" }]
  ]) {
    sales[1] = sale("SALE0000002", renewed, status, amount);
    t.mock.timers.tick(30_001);
    await quarterly.refresh(account);
    assert.equal(quarterly.allows(account), false, status);
  }
  sales[1] = sale("SALE0000002", renewed);
  remote.custom_id = developer;
  t.mock.timers.tick(5001);
  await quarterly.refresh(account);
  assert.equal(quarterly.allows(account), false, "a different UID cannot use this subscription");
  remote.custom_id = account;
  t.mock.timers.tick(5001);
  await quarterly.refresh(account);
  assert.equal(quarterly.allows(account), true);
  outage = true;
  t.mock.timers.tick(30_001);
  await quarterly.refresh(account);
  assert.equal(quarterly.allows(account), false);
  outage = false;
  t.mock.timers.setTime(Date.parse("2024-05-29T12:00:00.000Z"));
  await quarterly.refresh(account);
  assert.equal(quarterly.allows(account), false);
  assert.equal(payments.allows(developer), false);

  config.subscriptions[developer] = config.subscriptions[account];
  writeConfig();
  assert.throws(() => createPayments(file), /duplicate Midway PayPal subscription binding/);
  config.version = 1;
  writeConfig();
  assert.throws(() => createPayments(file), /subscriptions configuration version 2/);
});
