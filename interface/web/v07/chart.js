import { distance, inside } from "./camera.js";

// Decorative half-degree graticule only. The frame, scale and every order
// stay in native NM relative to the projected island.
function frame(ctx, t, map, anchor, ink) {
  const { x, y } = t.to({ x: 0, y: 0 });
  const w = map.width * t.scale, h = map.height * t.scale;
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.globalAlpha = .3;
  ctx.lineWidth = .65;
  ctx.beginPath();
  const lat = 28 + 12 / 60, lon = -(177 + 22 / 60);
  const miles = 60 * Math.cos(lat * Math.PI / 180);
  for (let l = Math.ceil((lon - anchor.x / miles) * 2) / 2; l < lon + (map.width - anchor.x) / miles; l += .5) {
    const px = x + (anchor.x + (l - lon) * miles) * t.scale;
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + h);
  }
  for (let l = Math.ceil((lat - (map.height - anchor.y) / 60) * 2) / 2; l < lat + anchor.y / 60; l += .5) {
    const py = y + (anchor.y - (l - lat) * 60) * t.scale;
    ctx.moveTo(x, py);
    ctx.lineTo(x + w, py);
  }
  ctx.stroke();
  ctx.globalAlpha = .44;
  ctx.lineWidth = 1;
  ctx.strokeRect(x, y, w, h);
  ctx.beginPath();
  for (let i = 10; i < map.width; i += 10) {
    const px = x + i * t.scale, tick = i % 50 ? 3 : 7;
    ctx.moveTo(px, y);
    ctx.lineTo(px, y + tick);
    ctx.moveTo(px, y + h);
    ctx.lineTo(px, y + h - tick);
  }
  for (let i = 10; i < map.height; i += 10) {
    const py = y + i * t.scale, tick = i % 50 ? 3 : 7;
    ctx.moveTo(x, py);
    ctx.lineTo(x + tick, py);
    ctx.moveTo(x + w, py);
    ctx.lineTo(x + w - tick, py);
  }
  ctx.stroke();
  ctx.restore();
}

function compass(ctx, ui) {
  ctx.save();
  ctx.translate(24, 36);
  ctx.strokeStyle = ui["map-ink"];
  for (let i = 0; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(0, i ? -10 : -13);
    ctx.lineTo(3, 0);
    ctx.lineTo(0, 3);
    ctx.lineTo(-3, 0);
    ctx.closePath();
    ctx.fillStyle = i % 2 ? ui.ocean : ui["map-ink"];
    ctx.fill();
    ctx.stroke();
    ctx.rotate(Math.PI / 2);
  }
  ctx.restore();
}

function line(ctx, points, color, dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.beginPath();
  for (const p of points) ctx.lineTo(p.x, p.y);
  ctx.stroke();
  ctx.restore();
}

function ring(ctx, p, radius, color, dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.restore();
}

function sector(ctx, t, { zone, side }, anchor, patrol, ui) {
  const { inner, outer, axis, half } = zone;
  const p = t.to(anchor);
  ctx.save();
  ctx.beginPath();
  ctx.arc(p.x, p.y, outer * t.scale, axis - half, axis + half);
  ctx.arc(p.x, p.y, inner * t.scale, axis + half, axis - half, true);
  ctx.closePath();
  ctx.fillStyle = side === "us" ? "#daeaf8" : "#deefe3";
  ctx.fill();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = ui[side];
  ctx.stroke();
  ctx.restore();
  if (patrol) ring(ctx, p, distance(anchor, patrol.pos) * t.scale, "#6287a7", [3, 4]);
}

function atoll(ctx, assets, scale) {
  const { atoll: paths, geometry, palette: { atoll: colors } } = assets;
  ctx.save();
  ctx.scale(scale, scale);
  ctx.lineWidth = .85 / scale;
  for (const [path, fill, border] of [
    [geometry[paths.outline].path, colors.reef, colors.reefInk],
    [paths.lagoon, colors.lagoon],
    [paths.islands, colors.land, colors.landInk]
  ]) {
    const shape = new Path2D(path);
    ctx.fillStyle = fill;
    ctx.fill(shape);
    if (border) {
      ctx.strokeStyle = border;
      ctx.stroke(shape);
    }
  }
  ctx.lineWidth = .7 / scale;
  ctx.strokeStyle = colors.runway;
  ctx.stroke(new Path2D(paths.runways));
  ctx.restore();
}

function symbol(ctx, assets, sprite) {
  const { unit, p, color, scale, ship, heading, compact } = sprite;
  const { counters, ui } = assets.palette;
  ctx.save();
  ctx.translate(p.x, p.y);
  ctx.strokeStyle = ctx.fillStyle = color;
  if (unit.island) {
    atoll(ctx, assets, scale);
  } else {
    // M07-18 replaces these preview faces. Use a silhouette where the face
    // would overwrite its neighbour. Never shift the geographic hit point.
    if (ship && !compact) {
      ctx.fillStyle = counters.surface.face;
      ctx.beginPath();
      ctx.roundRect(-18, -18, 36, 36, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = counters.surface.ink;
      ctx.font = "bold 8px Segoe UI";
      ctx.textAlign = "center";
      ctx.fillText(unit.counter?.designation || "", 0, -9, 33);
      ctx.fillText(unit.counter?.formation || "", 0, 15, 33);
    }
    const icon = assets.symbols[unit.counter?.typeId || "ww2-pacific." + unit.id];
    if (icon) {
      const path = new Path2D(assets.geometry[icon.shape].path);
      ctx.rotate(heading ?? 0);
      ctx.scale(scale, scale);
      if (!ship || compact) {
        ctx.strokeStyle = ui.ocean;
        ctx.lineWidth = 1.5 / scale;
        ctx.stroke(path);
      }
      ctx.fill(path);
    } else {
      ctx.setLineDash(unit.live ? [] : [3, 3]);
      ctx.strokeRect(-8, -8, 16, 16);
    }
  }
  ctx.restore();
}

const covers = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const around = ({ x, y }, r) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 });

function caption(ctx, text, x, y, color, size, ocean) {
  ctx.save();
  ctx.font = "600 " + size + "px system-ui";
  ctx.lineWidth = 3.5;
  ctx.strokeStyle = ocean;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
  ctx.restore();
}

// Reserve symbol and instrument bounds first. A crowded chart can omit a
// caption. Selection gets first choice, and the roster retains all names.
function labels(ctx, t, sprites, reserved, ui, tr) {
  const taken = [...reserved, ...sprites.map(s => around(s.p, s.radius))];
  for (const sprite of sprites.slice().reverse()) {
    const { p, radius, unit, ship, color, scale } = sprite;
    if (!(ship || unit.island) || !unit.name || !inside(p, t)) continue;
    if (ship && !sprite.compact && unit.counter?.designation === unit.name) continue;
    function place(text, size, candidates) {
      ctx.font = "600 " + size + "px system-ui";
      const w = Math.ceil(ctx.measureText(text).width) + 6, h = size + 6;
      for (const [x, y] of candidates(w, h)) {
        const box = { x, y, w, h };
        if (x < 2 || y < 2 || x + w > t.width - 2 || y + h > t.height - 2 ||
            taken.some(other => covers(box, other))) continue;
        caption(ctx, text, x + 3, y + size + 1, color, size, ui.ocean);
        taken.push(box);
        return box;
      }
    }
    const gap = radius + 1;
    sprite.label = place(unit.name, unit.island ? 14 : 13, (w, h) => {
      const right = p.x + gap, left = p.x - gap - w;
      const above = p.y - gap - h, below = p.y + gap;
      const middle = Math.max(2, Math.min(t.width - w - 2, p.x - w / 2));
      const y = p.y - (unit.island ? 5 * scale : 7) - 14;
      const aligned = p.y - h / 2;
      return [[right, y], [left, y], [right, aligned], [left, aligned], [middle, above], [middle, below],
        [right, p.y], [left, p.y], [right, above], [left, above], [right, below], [left, below],
        [middle, above - 8], [middle, below + 8], [left - 8, aligned], [right + 8, aligned]];
    });
    if (unit.island && t.scale >= 8) {
      place(tr("sandIsland"), 10, w => [[p.x - gap - w, p.y + 7 * scale - 11]]);
      place(tr("easternIsland"), 10, () => [[p.x + 2 * scale, p.y + gap]]);
    }
  }
}

export function hitAt(sprites, cursor) {
  let nearest, best = Infinity;
  for (const s of sprites) {
    const d = distance(s.p, cursor);
    if (s.ship && !s.compact ? Math.max(Math.abs(s.p.x - cursor.x), Math.abs(s.p.y - cursor.y)) <= 18 :
        d <= s.radius) {
      if (d <= best) { best = d; nearest = s; }
    }
  }
  return nearest ?? sprites.find(s => s.label && covers(s.label, around(cursor, .01)));
}

export function paintChart(canvas, t, model, assets, selected, overlay, tr) {
  const { map, bases, flights, contacts, side, phase } = model;
  const { measure, patrols, drag, search } = overlay;
  const { ui } = assets.palette;
  const { width, height, scale } = t;
  const w = Math.round(width * devicePixelRatio), h = Math.round(height * devicePixelRatio);
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
  ctx.fillStyle = ui.ocean;
  ctx.fillRect(0, 0, width, height);
  const anchor = bases.midway.pos, ink = ui["map-ink"];
  const marker = Math.min(1.2, Math.max(.83, width / 900));
  frame(ctx, t, map, anchor, ink);
  if (phase === "setup" && model.zone) sector(ctx, t, model, anchor, patrols.values().next().value, ui);
  if (search) {
    for (const path of [search.left, search.right, ...search.tracks]) {
      line(ctx, [search.center[0], ...path].map(t.to), ui[side], [4, 4]);
    }
    line(ctx, search.center.map(t.to), ui[side]);
    for (const point of search.center.slice(1)) ring(ctx, t.to(point), 3, ink);
  }
  compass(ctx, ui);
  caption(ctx, "N", 19, 20, ink, 12, ui.ocean);
  const miles = scale > 8 ? 5 : scale > 4 ? 10 : 20;
  const y = height - 24, end = 18 + miles * scale;
  line(ctx, [{ x: 18, y }, { x: end, y }], ink);
  for (const x of [18, end]) line(ctx, [{ x, y: y - 3 }, { x, y: y + 3 }], ink);
  const nm = amount => tr("mapScale").replace("{0}", amount);
  caption(ctx, nm(miles), 18, y + 15, ink, 11, ui.ocean);
  const reserved = [{ x: 10, y: 6, w: 28, h: 44 }, { x: 14, y: y - 5, w: Math.max(55, end), h: 28 }];
  const sprites = [];
  for (const unit of Object.values(bases)) {
    if (!unit.island && unit.hp <= 0) continue;
    const pos = drag?.valid && drag.cmd.id === unit.id ? drag.cmd.pos : unit.pos;
    const size = unit.island ? Math.max(1.12 * marker, Math.min(2.2, scale / 5)) : 1;
    sprites.push({ unit, pos, p: t.to(pos), color: unit.island ? ui.land : ui[unit.side],
      ship: !unit.island, scale: unit.island ? size : .82, radius: 18 * size });
  }
  const ships = sprites.filter(s => s.ship);
  for (const s of ships) {
    if (ships.some(o => o !== s && covers(around(o.p, 18), around(s.p, 18)))) {
      s.compact = true;
      s.scale = .52;
      s.radius = 10;
    }
  }
  for (const unit of Object.values(flights)) {
    const opening = drag?.valid && drag.cmd.id === unit.id ? drag.preview : patrols.get(unit.id);
    if (opening && selected.has(unit.id)) line(ctx, [opening.pos, opening.aim].map(t.to), ui[side], [4, 4]);
    for (const e of opening ? [opening] : unit.elements.filter(e => e.status === "air")) {
      sprites.push({ unit, pos: e.pos, p: t.to(e.pos), heading: e.heading, color: ui[side],
        scale: opening ? .96 * marker * .75 : .48, radius: opening ? 17 * marker : 12 });
    }
  }
  for (const unit of contacts) {
    if (!unit.pos || unit.sunk || unit.eliminated) continue;
    sprites.push({ unit, pos: unit.pos, p: t.to(unit.pos), color: ui[side === "jp" ? "us" : "jp"],
      radius: 10, scale: .48 });
  }
  sprites.sort((a, b) => Number(selected.has(a.unit.id)) - Number(selected.has(b.unit.id)));
  for (const s of sprites) {
    symbol(ctx, assets, s);
    if (selected.has(s.unit.id)) ring(ctx, s.p, s.radius + 1, ui.selection);
  }
  labels(ctx, t, sprites, reserved, ui, tr);
  if (drag && !drag.valid) ring(ctx, t.to(drag.cmd.pos), 12, "#a13d2f", [3, 2]);
  if (measure) {
    const [a, b] = measure.map(t.to);
    line(ctx, [a, b], "#704725", [5, 4]);
    const amount = new Intl.NumberFormat(document.documentElement.lang,
      { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(distance(...measure));
    ctx.font = "600 13px system-ui";
    const x = Math.max(4, Math.min(width - ctx.measureText(nm(amount)).width - 4, (a.x + b.x) / 2 + 6));
    caption(ctx, nm(amount), x, Math.max(15, (a.y + b.y) / 2 - 8), "#704725", 13, ui.ocean);
  }
  return sprites;
}
