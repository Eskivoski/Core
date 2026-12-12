"use strict";

const assert = require("node:assert/strict");
const { parentPort, threadId } = require("node:worker_threads");
const { clock } = require("./a10b-server-probe.cjs");
const { limitBytes } = require("./a10c-replay-probe.cjs");

const ready = clock();
let sequence = 0;

function encode({ id, payload, hold }) {
  const received = clock();
  const before = process.memoryUsage();
  function finish(command) {
    if (command === "fail") throw new Error("A10D injected worker failure");
    const start = clock();
    const json = JSON.stringify(payload);
    const encoded = clock();
    const size = Buffer.byteLength(json);
    assert.ok(size <= limitBytes);
    const body = Buffer.alloc(size);
    assert.equal(body.write(json), size);
    const prepared = clock();
    const after = process.memoryUsage();
    const transfer = clock();
    parentPort.postMessage({ id, body }, [body.buffer]);
    const sent = clock();
    // A second, small message proves ownership moved and times the call.
    parentPort.postMessage({ id, threadId, ready, sequence: ++sequence, before, received, start, encoded,
      prepared, after, transfer, sent, size, detached: body.buffer.detached });
  }
  if (hold) {
    parentPort.postMessage({ id, held: true });
    parentPort.once("message", finish);
  } else finish();
}

if (parentPort) parentPort.on("message", message => {
  if (message === "collect") {
    const start = clock();
    global.gc();
    global.gc();
    parentPort.postMessage({ memory: process.memoryUsage(), gcMs: clock() - start });
  } else if (typeof message === "object") encode(message);
});
