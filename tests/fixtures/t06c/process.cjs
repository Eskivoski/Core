"use strict";

// Each worker has its own Node process and opens the store only after the
// supervisor has observed every contender at the start barrier.
const { openAuthority } = require("./authority.cjs");

process.once("message", ({ directory, roomId, action, actor, request, ticket, status }) => {
  const { submit, adapter, view } = openAuthority(directory, roomId);
  try {
    let value;
    if (action === "submit") value = submit(actor, request);
    else if (action === "settle") value = adapter.settle(ticket, status);
    else if (action === "view") value = view(actor);
    else throw new Error("Unknown worker action");
    process.send({ value });
  } catch (error) {
    process.send({ error: error.message });
  }
});
process.send("ready");
