// Original schematic coastline. Points are [longitude, latitude] in degrees.
// The grid, coastline and all leader endpoints use the same local projection.
const england = [
  [-8,56],[1.7,56],[1.76,52.46],[1.59,52.1],[1.32,51.94],[1.24,51.94],
  [1.28,51.87],[1.13,51.79],[.96,51.81],[.91,51.75],[.96,51.73],[.94,51.62],
  [.76,51.61],[.94,51.58],[.79,51.53],[.58,51.52],[.45,51.49],[.26,51.46],
  [.48,51.47],[.72,51.48],[.72,51.43],[.59,51.39],[.75,51.4],[.8,51.44],
  [.93,51.42],[.96,51.36],[1.16,51.37],[1.38,51.4],[1.45,51.38],[1.42,51.33],
  [1.36,51.31],[1.4,51.22],[1.37,51.16],[1.31,51.12],[1.17,51.08],[1.04,51.07],
  [.98,51.02],[.98,50.96],[.97,50.91],[.84,50.94],[.76,50.94],[.6,50.85],
  [.37,50.81],[.24,50.74],[.11,50.76],[.04,50.79],[-.12,50.82],[-.31,50.83],
  [-.57,50.79],[-.79,50.72],[-.9,50.77],[-1.03,50.78],[-1.17,50.79],
  [-1.33,50.85],[-1.42,50.87],[-1.55,50.72],[-1.73,50.73],[-1.94,50.67],
  [-1.96,50.59],[-2.2,50.59],[-2.43,50.63],[-2.45,50.5],[-2.52,50.62],[-2.96,50.72],
  [-3.45,50.58],[-3.61,50.21],[-5,50],[-8,50]
];
const france = [
  [-3,48],[-1.7,49.7],[-1.25,49.69],[-1.1,49.35],[-.3,49.28],[.1,49.36],
  [.1,49.52],[.15,49.68],[.38,49.76],[.98,49.92],[1.42,50.07],[1.54,50.18],
  [1.63,50.2],[1.53,50.22],[1.56,50.37],[1.61,50.37],[1.56,50.4],[1.58,50.51],
  [1.62,50.54],[1.58,50.55],[1.56,50.71],[1.61,50.78],[1.58,50.87],[1.66,50.89],
  [1.71,50.95],[1.86,50.97],[1.96,51],[2.12,51.01],[2.36,51.05],[2.55,51.09],
  [3.2,51.33],[5,52],[8,52],[8,48]
];
const wight = [[-1.58,50.66],[-1.3,50.77],[-1.08,50.68],[-1.28,50.57]];
const thames = [[-.65,51.46],[-.49,51.4],[-.32,51.48],[-.23,51.46],[-.13,51.5],
  [-.08,51.51],[0,51.49],[.08,51.51],[.17,51.49],[.26,51.46]];

function draw(surface, pins, zoom) {
  const width = surface.clientWidth;
  const height = surface.clientHeight;
  const canvas = surface.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const ratio = Math.min(devicePixelRatio, 2, 4096 / width, 3072 / height);
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  ctx.scale(ratio, ratio);
  const css = getComputedStyle(surface);
  const color = key => css.getPropertyValue("--" + key);
  const lons = pins.map(pin => pin.point.lon);
  const lats = pins.map(pin => pin.point.lat);
  const west = Math.min(-.36, ...lons), east = Math.max(2.15, ...lons);
  const north = Math.max(51.62, ...lats), south = Math.min(50.65, ...lats);
  const aspect = Math.cos(51 * Math.PI / 180);
  const scale = Math.min((width - 72 * zoom) / ((east - west) * aspect), (height - 72 * zoom) / (north - south));
  const x = lon => width / 2 + (lon - (west + east) / 2) * scale * aspect;
  const y = lat => height / 2 - (lat - (north + south) / 2) * scale;
  function line(points, stroke, weight, fill) {
    ctx.beginPath();
    for (const [lon, lat] of points) ctx.lineTo(x(lon), y(lat));
    ctx.lineWidth = weight;
    ctx.strokeStyle = color(stroke);
    if (fill) {
      ctx.closePath();
      ctx.fillStyle = color(fill);
      ctx.fill();
    }
    ctx.stroke();
  }
  ctx.lineJoin = "round";
  for (const coast of [england, wight, france]) {
    // Narrow, parallel tints like the water lines on a printed chart.
    line(coast, "shoal", 17, "land");
    line(coast, "sea", 14, "land");
    line(coast, "shoal", 10, "land");
    line(coast, "sea", 7, "land");
    line(coast, "shoal", 5, "land");
    line(coast, "coast", 1.6, "land");
  }
  line(thames, "coast", zoom);
  const step = zoom === 1 ? .5 : zoom === 2 ? .25 : .125;
  ctx.font = "bold 13px Arial";
  ctx.fillStyle = color("cartography");
  ctx.textAlign = "center";
  for (let lon = Math.floor(west) - 5; lon < east + 5; lon += step) {
    line([[lon, south - 5], [lon, north + 5]], "grid", 1);
    if (x(lon) > 65 && x(lon) < width - 35 && lon % (step * 2) === 0) {
      ctx.fillText(Math.abs(lon) + "°" + (lon < 0 ? "W" : lon ? "E" : ""), x(lon), 19);
    }
  }
  for (let lat = Math.floor(south) - 5; lat < north + 5; lat += step) {
    line([[west - 5, lat], [east + 5, lat]], "grid", 1);
    if (width > 380 && y(lat) > 72 && y(lat) < height - 12 && lat % (step * 2) === 0) {
      ctx.fillText(lat + "°N", 32, y(lat) - 4);
    }
  }
  ctx.fillText("N", 26, 19);
  ctx.beginPath();
  ctx.moveTo(26, 23);
  ctx.lineTo(34, 52);
  ctx.lineTo(26, 44);
  ctx.lineTo(18, 52);
  ctx.fill();

  const boxes = [{ left: 0, top: 0, right: 36, bottom: 52 }];
  for (const { point } of pins) {
    const px = x(point.lon), py = y(point.lat);
    boxes.push({ left: px - 3, top: py - 3, right: px + 3, bottom: py + 3 });
  }
  function free(left, top, w, h) {
    return left >= 8 && top >= 8 && left + w <= width - 8 && top + h <= height - 8 &&
      boxes.every(b => left + w + 9 < b.left || left > b.right + 9 || top + h + 9 < b.top || top > b.bottom + 9);
  }
  const selected = [];
  // Prefer the nearest open spot, including when two independent groups share a base.
  for (const { node, point } of pins) {
    const w = node.offsetWidth, h = node.offsetHeight;
    const px = x(point.lon), py = y(point.lat);
    let best = Infinity, left = 0, top = 0;
    for (let row = 30; row <= height - h - 10; row += 8) {
      for (let col = width > 380 ? 60 : 10; col <= width - w - 10; col += 8) {
        const d = (col + w / 2 - px) ** 2 + (row + h / 2 - py) ** 2;
        if (d < best && free(col, row, w, h)) {
          left = col;
          top = row;
          best = d;
        }
      }
    }
    node.style.left = left + "px";
    node.style.top = top + "px";
    boxes.push({ left, top, right: left + w, bottom: top + h });
    ctx.strokeStyle = ctx.fillStyle = color("ink");
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineTo(left + w / 2, top + h / 2);
    ctx.stroke();
    ctx.beginPath();
    const radius = 4;
    ctx.arc(px, py, radius, 0, 2 * Math.PI);
    ctx.fill();
    // Keep the entire leader visible when framing a displaced selection.
    if (node.getAttribute("aria-pressed") === "true") {
      selected.push({ left: Math.min(left, px - radius), right: Math.max(left + w, px + radius),
        top: Math.min(top, py - radius), bottom: Math.max(top + h, py + radius) });
    }
  }
  const towns = [["London", -.13, 51.51], ["Dover", 1.31, 51.13], ["Eastbourne", .28, 50.77],
    ["Brighton", -.14, 50.82], ["Canterbury", 1.08, 51.28], ["Hastings", .58, 50.86],
    ["Folkestone", 1.17, 51.08], ["Rye", .73, 50.95], ["Boulogne", 1.61, 50.73]];
  ctx.fillStyle = color("cartography");
  for (const [name, lon, lat] of towns.slice(0, zoom * 3)) {
    if (pins.some(pin => pin.point.label === name)) continue;
    const w = ctx.measureText(name).width;
    const left = x(lon) - w / 2, top = y(lat) - 20;
    if (left < 54 || top < 26 || !free(left, top, w, 24)) continue;
    boxes.push({ left, top, right: left + w, bottom: top + 24 });
    ctx.fillRect(x(lon) - 2, y(lat) - 2, 4, 4);
    ctx.strokeStyle = color("land");
    ctx.lineWidth = 3;
    ctx.strokeText(name, x(lon), y(lat) - 7);
    ctx.fillText(name, x(lon), y(lat) - 7);
  }
  return selected;
}

// Show the same geographic sheet before a seat projection is available.
export function overview(surface) {
  const paint = () => draw(surface, [], 1);
  return watch(surface, paint);
}

function watch(target, layout) {
  const observer = new ResizeObserver(layout);
  const palette = new MutationObserver(layout);
  return {
    connect() {
      layout();
      observer.observe(target);
      palette.observe(document.documentElement, { attributeFilter: ["class"] });
    },
    disconnect() {
      observer.disconnect();
      palette.disconnect();
    }
  };
}

function centered(boxes, near, far, available) {
  const start = Math.min(...boxes.map(box => box[near]));
  const end = Math.max(...boxes.map(box => box[far]));
  if (end - start + 20 <= available) return (start + end - available) / 2;
  const last = boxes.at(-1);
  return (last[near] + last[far] - available) / 2;
}

export function operationsChart(pins, { button, element, presentation, text }) {
  const panel = element("section", "", "panel map");
  const bar = element("div", "", "map-bar");
  const viewport = element("div", "", "viewport");
  viewport.setAttribute("role", "region");
  viewport.setAttribute("aria-label", text("chart"));
  viewport.dataset.focus = "chart";
  const surface = element("div", "", "surface");
  const canvas = element("canvas");
  canvas.setAttribute("aria-hidden", "true");
  surface.append(canvas);
  for (const { node, kind, point } of pins) {
    node.className = "pin " + kind;
    node.title = point.label + " · " + point.lat + "°, " + point.lon + "°";
    if (node.tagName === "BUTTON") node.setAttribute("aria-description", node.title);
    surface.append(node);
  }
  viewport.append(surface);
  const level = element("span");
  level.setAttribute("role", "status");
  function zoomButton(key, symbol, delta) {
    const control = button(symbol, () => {
      const factor = (presentation.zoom + delta) / presentation.zoom;
      const left = viewport.scrollLeft * factor + viewport.clientWidth * (factor - 1) / 2;
      const top = viewport.scrollTop * factor + viewport.clientHeight * (factor - 1) / 2;
      presentation.zoom += delta;
      layout({ left, top });
      if (control.disabled) (delta > 0 ? minus : plus).focus({ preventScroll: true });
    });
    control.dataset.focus = key;
    control.setAttribute("aria-label", text(key));
    return control;
  }
  const minus = zoomButton("out", "−", -1);
  const plus = zoomButton("in", "+", 1);
  bar.append(element("h2", text("chart")), minus, level, plus);
  panel.append(bar, viewport, element("p", text("rules"), "hint"));
  let width, height;
  function layout(zoomCenter) {
    const z = presentation.zoom;
    minus.disabled = z === 1;
    plus.disabled = z === 3;
    if (level.textContent !== z + "×") level.textContent = z + "×";
    viewport.tabIndex = z > 1 ? 0 : -1;
    surface.dataset.zoom = z;
    surface.style.width = z * 100 + "%";
    surface.style.height = z * 100 + "%";
    const selected = draw(surface, pins, z);
    // A resize moves pins within the enlarged surface. Preserve manual scroll
    // on initial observation and contrast changes.
    const resized = width !== undefined && (width !== viewport.clientWidth || height !== viewport.clientHeight);
    width = viewport.clientWidth;
    height = viewport.clientHeight;
    if (selected.length && (zoomCenter || resized)) {
      viewport.scrollTo(centered(selected, "left", "right", width), centered(selected, "top", "bottom", height));
    } else if (zoomCenter) viewport.scrollTo(zoomCenter);
  }
  const watcher = watch(viewport, () => layout());
  return {
    panel,
    connect() {
      watcher.connect();
      viewport.scrollTo(presentation.left, presentation.top);
    },
    disconnect() {
      watcher.disconnect();
      presentation.left = viewport.scrollLeft;
      presentation.top = viewport.scrollTop;
    }
  };
}
