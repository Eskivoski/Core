"use strict";

const { createExercise, host } = require("./fixtures/t06d/server.cjs");

const port = Number(process.argv[2] ?? 0);
const delay = Number(process.env.T06D_DELAY_MS ?? 2200);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid loopback port");
if (!Number.isInteger(delay) || delay < 100 || delay > 60000) throw new Error("Invalid adapter delay");

const { server, links, directory } = createExercise({
  directory: process.argv[3], delay, replayFor: ["ada", "bea"]
});
server.listen(port, host, () => {
  const { ada, bea } = links();
  console.log("Ada", ada);
  console.log("Bea", bea);
  console.log("Exercise directory", directory);
});
