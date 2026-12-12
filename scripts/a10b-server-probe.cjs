"use strict";

const assert = require("node:assert/strict");
const { channel } = require("node:diagnostics_channel");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { performance, PerformanceObserver } = require("node:perf_hooks");
const v8 = require("node:v8");

// Each process on this host uses the same monotonic clock. The driver
// checks that assumption with a round trip before and after each window.
const clock = () => Number(process.hrtime.bigint()) / 1e6;
const heartbeatMs = 10;

function run() {
  assert.ok(process.send && process.env.HOST === "127.0.0.1" && process.env.PORT === "0");
  const saves = [], requests = [], heartbeats = [], gc = [];
  const dataDir = process.env.DATA_DIR;
  const nowOffset = clock() - performance.now();
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries()) {
      gc.push({ start: nowOffset + entry.startTime, durationMs: entry.duration, kind: entry.detail.kind });
    }
  });
  observer.observe({ entryTypes: ["gc"] });
  let previous = clock();
  setInterval(() => {
    const end = clock();
    heartbeats.push({ start: previous, end, delayMs: Math.max(0, end - previous - heartbeatMs) });
    previous = end;
  }, heartbeatMs).unref();

  const serialize = v8.serialize;
  const write = fs.writeFileSync;
  const rename = fs.renameSync;
  let saving;
  v8.serialize = value => {
    const start = clock();
    const buffer = serialize(value);
    if (value?.history && /^[a-f0-9]{24}$/.test(value.id)) {
      saving = { roomId: value.id, start, serializedAt: clock(), bytes: buffer.length };
    }
    return buffer;
  };
  fs.writeFileSync = (file, ...args) => {
    if (saving && file === path.join(dataDir, saving.roomId + ".bin.tmp")) {
      saving.writeStartedAt = clock();
      write(file, ...args);
      saving.writtenAt = clock();
      return;
    }
    return write(file, ...args);
  };
  fs.renameSync = (from, to) => {
    if (saving && from === path.join(dataDir, saving.roomId + ".bin.tmp")) {
      saving.renameStartedAt = clock();
      rename(from, to);
      saving.end = clock();
      saves.push(saving);
      saving = undefined;
      return;
    }
    return rename(from, to);
  };

  channel("http.server.request.start").subscribe(({ request, response }) => {
    const id = request.headers["x-a10b-probe"];
    if (!id) return;
    const span = { id, start: clock() };
    requests.push(span);
    response.once("finish", () => { span.finishedAt = clock(); });
    if (request.url.endsWith("/repeticion")) {
      const writeHead = response.writeHead;
      response.writeHead = function (...args) {
        const result = writeHead.apply(this, args);
        span.jsonStartedAt = clock();
        return result;
      };
    }
    const end = response.end;
    response.end = function (...args) {
      span.endCalledAt = clock();
      const result = end.apply(this, args);
      span.end = clock();
      return result;
    };
  });

  const listen = http.Server.prototype.listen;
  http.Server.prototype.listen = function (...args) {
    http.Server.prototype.listen = listen;
    this.once("listening", () => {
      const { address, port } = this.address();
      assert.equal(address, "127.0.0.1");
      process.send({ port, time: clock() });
    });
    return listen.apply(this, args);
  };

  process.on("message", message => {
    const time = clock();
    const resources = { cpu: process.cpuUsage(), loop: performance.eventLoopUtilization() };
    const detail = message === "collect" ? { saves, requests, heartbeats, gc } : {};
    process.send({ time, resources, ...detail });
  });
  process.once("disconnect", () => process.exit());

  require("../server/server.cjs");
}

if (require.main === module) run();

module.exports = { clock, heartbeatMs };
