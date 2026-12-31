// Camera distances are in the seat's native NM. All drawing and picking use
// CSS pixels, independently of the resolution of the backing canvas.
export const zoomStep = Math.exp(.18);
const maxZoom = 5 * Math.exp(.18 * 3);
export const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export const inside = (p, size) => p.x >= 0 && p.x <= size.width && p.y >= 0 && p.y <= size.height;

export function compassBearing(from, to) {
  const east = to.x - from.x, north = from.y - to.y;
  if (!east && !north) return null;
  // Round the same half-circle in both directions so reciprocals differ by exactly 180°.
  const reverse = east < 0 || (east === 0 && north < 0);
  const angle = Math.atan2(reverse ? -east : east, reverse ? -north : north);
  return (Math.round(angle * 180 / Math.PI) + (reverse ? 180 : 0)) % 360;
}

// Only absorb round-off at a map edge. Leave points outside for validation.
function edge(n, limit) {
  const tolerance = 16 * Number.EPSILON * limit;
  return Math.abs(n) <= tolerance ? 0 : Math.abs(n - limit) <= tolerance ? limit : n;
}

export function createCamera(canvas) {
  let map, width, height, fit;
  let zoom = 1, x = 0, y = 0;

  function reset() {
    zoom = 1;
    x = y = 0;
  }
  function resize(size) {
    const changed = canvas.clientWidth !== width || canvas.clientHeight !== height;
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    map = size;
    fit = Math.min((width - 24) / (map.width + 16), (height - 16) / (map.height + 14));
    return changed;
  }
  function cursor(event) {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * width / rect.width,
      y: (event.clientY - rect.top) * height / rect.height };
  }
  function projection() {
    const scale = fit * zoom;
    const left = width / 2 + (x - map.width / 2) * scale;
    const top = height / 2 + (y - map.height / 2) * scale;
    return {
      width, height, scale,
      to: p => ({ x: left + p.x * scale, y: top + p.y * scale }),
      from: p => ({ x: edge((p.x - left) / scale, map.width), y: edge((p.y - top) / scale, map.height) })
    };
  }
  function center(point) {
    x = map.width / 2 - point.x;
    y = map.height / 2 - point.y;
  }
  function zoomAt(factor, point = { x: width / 2, y: height / 2 }) {
    const next = Math.max(1, Math.min(maxZoom, zoom * factor));
    if (next === zoom) return;
    if (next === 1) return reset();
    const anchor = projection().from(point);
    zoom = next;
    center(anchor);
    x += (point.x - width / 2) / (fit * zoom);
    y += (point.y - height / 2) / (fit * zoom);
  }
  // An edge focus or cursor zoom may leave a margin. Pan can reduce it,
  // never enlarge it. Incremental deltas let a reverse drag move immediately.
  function pan(dx, dy) {
    const scale = fit * zoom;
    function move(value, delta, extent, pixels) {
      const bound = Math.max(0, (extent - pixels / scale) / 2);
      return Math.max(Math.min(-bound, value), Math.min(Math.max(bound, value), value + delta / scale));
    }
    x = move(x, dx, map.width, width);
    y = move(y, dy, map.height, height);
  }
  return { resize, cursor, projection, reset, center, zoomAt, pan };
}
