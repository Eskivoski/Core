"use strict";

const fs = require("node:fs");
const { loadScenarioWithAdapter } = require("../server/scenario-content.cjs");
const { selectAdapter } = require("../server/scenario-adapters.cjs");
const { definitionFor } = require("../server/room-format.cjs");

const escape = value => String(value ?? "—").replace(/[&<>"']/g, c =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const code = value => `<code>${escape(value)}</code>`;

function loadAir(library, id) {
  try {
    const root = fs.realpathSync(library);
    const { scenario, adapter } = loadScenarioWithAdapter(root, id,
      identity => selectAdapter(identity, { enableHistoricalPilot: true }));
    const { engine } = adapter.createSimulation(scenario);
    const room = engine.create("local");
    const views = ["raf", "lw"].map(side => engine.project(room, side));
    return { air: true, scenario, views, fingerprint: definitionFor(scenario).sha256 };
  } catch (error) {
    const message = error.path || error.syscall ? "Check the Library root and its referenced files."
      : (error.message || "Invalid content").split("\n", 1)[0].replace(/[\x00-\x1f\x7f-\x9f]/g, " ");
    return { error: { code: "invalid-content", message } };
  }
}

function renderAir({ scenario, views, fingerprint }) {
  const { manifest, objectives, balance } = scenario;
  const sectors = views[0].sectors;
  const bases = views.flatMap(view => view.bases);
  const location = entry => `<li><strong>${escape(entry.label)}</strong> ${code(entry.id)}<br><span>${escape(entry.lat)}°, ${escape(entry.lon)}°</span></li>`;
  const formation = (view, side, title) => `<section class="formation" id="${side}"><h2>${title}</h2><p>${view.units.length} ${view.units.length === 1 ? "group" : "groups"}</p><div class="cards">${view.units.map(unit => {
    const counter = scenario.counters.get(unit.id);
    const base = view.bases.find(item => item.id === unit.base);
    return `<article class="card"><div class="counter" aria-hidden="true" style="background:${escape(unit.face)};color:${escape(unit.ink)}"><strong>${escape(unit.designation)}</strong><img alt="" src="${unit.silhouette}"><span>${escape(base.label)}</span></div><div><h3>${escape(unit.label)}</h3><dl><div><dt>Designation</dt><dd>${escape(unit.designation)}</dd></div><div><dt>Assignment</dt><dd>${escape(base.label)} ${code(unit.base)}</dd></div><div><dt>Affiliation</dt><dd>${code(counter.affiliation)}</dd></div>${counter.formation === undefined ? "" : `<div><dt>Formation</dt><dd>${escape(counter.formation)}</dd></div>`}<div><dt>Resolved profile</dt><dd>${code(counter.profile.id)} · ${code(unit.face)} / ${code(unit.ink)}</dd></div></dl><details><summary>Unit references</summary><dl><div><dt>Scenario ID</dt><dd>${code(manifest.id)}</dd></div><div><dt>Catalog type ID</dt><dd>${code(unit.typeId)}</dd></div><div><dt>Core instance key</dt><dd>${code(manifest.id + ".instance." + unit.id)}</dd></div></dl></details></div></article>`;
  }).join("")}</div></section>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><title>${escape(manifest.id)} · Private preview</title><style>
:root{color-scheme:light;font-family:Georgia,serif;color:#26291f;background:#e8e1cf}*{box-sizing:border-box}body{margin:0;line-height:1.5;overflow-wrap:anywhere}header{background:#26382d;color:#fff9e9;border-bottom:8px solid #9c8050}header div,main{max-width:90rem;margin:auto;padding:1.5rem clamp(1rem,4vw,3rem)}h1,h2,h3,p{margin:0}h1{font-size:clamp(1.7rem,4vw,3rem);overflow-wrap:anywhere}h2{font-size:1.5rem}header p{margin:.4rem 0}main{display:grid;gap:2rem}code,dd{overflow-wrap:anywhere}dl{margin:.5rem 0}dt{font:700 .8rem system-ui,sans-serif;color:#465247}dd{margin:0}header dt{color:#e1e8d8}.overview,.locations{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,18rem),1fr));gap:1rem}.panel,.card{background:#fffdf5;border:1px solid #9d9a83;padding:1rem}.panel h2,.formation h2{border-bottom:2px solid #8e7750;margin-bottom:.6rem}.locations ul{list-style:none;padding:0;margin:0}.locations li{border-left:4px solid #8e7750;margin:.5rem 0;padding-left:.6rem}.locations span{font-size:.9rem}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,24rem),1fr));gap:.8rem;margin-top:.8rem}.card{display:grid;grid-template-columns:7rem minmax(0,1fr);gap:1rem}.counter{align-self:start;aspect-ratio:1;width:100%;min-width:0;display:grid;grid-template-rows:1.2em minmax(0,1fr) 1.2em;gap:.12rem;text-align:center;padding:.4rem;border:1px solid #555;border-radius:.45rem;box-shadow:0 2px 3px #0005,inset 0 1px 1px #fff8;font:700 .78rem/1.2 system-ui,sans-serif}.counter strong,.counter span{display:block;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.counter img{display:block;width:100%;height:100%;min-height:0;object-fit:contain}summary{cursor:pointer;color:#174e44;font-weight:bold}a{color:inherit}a:focus-visible,summary:focus-visible{outline:3px solid #b44b12;outline-offset:3px}nav{display:flex;gap:1rem;flex-wrap:wrap}@media(max-width:32rem){.card{grid-template-columns:5rem minmax(0,1fr);gap:.6rem;padding:.65rem}.counter{padding:.3rem;font-size:.65rem}}
</style></head><body><header><div><p>PRIVATE DESIGNER PREVIEW · LOCAL ONLY</p><h1>${escape(manifest.id)}</h1><p>Opening composition for both sides. Do not serve or share with players.</p><p>Scenario version ${escape(manifest.version)} · ${escape(manifest.ruleset)} v${escape(manifest.rulesVersion)}</p><dl><div><dt>Core definition SHA-256</dt><dd>${code(fingerprint)}</dd></div></dl><nav aria-label="Formations"><a href="#raf">RAF</a><a href="#lw">Luftwaffe</a><a href="#locations">Bases and sectors</a></nav></div></header><main><div class="overview"><section class="panel"><h2>Objectives and scoring</h2><dl><div><dt>Rounds</dt><dd>${escape(objectives.rounds)}</dd></div><div><dt>Points per round</dt><dd>${escape(balance.pointsPerRound)}</dd></div><div><dt>Maximum points</dt><dd>${escape(objectives.rounds * balance.pointsPerRound)}</dd></div></dl></section><section class="panel" id="locations"><h2>Bases and sectors · schematic</h2><p>This list is a schematic, not a geographic map. Coordinates come from the selected definition.</p><div class="locations"><div><h3>Bases</h3><ul>${bases.map(location).join("")}</ul></div><div><h3>Sectors</h3><ul>${sectors.map(location).join("")}</ul></div></div></section></div>${formation(views[0], "raf", "RAF")}${formation(views[1], "lw", "Luftwaffe")}</main></body></html>`;
}
module.exports = { loadAir, renderAir };
