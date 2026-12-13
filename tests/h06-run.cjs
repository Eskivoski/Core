"use strict";

const { createInterface } = require("node:readline");
const { historicalPilot } = require("./fixtures/h06/pilot.cjs");

async function run() {
  const cleanups = [];
  let input;
  try {
    const p = await historicalPilot({ after: cleanup => cleanups.push(cleanup) });
    input = createInterface({ input: process.stdin });
    const close = () => input.close();
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
    input.once("SIGINT", close);
    console.log("Use separate profiles and code 123456. Host / RAF: host@example.test, Midway guest / LW: one@example.test");
    console.log("Type restart for a new port with the same saves, or quit to discard all data.");
    console.log(p.home());
    for await (const line of input) {
      if (line.trim() === "quit") break;
      if (line.trim() === "restart") {
        await p.start();
        console.log("Sign in again in a fresh host profile at " + p.home());
      }
    }
  } finally {
    input?.close();
    for (const cleanup of cleanups) await cleanup();
  }
}

run().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
