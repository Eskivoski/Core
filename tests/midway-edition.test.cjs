"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const web = path.resolve(__dirname, "../interface/web");
const script = fs.readFileSync(path.join(web, "text.js"), "utf8");
const current = { id: "midway-1942", version: 4, rulesVersion: 3 };

test("Edition 2 labels, alarms and planner summaries follow the room language", () => {
  const scenario = { ...current, version: 5, rulesVersion: 4 };
  const i18n = vm.runInNewContext(script + "\nMidwayText", { MidwayIdentity: { scenario } });
  for (const [language, label] of Object.entries({
    es: "Edición 2", en: "Edition 2", de: "Ausgabe 2", "zh-CN": "第 2 版", "pt-BR": "Edição 2"
  })) {
    i18n.setLanguage(language, false);
    assert.equal(i18n.tr("edition"), label);
    assert.ok(i18n.tr("detectionAlarmHelp").length > 20);
    assert.match(i18n.tr("coordReadySummary", 2, 18, "45"), /2.*18.*45/);
  }
});

test("Edition 1 labels depend on the loaded room and follow the selected language", () => {
  const context = vm.createContext({});
  const i18n = vm.runInContext(script + "\nMidwayText", context);
  assert.equal(i18n.tr("pageTitle"), "Midway 1942");
  context.MidwayIdentity = { scenario: current };
  for (const [language, label] of Object.entries({
    es: "Edición 1", en: "Edition 1", de: "Ausgabe 1", "zh-CN": "第 1 版", "pt-BR": "Edição 1"
  })) {
    i18n.setLanguage(language, false);
    assert.equal(i18n.tr("edition"), label);
    assert.equal(i18n.tr("pageTitle"), i18n.tr("headingTitle") + " · " + label);
    assert.match(i18n.tr("headingTitle"), /1942/);
    assert.doesNotMatch(i18n.tr("badReplay"), /IC ?004|AI ?014|v\.?17/i);
  }
  i18n.setLanguage("en", false);
  for (const change of [{ version: 3 }, { version: 5 }, { rulesVersion: 2 }, { id: "other" }]) {
    context.MidwayIdentity.scenario = { ...current, ...change };
    assert.equal(i18n.tr("pageTitle"), "Midway 1942");
    assert.equal(i18n.tr("edition"), "Scenario");
  }
  assert.doesNotMatch(fs.readFileSync(path.join(web, "index.html"), "utf8"), /IC ?004|AI ?014|v\.?17/i);
});
