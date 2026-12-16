"use strict";

// Observe the browser's real canvas calls. Core responses and the shipped
// scripts still reach the page unchanged. Keep only the current map paint.
function observeChart() {
  const proto = CanvasRenderingContext2D.prototype;
  const { fillRect, fillText, beginPath, moveTo, lineTo, stroke } = proto;
  const paint = window.g03Chart = { labels: [], lines: [] };
  let path;

  proto.fillRect = function (x, y, width, height) {
    if (this.canvas.id === "map" && x === 0 && y === 0 &&
        width === this.canvas.width && height === this.canvas.height) {
      paint.background = this.fillStyle;
      paint.labels = [];
      paint.lines = [];
    }
    return fillRect.apply(this, arguments);
  };
  proto.fillText = function (text, x, y) {
    if (this.canvas.id === "map") paint.labels.push({ text, x, y, font: this.font, ink: this.fillStyle });
    return fillText.apply(this, arguments);
  };
  proto.beginPath = function () {
    if (this.canvas.id === "map") path = [];
    return beginPath.apply(this, arguments);
  };
  proto.moveTo = function (x, y) {
    if (this.canvas.id === "map") path?.push({ x, y });
    return moveTo.apply(this, arguments);
  };
  proto.lineTo = function (x, y) {
    if (this.canvas.id === "map") path?.push({ x, y });
    return lineTo.apply(this, arguments);
  };
  proto.stroke = function () {
    if (this.canvas.id === "map" && path?.length === 2) paint.lines.push(path);
    return stroke.apply(this, arguments);
  };
}

module.exports = { observeChart };
