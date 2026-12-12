"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { compileFunction } = require("node:vm");
const { roomMetadata } = require("../server/room-format.cjs");
const { clock, heartbeatMs } = require("./a10b-server-probe.cjs");

const limitBytes = 24 * 1024 ** 2;

// Only the synthetic, already authorized, finished-room path can reach this
// slot. Keep neither the graph nor any request credentials alive.
function createSlot(limit = limitBytes) {
  let entry;
  return {
    get bytes() { return entry?.body.length ?? 0; },
    clear() { entry = undefined; },
    lookup(room, side) {
      const key = JSON.stringify([room.id, roomMetadata(room), room.version, side, room.players[side], room.seats[side].hash]);
      if (entry?.room.deref() === room && entry.key === key) return { body: entry.body };
      entry = undefined;
      return {
        store(json) {
          const size = Buffer.byteLength(json);
          if (size > limit) return;
          const body = Buffer.alloc(size);
          assert.equal(body.write(json), size);
          entry = { room: new WeakRef(room), key, body };
          return body;
        }
      };
    }
  };
}

// Compile a private copy like A10. Insert a single hook immediately after
// the finish gate. Leave dispatch, policy, projection and json() in place.
function loadServer(probe) {
  const filename = require.resolve("../server/server.cjs");
  const source = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
  const gate = '    if (room.state.phase !== "end") return json(res, 403, { error: "unfinished" });';
  const anchor = gate + "\n    return json(res, 200, { roomId: room.id, ...roomMetadata(room),";
  assert.equal(source.split(anchor).length, 2, "Review the replay delivery hook");
  const instrumented = source.replace(anchor, anchor.replace(gate, gate + "\n    if (probe(room, side, res)) return;"));
  return compileFunction(instrumented + "\nreturn server;", ["require", "__dirname", "probe"], { filename })(
    createRequire(filename), path.dirname(filename), probe);
}

function collectMemory() {
  const start = clock();
  global.gc();
  global.gc();
  return { gcMs: clock() - start, ...process.memoryUsage(), highWaterKiB: process.resourceUsage().maxRSS };
}

function run() {
  assert.ok(process.send && process.env.HOST === "127.0.0.1" && process.env.PORT === "0");
  const mode = process.argv[2];
  assert.ok(["current", "slot"].includes(mode));
  const slot = createSlot();
  let sample, timer, drained;

  const server = loadServer((room, side, res) => {
    const s = sample;
    s.authorized = clock();
    const lookup = mode === "slot" ? slot.lookup(room, side) : null;
    s.result = !lookup ? "current" : lookup.body ? "hit" : "miss";
    s.projectionStart = clock();
    const writeHead = res.writeHead;
    res.writeHead = function (...args) {
      s.projectionEnd = clock();
      const result = writeHead.apply(this, args);
      s.projected = process.memoryUsage();
      s.jsonStart = clock();
      return result;
    };
    const end = res.end;
    res.end = function (body) {
      s.jsonEnd = clock();
      s.encoded = process.memoryUsage();
      s.prepareStart = clock();
      if (lookup?.store) {
        const buffer = lookup.store(body);
        if (buffer) body = buffer;
        else s.result = "oversize";
      }
      s.prepareEnd = clock();
      s.prepared = process.memoryUsage();
      s.sendStart = clock();
      const result = end.call(this, body);
      s.sendReturn = clock();
      s.queued = process.memoryUsage();
      return result;
    };
    if (!lookup?.body) return false;
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(lookup.body);
    return true;
  });

  // One request at a time. Include the first timer tick after both the
  // response finish and the driver's receipt, even on a very short hit.
  server.prependListener("request", (req, res) => {
    assert.ok(!sample);
    const start = clock();
    sample = { start, result: "bypass", before: process.memoryUsage(), delaysMs: [] };
    let previous = start;
    res.once("finish", () => { sample.finish = clock(); });
    timer = setInterval(() => {
      const now = clock();
      sample.delaysMs.push(Math.max(0, now - previous - heartbeatMs));
      previous = now;
      if (!drained || !sample.finish) return;
      clearInterval(timer);
      sample.retainedBytes = slot.bytes;
      sample.drained = process.memoryUsage();
      sample.after = collectMemory();
      process.send(sample);
      sample = undefined;
      drained = false;
    }, heartbeatMs);
  });
  server.once("listening", () => {
    const { address, port } = server.address();
    assert.equal(address, "127.0.0.1");
    process.send({ port, loaded: process.memoryUsage(), baseline: collectMemory(), ready: clock() });
  });
  process.on("message", command => {
    if (command === "drained") {
      assert.ok(sample);
      drained = true;
      return;
    }
    assert.equal(command, "close");
    assert.ok(!sample);
    server.close(() => {
      const start = clock();
      slot.clear();
      const clearMs = clock() - start;
      process.send({ clearMs, retainedBytes: slot.bytes, released: collectMemory(), listening: server.listening },
        () => process.disconnect());
    });
  });
  process.once("disconnect", () => {
    clearInterval(timer);
    slot.clear();
    if (server.listening) {
      server.close();
      server.closeAllConnections();
    }
  });
}

if (require.main === module) run();

module.exports = { createSlot, limitBytes };
