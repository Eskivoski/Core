"use strict";

const { createInterface } = require("node:readline");
const { historicalPilot, air } = require("./fixtures/h06/pilot.cjs");

// Reuse the two-seat H06 installation, including the local OTP stub and empty
// payment configuration. Enable organization only in the disposable child.
async function start(t) {
  const pilot = await historicalPilot(t);
  pilot.overrides.MIDWAY_PILOT_ORGANIZATION = "1";
  await pilot.start();
  return pilot;
}

async function manual() {
  const cleanups = [];
  let input;
  try {
    const pilot = await start({ after: cleanup => cleanups.push(cleanup) });
    input = createInterface({ input: process.stdin });
    const close = () => input.close();
    process.once("SIGINT", close);
    process.once("SIGTERM", close);
    input.once("SIGINT", close);
    console.log("Use two temporary profiles at " + pilot.home());
    console.log("Host / RAF: host@example.test, guest / Luftwaffe: one@example.test. Local code 123456.");
    console.log("Type revoke to remove RAF access, disable to revoke the host account or quit to discard all games.");
    for await (const line of input) {
      if (line.trim() === "quit") break;
      if (line.trim() === "revoke") {
        delete pilot.host.subscriptions[air];
        pilot.saveStore();
        console.log("RAF access removed.");
      }
      if (line.trim() === "disable") {
        pilot.host.enabled = false;
        pilot.saveStore();
        console.log("Test host disabled.");
      }
    }
  } finally {
    input?.close();
    for (const cleanup of cleanups) await cleanup();
  }
}

if (require.main === module) manual().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});

module.exports = { start, air };
