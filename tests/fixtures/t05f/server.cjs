"use strict";

const http = require("node:http");
const { createPolicy, digest } = require("../../../server/authorization/policy.cjs");
const { createRoomLifecycle } = require("../../../server/rooms/lifecycle.cjs");
const { createCatalog } = require("../../../server/scenario-catalog.cjs");

const host = "127.0.0.1";

async function command(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= 4096) chunks.push(chunk);
  }
  if (size > 4096 || req.headers["content-type"] !== "application/json") return null;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return null;
  }
}

// Only the test supervisor can supply the two admissions or step the clock.
// A new child reconstructs the catalog and gets a new T05E boot key.
process.once("message", ({ file, directory, store, admissions }) => {
  const catalog = createCatalog({ file }, { enableTestCircuit: true });
  const rooms = createRoomLifecycle(catalog, directory);
  const policy = createPolicy(store);

  const server = http.createServer(async (req, res) => {
    function reply(status, data = { error: "denied" }) {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(data));
    }

    const authority = host + ":" + server.address().port;
    if (req.headers.host !== authority) return reply(403);
    const { route, path } = catalog.resolve(req.url);
    const room = admissions.find(entry => entry.scenario.id === route.id);
    if (!room) return reply(404);
    const resource = "/rooms/" + room.id;
    const read = req.method === "GET" && path === resource;
    const write = req.method === "POST" && path === resource + "/orders";
    if (!read && !write) return reply(404);
    if (write && req.headers.origin !== "http://" + authority) return reply(403);

    try {
      // Check the live policy after the last await, including for a slow POST.
      const input = write ? await command(req) : null;
      if (!policy.options(req, route.id, []).signedIn) return reply(401);
      const seatKey = req.headers["x-t05f-seat"];
      if (!/^[a-f0-9]{48}$/.test(seatKey)) return reply(403);
      const hash = digest(seatKey);
      const actor = Object.keys(room.seats).find(id => room.seats[id].hash === hash);
      if (!actor) return reply(403);

      // Midway uses the host's grant. The hostless circuit simulates admission
      // with an individual scenario grant, checked again on every request.
      const accountId = room.mode === "local"
        ? policy.create(req, route.id, room.mode)
        : policy.room(req, room, actor);
      if (!accountId || accountId !== room.players[actor]) return reply(403);
      if (write && !input) return reply(400);

      const principal = { accountId, seatKey };
      const view = read ? rooms.open(room.id, principal) : rooms.submit(room.id, principal, input);
      reply(200, view);
    } catch (error) {
      if (error.message === "Command rejected") return reply(409);
      if (error.message === "Room unavailable") return reply(404);
      reply(500);
    }
  });

  process.on("message", message => {
    if (message !== "tick") return;
    rooms.tick(admissions.find(room => room.scenario.id === catalog.main.id).id);
    process.send("advanced");
  });
  process.once("disconnect", () => server.close());
  server.listen(0, host, () => process.send(server.address()));
});
