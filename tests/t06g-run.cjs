"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { outsideCheckout } = require("./fixtures/t06d/server.cjs");
const { createLab, host } = require("./fixtures/t06g/server.cjs");

outsideCheckout(os.tmpdir());
const directory = fs.mkdtempSync(path.join(os.tmpdir(), "t06g-"));
const { server, links } = createLab(directory);
server.listen(0, host, () => {
  for (const [player, link] of Object.entries(links())) console.log(player, link);
  console.log("Private local exercise. Press Ctrl+C to stop and discard the room.");
});
process.once("SIGINT", () => server.close());
server.once("close", () => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 }));
