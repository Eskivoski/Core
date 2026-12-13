"use strict";

const path = require("node:path");
const { run } = require("node:test");

const legacyDefinition = "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd";

function verifyHistoricalLibrary(core) {
  try {
    const { loadScenario } = require(path.join(core, "server/scenario-content.cjs"));
    const { definitionFor } = require(path.join(core, "server/room-format.cjs"));
    const actual = definitionFor(loadScenario(process.env.LIBRARY_DIR, "midway-1942")).sha256;
    if (actual === legacyDefinition) return null;
    return "Historical Library does not resolve the e908087 Midway definition";
  } catch {
    return "Could not load the historical Library Midway definition with this Core";
  }
}

async function check({ file, required, core }) {
  if (core) {
    const problem = verifyHistoricalLibrary(core);
    if (problem) return { problem };
  }

  const missing = new Set(required);
  const cases = [];
  let summary;
  for await (const { type, data } of run({ files: [file], concurrency: 1 })) {
    if (type === "test:summary" && !data.file) summary = data;
    if (type !== "test:pass" && type !== "test:fail") continue;

    const error = data.details.error;
    const cancelled = error?.failureType === "cancelledByParent";
    const timedOut = error?.failureType === "testTimeoutFailure" || error?.cause?.name === "TimeoutError";
    const status = data.skip ? "skipped" : data.todo ? "todo" : cancelled ? "cancelled" :
      timedOut ? "timed out" : type === "test:pass" ? "passed" : "failed";
    missing.delete(data.name);
    if (status !== "passed") {
      // Only report known test names and locations. Assertion details and
      // browser diagnostics can contain cookies, save IDs or invite URLs.
      cases.push({ status, line: data.line, ...(required.includes(data.name) && { name: data.name }) });
    }
  }
  if (!summary) return { problem: "Test runner did not report completion" };
  const { tests, passed, failed, cancelled, skipped, todo } = summary.counts;
  return {
    success: summary.success && missing.size === 0 && cases.length === 0 && tests === passed,
    counts: { tests, passed, failed, cancelled, skipped, todo }, missing: [...missing], cases
  };
}

if (require.main === module) {
  (async () => {
    let result;
    try {
      result = await check(JSON.parse(process.argv[2]));
    } catch {
      result = { problem: "Test runner failed before reporting completion" };
    }
    process.send(result, () => process.disconnect());
  })();
}
