"use strict";

// Map viewport and distance measurement from the consolidated IC 004 interface.
const EskivoskiInterface = (() => {
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

  function createMapViewport(canvas, size, { maxZoom = 5 * Math.exp(.18 * 3) } = {}) {
    const camera = { zoom: 1, x: 0, y: 0 };
    const mapSize = { left: -8, right: size.width + 8, top: -7, bottom: size.height + 7 };

    function fitMapScale() {
      return Math.min((canvas.width - 24) / (mapSize.right - mapSize.left),
        (canvas.height - 16) / (mapSize.bottom - mapSize.top));
    }

    function cameraBounds(scale) {
      return {
        x: Math.max(0, (size.width - canvas.width / scale) / 2),
        y: Math.max(0, (size.height - canvas.height / scale) / 2)
      };
    }

    function projection() {
      const width = canvas.width, height = canvas.height;
      const scale = fitMapScale() * camera.zoom;
      const x = width / 2 + (camera.x - size.width / 2) * scale;
      const y = height / 2 + (camera.y - size.height / 2) * scale;
      return { scale, x, y, to: p => ({ x: x + p.x * scale, y: y + p.y * scale }) };
    }

    function syncCanvasSize() {
      const width = canvas.clientWidth || canvas.width;
      const height = canvas.clientHeight || canvas.height;
      if (width !== canvas.width) canvas.width = width;
      if (height !== canvas.height) canvas.height = height;
    }

    function cursorPosition(event) {
      const rect = canvas.getBoundingClientRect();
      return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height };
    }

    function mapPosition(p) {
      const t = projection();
      return { x: (p.x - t.x) / t.scale, y: (p.y - t.y) / t.scale };
    }

    function zoomAt(factor, cursor, resetZoom, renderMap) {
      const zoom = Math.max(1, Math.min(maxZoom, camera.zoom * factor));
      if (zoom === camera.zoom) return;
      if (zoom === 1) {
        resetZoom();
        return;
      }
      const anchor = mapPosition(cursor);
      const scale = fitMapScale() * zoom;
      camera.zoom = zoom;
      camera.x = size.width / 2 - anchor.x + (cursor.x - canvas.width / 2) / scale;
      camera.y = size.height / 2 - anchor.y + (cursor.y - canvas.height / 2) / scale;
      // Preserve the anchor even when the map has to extend into the margins.
      renderMap();
    }



    function zoomWithWheel(event, resetZoom, renderMap) {
      event.preventDefault();
      syncCanvasSize();
      const factor = Math.exp(-event.deltaY * (event.deltaMode ? .045 : .0018));
      zoomAt(factor, cursorPosition(event), resetZoom, renderMap);
    }

    function zoomWithButton(factor, resetZoom, renderMap) {
      syncCanvasSize();
      zoomAt(factor, { x: canvas.width / 2, y: canvas.height / 2 }, resetZoom, renderMap);
    }

    function panTo(pan, cursor) {
      const scale = projection().scale;
      const x = pan.x + (cursor.x - pan.start.x) / scale;
      const y = pan.y + (cursor.y - pan.start.y) / scale;
      const bounds = cameraBounds(scale);
      // Allow an existing margin to shrink smoothly after a cursor-anchored zoom.
      camera.x = Math.max(Math.min(-bounds.x, camera.x), Math.min(Math.max(bounds.x, camera.x), x));
      camera.y = Math.max(Math.min(-bounds.y, camera.y), Math.min(Math.max(bounds.y, camera.y), y));
      // Re-anchor on the edge so reversing the drag moves the map immediately.
      if (camera.x !== x || camera.y !== y) {
        pan.start = cursor;
        pan.x = camera.x;
        pan.y = camera.y;
      }
    }

    function reset() {
      Object.assign(camera, { zoom: 1, x: 0, y: 0 });
    }

    return { camera, reset, cameraBounds, projection, syncCanvasSize, cursorPosition, mapPosition, zoomWithWheel, zoomWithButton, panTo };
  }

  function paintMeasure(measure, t, { line, caption, label, language }) {
    if (!measure) return;
    const [start, end] = measure;
    line(measure, t, "#704725", true);
    const mid = t.to({ x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 });
    const amount = new Intl.NumberFormat(language, { maximumFractionDigits: 1, minimumFractionDigits: 1 })
      .format(distance(start, end));
    caption(label(amount), { x: mid.x + 6, y: mid.y - 8 }, "#704725", 13);
  }

  return { createMapViewport, paintMeasure };
})();
