"use strict";

const assert = require("node:assert/strict");

// Runs in the page. Observe the actual canvas calls and leave every argument,
// transform, path, return value and paint operation to the shipping client.
function observe(ctx, paths, sprite, box, layout, paint) {
  const { id, bounds, unit } = sprite;
  const card = { id, bounds, ...box, width: layout.width, height: layout.height, lines: [] };
  window.t06fCards.push(card);
  const { fillText, fill } = ctx;
  ctx.fillText = function (text, x, y, ...args) {
    const m = this.measureText(text);
    card.lines.push({ text, x, y, ink: this.fillStyle, font: this.font, align: this.textAlign,
      horizontal: this.getTransform().isIdentity, baseline: this.textBaseline,
      left: x - m.actualBoundingBoxLeft, right: x + m.actualBoundingBoxRight,
      top: y - m.actualBoundingBoxAscent, bottom: y + m.actualBoundingBoxDescent });
    return fillText.call(this, text, x, y, ...args);
  };
  ctx.fill = function (path) {
    if (!path) card.face = this.fillStyle;
    if (path && path === paths[unit.counter.silhouetteKey]) card.silhouette = this.fillStyle;
    return fill.apply(this, arguments);
  };
  try { return paint(); }
  finally { delete ctx.fillText; delete ctx.fill; }
}

function instrument(source) {
  function insert(anchor, replacement) {
    assert.equal(source.split(anchor).length, 2, "Expected one client hook: " + anchor);
    source = source.replace(anchor, () => replacement);
  }
  insert("function paintCounter(sprite, box, layout) {", `
    ${observe}
    function paintCounter(sprite, box, layout) {
      return observe(ctx, paths, sprite, box, layout, () => originalCounter(sprite, box, layout));
    }
    function originalCounter(sprite, box, layout) {`);
  insert("function renderMap() {", `
    window.t06f = () => ({
      zoom: camera.zoom, selected: [...selection], version: room.version, frame: replayIndex,
      width: canvas.width, height: canvas.height, cards: window.t06fCards, wildcat: profiles.wildcat,
      marks: sprites.map(({ id, bounds }) => ({ id, bounds })),
      flights: (replayFrame()?.flights ?? roster()).map(({ id, count, counter }) => ({ id, count, counter }))
    });
    function renderMap() {
      window.t06fCards = [];`);
  return source;
}

// Sample the completed bitmap, not a reconstruction of the silhouette. Ignore
// edge strokes and count ink at least halfway from the face to the ink color.
function sample() {
  const view = window.t06f();
  // Reading back the live canvas repeatedly can change Chrome's raster backend.
  const ctx = new OffscreenCanvas(view.width, view.height).getContext("2d", { willReadFrequently: true });
  ctx.drawImage(document.getElementById("map"), 0, 0);
  for (const card of view.cards.filter(c => c.lines[0]?.text === "VF-3")) {
    const { x, y, width, height, lines } = card;
    const pixels = ctx.getImageData(x, y, width, height).data;
    const rgb = hex => hex.slice(1).match(/../g).map(s => parseInt(s, 16));
    const ink = rgb(lines[0].ink), face = rgb(card.face);
    const distance = (offset, color) => color.reduce((sum, v, k) => sum + (pixels[offset + k] - v) ** 2, 0);
    const bounds = { left: width, top: height, right: 0, bottom: 0, count: 0 };
    // Allow one raster row around each glyph bound for subpixel rounding.
    const start = Math.ceil(Math.max(...lines.slice(0, -1).map(l => l.bottom))) - Math.floor(y) + 1;
    const end = Math.floor(lines.at(-1).top) - Math.floor(y) - 1;
    card.facePixels = 0;
    for (const line of lines) line.pixels = 0;
    for (let j = 4; j < height - 4; j++) for (let i = 4; i < width - 4; i++) {
      const offset = (j * width + i) * 4;
      if (!distance(offset, face)) card.facePixels++;
      if (distance(offset, face) <= distance(offset, ink)) continue;
      for (const l of lines) {
        if (Math.floor(x) + i >= l.left - 1 && Math.floor(x) + i < l.right &&
            Math.floor(y) + j >= l.top - 1 && Math.floor(y) + j < l.bottom) l.pixels++;
      }
      if (j < start || j >= end) continue;
      bounds.count++;
      bounds.left = Math.min(i, bounds.left);
      bounds.top = Math.min(j, bounds.top);
      bounds.right = Math.max(i + 1, bounds.right);
      bounds.bottom = Math.max(j + 1, bounds.bottom);
    }
    card.shape = { ...bounds, above: bounds.top - start, below: end - bounds.bottom };
  }
  view.rows = [...document.querySelectorAll("#fleet .flight-button")].map(button => {
    const card = button.querySelector(".unit-counter");
    const title = card.querySelector("b"), part = card.querySelector(".counter-part");
    const base = card.querySelector(".counter-assignment"), icon = card.querySelector("svg");
    const bounds = card.getBoundingClientRect(), heading = title.getBoundingClientRect();
    const shape = icon.getBoundingClientRect(), line = base.getBoundingClientRect();
    const fraction = part?.getBoundingClientRect();
    const style = getComputedStyle(card);
    return {
      id: button.dataset.key, title: title.innerText, part: part?.innerText ?? "", base: base.innerText,
      count: button.querySelector(".state").innerText.split("/")[0], aria: card.getAttribute("aria-label"),
      face: style.backgroundColor, ink: style.color, shape: icon.querySelector("path").getAttribute("d") === view.wildcat,
      stacked: heading.bottom <= shape.top && shape.bottom <= line.top && line.bottom < bounds.bottom,
      ...(part && { right: bounds.right - fraction.right, top: fraction.top - bounds.top,
        gap: fraction.left - heading.right, offset: fraction.bottom - heading.bottom })
    };
  });
  view.detail = document.getElementById("selection-detail").innerText;
  view.label = document.querySelector("#selection-title .unit-counter")?.getAttribute("aria-label");
  return view;
}

module.exports = { instrument, sample };
