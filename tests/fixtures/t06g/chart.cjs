"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { createSimulation } = require("../../../server/adapters/midway-1942/simulation.cjs");

const web = file => fs.readFileSync(path.join(__dirname, "../../../interface/web", file), "utf8");

// Runs inside the client's closure after optional chart preferences but
// before game startup. Reuse its read-only frame path for every lab snapshot.
function mount() {
  setLanguage("en", false);
  chart = MidwayChart.create("midway-1942", MidwayUnitConfiguration.map);
  camera.zoom = 7.5;
  window.labChart = {
    show(units, ships, side, selected) {
      selection = new Set([selected]);
      game = { bases: {}, phase: "exercise", human: side };
      const rows = Math.ceil(units.length / 2);
      const flights = units.map(({ ref, counter, elements }, i) => ({
        id: ref.instanceId, type: counter.silhouetteKey, side, counter, count: elements.length,
        state: "air", airborne: [{}], heading: .8,
        // Artificial anchors around the chart center, independent of zoom.
        pos: { x: M.MAP.width / 2 + (i % 2 ? 10 : -10),
          y: M.MAP.height / 2 + (Math.floor(i / 2) - (rows - 1) / 2) * 13 / Math.max(1, rows - 1) }
      }));
      finalFrame = { ships, flights };
      renderMap();
    },
    markup: unit => counterMarkup(unit, unit.counter.silhouetteKey),
    pick: event => spritesAt(cursorPosition(event))[0]?.id,
    zoom: factor => viewport.zoomWithButton(factor, () => { viewport.reset(); renderMap(); }, renderMap)
  };
}

function chartAssets(scenario) {
  // This isolated legacy exercise checks individual subdivision cards.
  const { clientScript } = createSimulation({ ...scenario, mapRepresentation: undefined });
  const config = clientScript + "const MidwayUnitArt = " + JSON.stringify(scenario.artwork) + ";\n" +
    "const Midway = { MAP: MidwayUnitConfiguration.map.dimensions, TYPES: MidwayUnitConfiguration.types };\n";
  let source = web("game.js");
  function hook(anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, "Expected one Midway hook for " + anchor);
    source = source.replace(anchor, () => replacement);
  }
  hook("function init(view) {", "return (" + mount + ")();\n  function init(view) {");
  hook("updateMapNavigation();", '$("scale").textContent = camera.zoom.toFixed(2) + "×";');
  const shell = web("index.html");
  const css = shell.match(/\.unit-counter\{[\s\S]+?\.unit-counter \.unit-icon\{[^}]+\}/);
  assert.ok(css, "Missing Midway counter styles");
  // B07 binds the control during script evaluation, before mount runs.
  // Older clients have neither the control nor the preference handler.
  const contrastButton = shell.match(/<button\b[^>]*\bid="map-contrast"[^>]*>[\s\S]*?<\/button>/)?.[0] ?? "";
  return { source: config + source, contrastButton, css: css[0], text: web("text.js"), viewport: web("interface.js") };
}

module.exports = { chartAssets };
