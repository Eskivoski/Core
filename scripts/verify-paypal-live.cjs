"use strict";

const { createPayments } = require("../server/authorization/paypal.cjs");

async function main() {
  const config = process.env.MIDWAY_PAYMENTS_FILE;
  if (!config) throw new Error("Set MIDWAY_PAYMENTS_FILE to the private production configuration");
  const payments = createPayments(config, fetch, { checkOnly: true });
  console.log(JSON.stringify(await payments.verifyLiveOffer(), null, 2));
}

main().catch(error => {
  console.error("PayPal Live verification failed:", error.message);
  process.exitCode = 1;
});
