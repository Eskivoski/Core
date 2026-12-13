"use strict";

const { createInterface } = require("node:readline");
const { pilot } = require("./fixtures/t07/pilot.cjs");

async function run() {
  const cleanups = [];
  let input;
  try {
    const server = await pilot({ after: cleanup => cleanups.push(cleanup) });
    input = createInterface({ input: process.stdin });
    const close = () => input.close();
    process.once("SIGTERM", close);
    process.once("SIGINT", close);
    input.once("SIGINT", close);
    console.log("Use separate browser profiles with test code 123456.");
    console.log("Host / Luna: host@example.test, Sol: two@example.test, sponsored guest: one@example.test");
    console.log("Enter restart to restart Core on a fresh port, or quit to discard all data.");
    console.log(server.home());
    for await (const command of input) {
      if (command.trim() === "quit") break;
      if (command.trim() === "restart") {
        await server.start();
        console.log("Use a fresh host profile at " + server.home());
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
