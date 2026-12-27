"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { library, midway, temporary } = require("./scenario-fixture.cjs");

const source = path.resolve(process.env.E11_LIBRARY_DIR || process.env.M04_LIBRARY_DIR || library);
const air = "battle-of-britain-1940";
const midwayVersion = JSON.parse(fs.readFileSync(path.join(source, "scenarios", midway, "scenario.json"), "utf8")).version;
const digests = {
  [midway]: midwayVersion === 4 ? "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279" :
    "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  [air]: "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75"
};
const read = file => fs.readFileSync(file, "utf8");

function copyLibrary(root) {
  const dir = path.join(root, "Private Library");
  for (const name of ["scenarios", "units"]) {
    fs.cpSync(path.join(source, name), path.join(dir, name), { recursive: true, dereference: true });
  }
  return dir;
}

function edit(dir, relative, update) {
  const file = path.join(dir, relative);
  const data = JSON.parse(read(file));
  update(data);
  fs.writeFileSync(file, JSON.stringify(data));
}

// This function becomes a classic script only inside a disposable copy of Core.
function install(key) {
  window.EskivoskiEditorPanels ??= {};
  window.probes ??= {};
  window.EskivoskiEditorPanels[key] = ({ root, model, onChange }) => {
    const probe = window.probes[key] = { model, onChange, resets: 0 };
    if (root.dataset.panel !== key || document.querySelectorAll("[data-panel]").length !== 2) throw new Error();
    const air = model.family === "air";
    const goals = key === "objectives";
    const heading = document.createElement("h2");
    heading.textContent = goals ? "Objectives" : "Composition";
    const detail = document.createElement("p");
    const trial = document.createElement("button");
    trial.type = "button";
    trial.textContent = goals ? "Change duration" : "Change roster";
    const group = air ? model.groups[0] : model.groups.find(entry => entry.id === "yorktown-wildcat-1");
    root.append(heading);
    if (!goals) {
      const image = document.createElement("img");
      image.alt = "";
      image.src = group.silhouette;
      image.style.backgroundColor = group.face;
      root.append(image);
    }
    const original = goals ? (air ? model.objectives.rounds + " rounds" : model.objectives.fullMinutes + " min")
      : [group.label, group.designation, group.id].join(" · ");
    detail.textContent = original;
    root.append(detail, trial);
    const changes = goals ? (air ? { objectives: { rounds: 3 }, balance: { pointsPerRound: 2 } }
      : { objectives: { fullMinutes: 3, demoMinutes: 1 } })
      : air ? { aircraft: [...model.groups.map(({ id, base }) => ({ id, base })),
        { id: "raf-trial", from: group.id, base: group.base, designation: "Trial B" }] }
      : { groups: [{ id: group.id, count: 12, demoCount: 12 }] };
    const summary = goals ? (air ? "3 rounds · 2 points per round" : "Full game 3 min · Demo 1 min")
      : air ? "Add Trial B at Hendon" : "yorktown-wildcat-1 · Full game 12 · Demo 12";
    trial.onclick = () => onChange({ valid: true, changes, errors: [], summary: [summary] });
    const clear = () => onChange({ valid: true, changes: {}, errors: [], summary: [] });
    clear();
    return { reset() { probe.resets++; clear(); } };
  };
}

function fixture(t) {
  const root = temporary(t);
  const core = path.join(root, "Test Core");
  const scripts = path.join(core, "scripts");
  const panels = path.join(scripts, "scenario-editor");
  const entry = path.join(scripts, "scenario-editor.cjs");
  const original = path.join(__dirname, "..");
  fs.mkdirSync(panels, { recursive: true });
  for (const name of ["engine", "server"]) {
    fs.cpSync(path.join(original, name), path.join(core, name), { recursive: true });
  }
  fs.copyFileSync(path.join(original, "scripts/scenario-editor.cjs"), entry);
  for (const file of fs.readdirSync(path.join(original, "scripts/scenario-editor"))) {
    if (/^shell[.-]/.test(file)) fs.copyFileSync(path.join(original, "scripts/scenario-editor", file), path.join(panels, file));
  }
  for (const key of ["midway", "air", "objectives"]) {
    const scope = '[data-panel="' + key + '"]';
    const css = `${scope} h2 { margin: 0; font: bold 1.65rem Georgia, serif; }
      ${scope} img { float: left; width: 3.75rem; border-radius: .4rem; margin: .85rem 1rem .5rem 0; }
      ${scope} button { font: bold 1rem Arial; color: #075d52; background: #fffef9; border-radius: .35rem;
        border: 1px solid; padding: .6rem 1rem; min-height: 44px; cursor: pointer; }`;
    fs.writeFileSync(path.join(panels, key + ".css"), css.replaceAll("\n", "\r\n"));
    fs.writeFileSync(path.join(panels, key + ".js"), `(${install})("${key}");\r\n`);
  }
  function invoke(args, expected = 0, permissions = []) {
    const result = spawnSync(process.execPath, [...permissions, entry, ...args], { encoding: "utf8", timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, expected, result.output.join("\n"));
    return result;
  }
  return { root, core, panels, invoke };
}

module.exports = { source, midway, air, digests, read, copyLibrary, edit, fixture };
