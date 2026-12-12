"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createRequire } = require("node:module");
const path = require("node:path");
const { compileFunction } = require("node:vm");
const { Worker } = require("node:worker_threads");
const { roomMetadata } = require("../server/room-format.cjs");
const { clock, heartbeatMs } = require("./a10b-server-probe.cjs");

function binding(room, side) {
  const seat = room.seats[side];
  return JSON.stringify([room.id, roomMetadata(room), room.version, side, room.players[side], seat.hash, seat.revision]);
}

// Keep the original route through authorization and the finish gate. Defer
// projection so a waiting request holds no extra graph or encoded body.
function loadServer(deliver) {
  const filename = require.resolve("../server/server.cjs");
  const source = fs.readFileSync(filename, "utf8").replaceAll("\r\n", "\n");
  const anchor = /^(    if \(room\.state\.phase !== "end"\) return json\(res, 403, \{ error: "unfinished" \}\);\n)    return json\(res, 200, (\{ roomId: room\.id, \.\.\.roomMetadata\(room\),\n      frames: room\.history\.map\(frame => replayCounters[^\n]+\})\);$/gm;
  assert.equal(source.match(anchor)?.length, 1, "Review the replay delivery hook");
  const script = source.replace(anchor, `$1    return deliver(res, room, side, json, () => ($2),
      () => rooms.get(room.id) === room && seatedSide(req, room) === side && access.room(req, room, side));`);
  return compileFunction(script + "\nreturn { server, rooms };", ["require", "__dirname", "deliver"], { filename })(
    createRequire(filename), path.dirname(filename), deliver);
}

function collect() {
  const start = clock();
  global.gc();
  global.gc();
  return { ...process.memoryUsage(), highWaterKiB: process.resourceUsage().maxRSS, gcMs: clock() - start };
}

// Exactly one exchange at a time, including the transfer receipt. A failed
// exchange retires its worker before another request can use the lane.
class Encoder {
  starts = 0;
  exits = 0;

  async stop() {
    if (this.worker) await this.worker.terminate();
  }

  exchange(message, sample) {
    if (!this.worker) {
      sample.launch = clock();
      this.worker = new Worker(require.resolve("./a10d-replay-worker.cjs"));
      this.starts++;
      this.worker.once("exit", () => {
        this.exits++;
        this.worker = undefined;
      });
    }
    const worker = this.worker;
    const collecting = message === "collect";
    return new Promise((resolve, reject) => {
      let body;
      function settle(error, value) {
        worker.off("error", settle);
        worker.off("exit", lost);
        worker.off("message", receive);
        if (error) reject(error);
        else resolve(value);
      }
      function lost() { settle(new Error("Encoder exited")); }
      function receive(reply) {
        const now = clock();
        if (collecting) return settle(null, reply);
        if (reply.id !== sample.id) return settle(new Error("Wrong job"));
        if (reply.held) {
          sample.held = true;
          return process.send("held");
        }
        if (reply.body) {
          sample.arrival = now;
          body = reply.body;
          sample.accepted = clock();
          return;
        }
        sample.resume = now;
        sample.worker = reply;
        if (!reply.detached || !body || body.length !== reply.size) return settle(new Error("Invalid transfer"));
        settle(null, body);
      }
      worker.once("error", settle);
      worker.once("exit", lost);
      worker.on("message", receive);
      try {
        if (sample) sample.post = clock();
        worker.postMessage(message);
        if (sample) sample.posted = clock();
      } catch (error) {
        settle(error);
      }
    });
  }
}

function run() {
  assert.ok(process.send && process.env.HOST === "127.0.0.1" && process.env.PORT === "0");
  const mode = process.argv[2];
  assert.ok(["current", "worker", "validate"].includes(mode));
  const encoder = new Encoder();
  const events = [];
  let active, waiting, holdNext, timer, tick;
  const { server, rooms } = loadServer(deliver);

  function status() {
    return { active: Boolean(active), waiting: Boolean(waiting), workers: Number(Boolean(encoder.worker)),
      starts: encoder.starts, exits: encoder.exits, listening: server.listening };
  }

  server.prependListener("request", (req, res) => {
    const start = clock();
    const id = req.headers["x-a10d"];
    assert.ok(id);
    const s = res.sample = { id, start };
    events.push(s);
    res.once("finish", () => { s.finish = clock(); });
    if (mode === "validate" || !req.url.endsWith("/repeticion") || id === "warm") return;
    s.before = process.memoryUsage();
    s.delaysMs = [];
    let last = start;
    timer = setInterval(() => {
      const now = clock();
      s.delaysMs.push(Math.max(0, now - last - heartbeatMs));
      last = now;
      if (tick && s.finish) {
        clearInterval(timer);
        tick();
        tick = undefined;
      }
    }, heartbeatMs);
    process.send("started");
  });

  async function deliver(res, room, side, json, project, allowed) {
    const s = res.sample;
    s.authorized = clock();
    Object.assign(s, { room: room.id, version: room.version, side });
    const end = res.end;
    res.end = function (body) {
      s.send = clock();
      const result = end.call(this, body);
      s.returned = clock();
      s.queuedMemory = process.memoryUsage();
      return result;
    };
    if (mode === "current") {
      const write = res.writeHead;
      res.writeHead = function (...args) {
        s.projected = clock();
        const result = write.apply(this, args);
        s.jsonStart = clock();
        return result;
      };
      s.project = clock();
      return json(res, 200, project());
    }

    const key = binding(room, side);
    function check() {
      if (!allowed()) return "access";
      if (room.state.phase !== "end" || key !== binding(room, side)) return "stale";
    }
    if (waiting) return json(res, 503, { error: "busy" });
    if (active) {
      s.wait = clock();
      const admitted = await new Promise(resolve => {
        waiting = { res, resolve };
        res.once("close", () => {
          if (waiting?.res !== res) return;
          waiting = undefined;
          resolve(false);
        });
        if (active.held) process.send("waiting");
      });
      if (!admitted) {
        s.cancelled = true;
        process.send("removed");
        return;
      }
    }
    active = s;
    s.admitted = clock();
    const closed = new Promise(resolve => res.once("close", resolve));
    function cancel() {
      if (res.writableFinished) return;
      s.cancelled = true;
      if (s.posted && !s.resume) void encoder.stop();
    }
    res.once("close", cancel);
    try {
      const denied = s.wait && check();
      if (denied) return json(res, 403, { error: denied });
      s.project = clock();
      let payload = project();
      s.projected = clock();
      const hold = holdNext;
      holdNext = false;
      let body;
      try {
        const encoding = encoder.exchange({ id: s.id, payload, hold }, s);
        payload = undefined;
        body = await encoding;
      } catch (error) {
        await encoder.stop();
        if (s.cancelled) return;
        s.failure = error.message;
        return json(res, 503, { error: "worker" });
      }
      if (res.destroyed) return;
      const invalid = check();
      if (invalid) return json(res, 403, { error: invalid });
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(body);
      body = undefined;
    } catch (error) {
      // Do not wait forever for close if projection or policy checks throw.
      res.destroy();
      throw error;
    } finally {
      // Hold the only slot through HTTP completion, including backpressure.
      await closed;
      active = undefined;
      if (waiting) {
        const next = waiting;
        waiting = undefined;
        next.resolve(true);
      }
      if (s.cancelled && process.connected) process.send("cancelled");
    }
  }

  server.once("listening", () => {
    const { address, port } = server.address();
    assert.equal(address, "127.0.0.1");
    process.send({ port, memory: collect(), ready: clock() });
  });
  process.on("message", async command => {
    if (command === "snapshot") {
      if (timer) {
        await new Promise(resolve => { tick = resolve; });
        timer = undefined;
      }
      assert.ok(!active && !waiting);
      const drained = process.memoryUsage();
      // The receiver owns the backing store. Collect it before inspecting
      // array-buffer accounting in the originating isolate.
      const main = collect();
      const worker = encoder.worker && await encoder.exchange("collect");
      const after = { ...main, rss: process.memoryUsage.rss() };
      process.send({ events: events.splice(0), drained, worker, after, ...status() });
    } else if (command === "close") {
      assert.ok(!active && !waiting && !timer);
      server.close();
      await encoder.stop();
      process.send({ ...status(), memory: collect() }, () => process.disconnect());
    } else {
      assert.equal(mode, "validate");
      if (command === "hold") holdNext = true;
      else if (command === "revise") rooms.get(active.room).version++;
      else {
        assert.ok(["continue", "fail"].includes(command));
        encoder.worker.postMessage(command);
      }
      process.send("ok");
    }
  });
  process.once("disconnect", () => {
    clearInterval(timer);
    server.closeAllConnections();
    if (server.listening) server.close();
    void encoder.stop();
  });
}

if (require.main === module) run();

module.exports = { binding };
