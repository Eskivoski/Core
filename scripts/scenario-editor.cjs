"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { readModel } = require("./scenario-editor/shell-model.cjs");
const { render } = require("./scenario-editor/shell.cjs");

const usage = "node scripts/scenario-editor.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html";

function inside(root, file) {
  const relative = path.relative(root, file);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function outputPath(library, target) {
  const name = path.basename(target);
  if (!target.toLowerCase().endsWith(".html") || path.extname(name).toLowerCase() !== ".html" ||
      (process.platform === "win32" && /[<>:"|?*\x00-\x1f]|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])\./i.test(name))) {
    throw new Error("Specify a new .html file.");
  }
  const requested = path.resolve(target);
  const source = fs.realpathSync.native(library);
  const output = path.join(fs.realpathSync.native(path.dirname(requested)), name);
  if (inside(path.resolve(library), requested) || inside(source, requested) || inside(source, output)) {
    throw new Error("Choose a destination outside Library.");
  }
  return output;
}

function writeNew(file, content) {
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, content, "utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    fs.unlinkSync(file);
    throw error;
  }
}

function main(args) {
  if (args.length === 1 && args[0] === "--help") return console.log(usage);
  if (args.length !== 3 || args.some(arg => !arg.trim() || arg.startsWith("--"))) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const [library, id, target] = args;
  try {
    const model = readModel(library, id);
    const file = outputPath(library, target);
    writeNew(file, render(model));
    console.log("Created private scenario editor for " + id + " · SHA-256 " + model.baseDefinitionSha256);
  } catch (error) {
    const message = error.code === "EEXIST" ? "Destination already exists. Choose a new file." : error.message;
    console.error(message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
