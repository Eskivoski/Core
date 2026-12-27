"use strict";

const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { displayCounterProfile } = require("../server/adapters/midway-1942/counters.cjs");
const { load } = require("./scenario-comparison.cjs");
const { loadAir, renderAir } = require("./preview-historical-air.cjs");

const usage = "node scripts/preview-scenario.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html [--historical-pilot]";
const references = { deployment: "Deployment", balance: "Balance", map: "Map", objectives: "Objectives" };
const modeNames = { demo: "Demo", ai: "AI", pvp: "PvP" };
const sideNames = { jp: "Japan", us: "United States" };
const color = /^#[0-9a-f]{6}$/i;
const pathData = /^[Mm][MmZzLlHhVvCcSsQqTtAaEe\d.,\s-]+$/;
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const html = value => String(value ?? "—").replace(/[&<>"']/g, character => entities[character]);
const code = value => "<code>" + html(value) + "</code>";
const field = (label, value) => "<div><dt>" + label + "</dt><dd>" + value + "</dd></div>";
const labelOrId = (value, id) => typeof value === "string" && value.trim() ? value : id;

const style = `
:root { color-scheme: light; font-family: system-ui, sans-serif; color: #172635; background: #edf2f5; }
* { box-sizing: border-box; }
body { margin: 0; line-height: 1.5; }
header { background: #122638; color: #f5f8fa; }
main, .masthead { width: min(76rem, 100%); margin: auto; padding: 1.5rem clamp(1rem, 4vw, 2rem); }
h1, h2, h3, h4, h5, p { margin: 0; }
h1 { font-size: clamp(1.7rem, 5vw, 2.8rem); line-height: 1.15; margin-block: .4rem; overflow-wrap: anywhere; }
h2 { font-size: 1.45rem; }
h3 { font-size: 1.23rem; }
h4 { font-size: 1rem; }
h5 { font-size: 1.06rem; overflow-wrap: anywhere; }
.privacy { color: #ffe2a1; font-weight: 700; }
.masthead p + p { margin-block-start: .45rem; }
.masthead dl { margin-block-start: 1rem; }
dt, .summary { color: #4a5d6d; font-size: .86rem; }
header dt { color: #b9cfdf; }
dd { margin: 0; overflow-wrap: anywhere; }
dl { margin: 0; }
code { overflow-wrap: anywhere; }
a { color: #124e78; text-underline-offset: .2em; }
:focus-visible { outline: 3px solid #166995; outline-offset: 3px; }
.overview { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 22rem), 1fr)); gap: 1rem; }
.panel, .unit { background: #fff; padding: 1rem; border: 1px solid #bacbd5; border-radius: .55rem; }
.panel dl, .facts, .trace { display: grid; gap: .45rem .8rem; }
.panel dl { margin-top: .5rem; }
.tools { margin-block: 1.5rem; padding-block-end: 1rem; border-bottom: 1px solid #aebfcb; }
nav { display: flex; gap: .75rem; flex-wrap: wrap; margin-block: .35rem .85rem; }
label { display: block; font-weight: 700; }
input { font: inherit; background: #fff; color: inherit; border: 1px solid #637888; border-radius: .35rem;
  padding: .55rem .65rem; width: min(100%, 30rem); }
#search-status:not(:empty) { margin-top: .35rem; }
.roster + .roster { margin-top: 2rem; }
.side { margin-top: 1.25rem; }
.side-heading { display: flex; align-items: baseline; flex-wrap: wrap; gap: .25rem .8rem; padding-block: .35rem;
  border-bottom: 2px solid #517b94; }
.group { margin-top: 1rem; }
.group-heading { margin-bottom: .45rem; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 23rem), 1fr)); gap: .65rem; }
.unit { display: grid; grid-template-columns: 6rem minmax(0, 1fr); gap: .5rem .85rem; align-items: start; }
.counter { text-align: center; padding: .35rem; border: 1px solid #6b7c87; border-radius: .35rem;
  background: var(--face, #f1f3f4); color: var(--ink, #293a46); overflow-wrap: anywhere; font-size: .76rem; }
.counter strong { display: block; font-size: .85rem; }
.counter svg { display: block; width: 100%; height: 2.9rem; }
.facts { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-top: .45rem; }
.trace { grid-column: 1 / -1; border-top: 1px solid #c9d4db; padding-top: .55rem; font-size: .85rem; }
.trace dl { display: grid; gap: .35rem .75rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
.trace summary { cursor: pointer; color: #124e78; }
.trace dl > :last-child { grid-column: 1 / -1; }
.palette { margin-top: .4rem; font-size: .85rem; overflow-wrap: anywhere; }
[hidden] { display: none !important; }
@media (max-width: 32rem) {
  .unit { grid-template-columns: 5rem minmax(0, 1fr); padding: .65rem; gap: .55rem; }
  .facts { grid-template-columns: 1fr; }
}
`;

const filter = String.raw`
const search = document.querySelector("#unit-search");
const status = document.querySelector("#search-status");
const cards = Array.from(document.querySelectorAll("[data-unit]"), card => [card, card.textContent.toLowerCase()]);
const sections = Array.from(document.querySelectorAll("[data-roster], [data-side], [data-group]"));
const links = Array.from(document.querySelectorAll("nav a"));
search.addEventListener("input", () => {
  const terms = search.value.toLowerCase().trim().split(/\s+/);
  let count = 0;
  for (const [card, text] of cards) {
    card.hidden = !terms.every(term => text.includes(term));
    if (!card.hidden) count++;
  }
  for (const section of sections) section.hidden = !section.querySelector("[data-unit]:not([hidden])");
  for (const link of links) link.hidden = document.getElementById(link.hash.slice(1)).hidden;
  status.textContent = search.value.trim() ? count + " matching roster entries" : "";
});
search.closest("div").hidden = false;
`;

function collectRosters({ scenario, initial }) {
  const rosters = new Map();
  const id = scenario.manifest.id;
  for (const [mode, hosts] of Object.entries(initial)) {
    for (const [host, { bases, flights }] of Object.entries(hosts)) {
      const entries = [...Object.values(bases), ...Object.values(flights)].map(unit => {
        const qualifiedId = id + ".instance." + unit.id;
        const typeId = scenario.elements.get(qualifiedId);
        const type = scenario.units[typeId];
        const counter = scenario.counters.get(unit.id);
        const assignment = unit.home ?? unit.base;
        const isAircraft = assignment !== undefined;
        return {
          id: unit.id, typeId, qualifiedId, side: unit.side, isAircraft,
          label: labelOrId(type.label, unit.id),
          kind: labelOrId(type.kind, "surface"), count: isAircraft ? unit.count : 1,
          assignment, assignmentLabel: isAircraft ? labelOrId(bases[assignment].name, assignment) : undefined,
          counter: counter && { ...counter, profile: displayCounterProfile(scenario, counter) },
          silhouetteKey: type.kind === "island" ? "island" : type.key
        };
      });
      // Merge mode/host combinations that have the same roster, regardless of opening orders.
      const key = JSON.stringify(entries);
      if (!rosters.has(key)) rosters.set(key, { entries, modes: new Map() });
      const { modes } = rosters.get(key);
      if (!modes.has(mode)) modes.set(mode, []);
      modes.get(mode).push(host);
    }
  }
  return [...rosters.values()];
}

function counterSample(unit, artwork) {
  const { counter, silhouetteKey, isAircraft, kind, assignmentLabel, label } = unit;
  const profile = counter?.profile;
  const palette = profile && color.test(profile.face) && color.test(profile.ink)
    ? ' style="--face:' + html(profile.face) + ';--ink:' + html(profile.ink) + '"' : "";
  const shape = Object.hasOwn(artwork, silhouetteKey) ? artwork[silhouetteKey] : "";
  const viewBox = isAircraft || kind === "island" ? "-18 -18 36 36" : "-18 -9 36 18";
  const drawing = pathData.test(shape)
    ? '<svg viewBox="' + viewBox + '" focusable="false"><path fill="currentColor" d="' + html(shape) + '"/></svg>'
    : "<span>Silhouette unavailable</span>";
  return '<div class="counter" aria-hidden="true"' + palette + "><strong>" + html(counter?.designation ?? label) +
    "</strong>" + drawing + "<span>" + html(assignmentLabel ?? counter?.formation ?? "") + "</span></div>";
}

function unitCard(unit, scenario) {
  const { counter, label, kind, isAircraft, count, assignment, assignmentLabel } = unit;
  const quantity = isAircraft ? count + " aircraft" : html(count) + " · " + html(kind);
  const initial = assignment === undefined ? "Surface deployment"
    : html(assignmentLabel) + " (" + code(assignment) + ")";
  const profile = counter?.profile;
  const palette = profile ? "Profile " + code(profile.id) + " · " + code(profile.face) + " / " + code(profile.ink)
    : "No resolved profile";
  return '<article class="unit" data-unit>' + counterSample(unit, scenario.artwork) +
    "<div><h5>" + html(label) + '</h5><p class="summary">' + quantity + '</p><dl class="facts">' +
    field("Historical designation", html(counter?.designation)) + field("Historical affiliation", code(counter?.affiliation)) +
    (counter?.formation === undefined ? "" : field("Historical formation", html(counter.formation))) +
    field("Initial assignment", initial) + '</dl><p class="palette">' + palette + "</p></div>" +
    '<details class="trace"><summary>Unit references · ' + code(unit.id) + '</summary><dl>' +
    field("Scenario ID", code(scenario.manifest.id)) + field("Catalog type ID", code(unit.typeId)) +
    field("Core instance key", code(unit.qualifiedId)) + "</dl></details></article>";
}

function groupMarkup(title, summary, units, scenario) {
  return '<section class="group" data-group><div class="group-heading"><h4>' + title +
    '</h4><p class="summary">' + summary + '</p></div><div class="cards">' +
    units.map(unit => unitCard(unit, scenario)).join("") + "</div></section>";
}

function aircraftTotal(entries) {
  return entries.reduce((sum, unit) => sum + unit.count, 0);
}

function sideMarkup(side, units, scenario) {
  const surface = units.filter(unit => !unit.isAircraft);
  const air = units.filter(unit => unit.isAircraft);
  const groups = [...Map.groupBy(air, unit => unit.assignment).values()].map(entries => {
    const { assignment, assignmentLabel } = entries[0];
    return groupMarkup(html(assignmentLabel) + " · " + code(assignment),
      entries.length + " groups · " + aircraftTotal(entries) + " aircraft", entries, scenario);
  });
  return '<section class="side" data-side><div class="side-heading"><h3>' + sideNames[side] + ' (' + html(side) +
    ')</h3><p class="summary">' + surface.length + " surface / airfield entries · " + air.length +
    " air groups · " + aircraftTotal(air) + " aircraft</p></div>" +
    groupMarkup("Surface and airfields", surface.length + " entries", surface, scenario) + groups.join("") + "</section>";
}

const rosterTitle = roster => [...roster.modes.keys()].map(mode => modeNames[mode]).join(" / ");
function rosterMarkup(roster, index, scenario) {
  const hosts = [...roster.modes].map(([mode, sides]) =>
    modeNames[mode] + " · " + sides.map(side => sideNames[side]).join(", "));
  const sides = [...Map.groupBy(roster.entries, unit => unit.side)];
  return '<section class="roster" id="roster-' + index + '" data-roster><h2>' + rosterTitle(roster) +
    '</h2><p class="summary">Host sides · ' + hosts.join(" / ") + "</p>" +
    sides.map(([side, entries]) => sideMarkup(side, entries, scenario)).join("") + "</section>";
}

function render(resolved) {
  const { scenario, metadata } = resolved;
  const { manifest, objectives } = scenario;
  const rosters = collectRosters(resolved);
  const fingerprint = metadata.definition.sha256;
  const scriptHash = createHash("sha256").update(filter, "utf8").digest("base64");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'sha256-${scriptHash}'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${html(manifest.id)} · Scenario preview</title>
  <style>${style}</style>
</head>
<body>
  <header><div class="masthead">
    <p class="privacy">Private designer preview</p>
    <h1>${html(manifest.id)}</h1>
    <p>Full opening roster for both sides. Do not serve or share with players.</p>
    <p>Scenario version ${manifest.version} · ${html(manifest.ruleset)} v${manifest.rulesVersion}</p>
    <dl>${field("Core definition SHA-256", code(fingerprint))}</dl>
  </div></header>
  <main>
    <div class="overview">
      <section class="panel"><h2>Objectives</h2><dl>
        ${field("Full time limit", html(objectives.fullMinutes) + " minutes")}
        ${field("Demo time limit", html(objectives.demoMinutes) + " minutes")}
        ${field("Airfield victory target", code(objectives.airfieldVictoryTarget))}
      </dl></section>
      <section class="panel"><h2>Scenario references</h2><dl>
        ${Object.entries(references).map(([key, title]) =>
          field(title, code(manifest[key].id) + " · " + code(manifest[key].file))).join("\n        ")}
      </dl></section>
    </div>
    <div class="tools">
      <h2>Opening composition</h2>
      <nav aria-label="Opening rosters">${rosters.map((roster, index) =>
        '<a href="#roster-' + index + '">' + rosterTitle(roster) + "</a>").join("")}</nav>
      <div hidden>
        <label for="unit-search">Find a unit</label>
        <input type="search" id="unit-search" placeholder="Name, designation, affiliation, assignment or ID" autocomplete="off">
        <p id="search-status" class="summary" role="status"></p>
      </div>
    </div>
    ${rosters.map((roster, index) => rosterMarkup(roster, index, scenario)).join("\n    ")}
  </main>
  <script>${filter}</script>
</body>
</html>
`;
}

function inside(root, target) {
  const relative = path.relative(root, target);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

function outputPath(library, target) {
  const name = path.basename(target);
  if (!name || path.extname(name).toLowerCase() !== ".html" ||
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
  if (![3, 4].includes(args.length) || args.slice(0, 3).some(arg => !arg.trim() || arg.startsWith("--")) ||
      (args.length === 4 && args[3] !== "--historical-pilot")) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }
  const [library, id, destination] = args;
  const resolved = args.length === 4 && id === "battle-of-britain-1940"
    ? loadAir(library, id) : load(library, id);
  if (resolved.error) {
    const { code, file, message } = resolved.error;
    console.error([code, file, message].filter(Boolean).join(" · "));
    process.exitCode = 1;
    return;
  }
  try {
    const output = outputPath(library, destination);
    writeNew(output, resolved.air ? renderAir(resolved) : render(resolved));
    console.log("Created private designer preview: " + JSON.stringify(output));
  } catch (error) {
    const message = error.code === "EEXIST" ? "Destination already exists. Choose a new file." : error.message;
    console.error(message.replace(/[\x00-\x1f\x7f-\x9f]/g, " "));
    process.exitCode = 1;
  }
}

main(process.argv.slice(2));
