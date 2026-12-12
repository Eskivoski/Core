"use strict";

const { mkdtempSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createCircuitServer, host } = require("./fixtures/t05c/server.cjs");

const port = Number(process.argv[2] ?? 0);
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("Invalid loopback port");
const saveDir = process.argv[3] ?? mkdtempSync(path.join(os.tmpdir(), "t05c-"));
const server = createCircuitServer(saveDir);
server.listen(port, host, () => {
  console.log("http://" + host + ":" + server.address().port);
  console.log("Save directory: " + path.resolve(saveDir));
});
