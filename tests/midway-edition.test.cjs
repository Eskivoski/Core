"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const web = path.resolve(__dirname, "../interface/web");
const script = fs.readFileSync(path.join(web, "text.js"), "utf8");
const current = { id: "midway-1942", version: 4, rulesVersion: 3 };

test("Edition 1 labels depend on the loaded room and follow the selected language", () => {
  const context = vm.createContext({});
  context.MidwayText = vm.runInContext(script + "\nMidwayText", context);
  const source = fs.readFileSync(path.join(web, "v07/lobby.js"), "utf8");
  const edition = vm.runInContext(source.replaceAll("export ", "") + "\nedition", context);
  for (const [language, label] of Object.entries({
    es: "Edición 1", en: "Edition 1", de: "Ausgabe 1", "zh-CN": "第 1 版", "pt-BR": "Edição 1"
  })) {
    context.MidwayText.setLanguage(language, false);
    assert.equal(edition(current), label);
    assert.match(context.MidwayText.tr("headingTitle"), /1942/);
    assert.equal(edition({ ...current, version: 3, rulesVersion: 2 }), "v3/2");
  }
  assert.doesNotMatch(fs.readFileSync(path.join(web, "v07/index.html"), "utf8"), /IC ?004|AI ?014|v\.?17/i);
});
