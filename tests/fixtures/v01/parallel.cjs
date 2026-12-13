"use strict";

const assert = require("node:assert/strict");
const http = require("node:http");
const { performance } = require("node:perf_hooks");

// Each POST owns a connection. As in H03, leave the last byte outstanding
// so Core has to evaluate the live grant when the body finally completes.
function pending(origin, { url, cookie, body }) {
  const bytes = Buffer.from(JSON.stringify(body));
  const ready = Promise.withResolvers();
  const response = Promise.withResolvers();
  const req = http.request(origin + url, {
    method: "POST", agent: false, signal: AbortSignal.timeout(10000),
    headers: { Cookie: cookie, "X-Midway": "1", "Content-Type": "application/json",
      Expect: "100-continue", "Content-Length": bytes.length }
  });
  req.once("error", error => {
    ready.reject(error);
    response.reject(error);
  });
  req.once("continue", () => req.write(bytes.subarray(0, -1), ready.resolve));
  req.once("response", res => {
    ready.reject(new Error("Core replied before the write barrier"));
    response.resolve(res);
  });
  req.flushHeaders();
  return {
    ready: ready.promise,
    release: () => req.end(bytes.subarray(-1)),
    close: () => req.destroy(),
    async read() {
      const res = await response.promise;
      const parts = [];
      for await (const chunk of res) parts.push(chunk);
      return { status: res.statusCode, data: JSON.parse(Buffer.concat(parts)), end: performance.now() };
    }
  };
}

function concurrentWrites(t, pilot) {
  const samples = { success: [], denied: [] };
  t.after(() => {
    for (const [group, times] of Object.entries(samples)) {
      if (!times.length) continue;
      times.sort((a, b) => a - b);
      const mid = Math.floor(times.length / 2);
      const median = times.length % 2 ? times[mid] : (times[mid - 1] + times[mid]) / 2;
      t.diagnostic("Local POST release to parsed JSON, " + group + " n=" + times.length +
        ", min/median/max ms = " + [times[0], median, times.at(-1)].map(n => n.toFixed(2)).join("/"));
    }
  });

  return async function batch(posts, beforeRelease) {
    assert.ok(posts.length >= 2);
    const requests = posts.map(post => pending(pilot.origin, post));
    try {
      const release = Promise.all(requests.map(request => request.ready)).then(() => {
        beforeRelease?.();
        const start = performance.now();
        for (const request of requests) request.release();
        return start;
      });
      const [start, results] = await Promise.all([release, Promise.all(requests.map(request => request.read()))]);
      for (const { end, status } of results) samples[status < 400 ? "success" : "denied"].push(end - start);
      return results;
    } finally {
      for (const request of requests) request.close();
    }
  };
}

module.exports = { concurrentWrites };
