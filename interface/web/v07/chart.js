import { distance, inside } from "./camera.js";
import { shipCardSize, unitStacks } from "./stacks.js";
import { reportedClass } from "./reports.js";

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

const half = shipCardSize / 2;

export function symbolId(unit) {
  // An opaque contact ID never identifies a silhouette. Only use what the
  // seat has actually observed, falling back to the reported ship class.
  if (unit.kind === "naval" && unit.unitType && unit.label) {
    const key = unit.label.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
    if (["akagi", "kaga", "soryu", "hiryu", "tone", "chikuma", "enterprise", "hornet", "yorktown"].includes(key)) {
      return "ww2-pacific." + key;
    }
  }
  const key = unit.type || unit.unitType || reportedClass(unit) || (unit.kind === "naval" || unit.kind === "air" ? "" : unit.id);
  return unit.counter?.typeId ?? "ww2-pacific." + key.replace(/Scout$/, "-scout");
}

export function resolveIcon(assets, id) {
  if (id === "ww2-pacific.carrier" || id === "ww2-pacific.cruiser") return { shape: id.split(".")[1] };
  return assets.symbols[id];
}

export function shipLabel(unit) {
  if (unit.island || unit.side === "jp") return [unit.name, ""];
  return [unit.counter?.designation || unit.name, unit.counter?.formation || ""];
}

function shipCard(ctx, sprite, { counters, ui }) {
  const [code, footer] = sprite.card ?? shipLabel(sprite.unit);
  if (sprite.stale) ctx.setLineDash([3, 2]);
  ctx.fillStyle = counters.surface.face;
  ctx.beginPath();
  ctx.roundRect(-half, -half, shipCardSize, shipCardSize, 4);
  ctx.fill();
  ctx.strokeStyle = sprite.selected ? ui.selection : sprite.color;
  ctx.lineWidth = sprite.selected ? 2 : 1;
  ctx.stroke();
  ctx.fillStyle = counters.surface.ink;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = "750 8.5px system-ui";
  ctx.fillText(code, 0, -11, shipCardSize - 5);
  if (footer) {
    ctx.font = "700 7.5px system-ui";
    ctx.fillText(footer, 0, 11, shipCardSize - 5);
  } else if (!sprite.mixed) ctx.translate(0, 4);
}

function silhouette(ctx, assets, shape, scale, outline) {
  ctx.save();
  ctx.scale(scale, scale);
  const { path, detail } = assets.geometry[shape];
  const body = new Path2D(path);
  ctx.strokeStyle = outline;
  ctx.lineJoin = "round";
  ctx.lineWidth = 1.5 / scale;
  ctx.stroke(body);
  ctx.fill(body);
  if (detail) ctx.stroke(new Path2D(detail));
  ctx.restore();
}

function symbol(ctx, assets, sprite) {
  const { unit, p, color, scale, ship, heading, selected, engaged, marker } = sprite;
  const { counters, ui } = assets.palette;
  const icon = resolveIcon(assets, sprite.icon ?? symbolId(unit));
  ctx.save();
  ctx.translate(p.x, p.y);
  if (sprite.stale) ctx.globalAlpha *= .75;
  ctx.strokeStyle = ctx.fillStyle = color;
  if (unit?.island) {
    atoll(ctx, assets, scale);
  } else if (icon) {
    if (ship) shipCard(ctx, sprite, assets.palette);
    ctx.setLineDash([]);
    ctx.rotate(heading ?? 0);
    if (sprite.mixed) {
      ctx.translate(0, -1);
      silhouette(ctx, assets, icon.shape, .85, counters.surface.face);
      ctx.translate(0, 10);
      silhouette(ctx, assets, resolveIcon(assets, "ww2-pacific.tone").shape, .82, counters.surface.face);
    } else silhouette(ctx, assets, icon.shape, scale, ship ? counters.surface.face : ui.ocean);
  } else {
    ctx.beginPath();
    ctx.arc(0, 0, assets.missingImage.unknown.dotRadius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  if (selected && !ship) ring(ctx, p, sprite.contact ? sprite.radius + 4 : marker ? 16 * marker : sprite.radius + 1, ui.selection);
  if (!ship && (!icon || sprite.stale)) ring(ctx, p, sprite.radius, color, sprite.stale ? [3, 3] : []);
  if (engaged) ring(ctx, p, 19 * marker, "#ff716d", [2, 3]);
  if (icon?.scout) {
    // The recognition mark stays upright and clear of the rotating wing.
    const { x, radius } = assets.scoutMark;
    const offset = Math.max(x * scale, (17 * scale + radius + 2) / Math.SQRT2);
    ctx.save();
    ctx.beginPath();
    ctx.arc(p.x + offset, p.y - offset, radius, 0, Math.PI * 2);
    ctx.fillStyle = ui.ocean;
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }
}

function airScale(type) {
  if (["zero", "wildcat", "buffalo"].includes(type)) return .8;
  if (["fortress", "marauder", "pby"].includes(type)) return .96;
  if (["kate", "kateScout", "tbd", "avenger"].includes(type)) return .88;
  return .86;
}

// Compact a fight using only visible tracks and own airborne elements.
// The keys are objects from this snapshot. No offset enters a route or order.
function compact(positions, attacker, defender, escort) {
  const angle = (defender.heading ?? attacker.heading ?? 0) + Math.PI / 2;
  const dx = Math.cos(angle), dy = Math.sin(angle), { x, y } = defender.pos;
  const side = (attacker.pos.x - x) * dx + (attacker.pos.y - y) * dy < 0 ? -1 : 1;
  const offset = n => ({ x: x + n * dx, y: y + n * dy });
  positions.set(defender, defender.pos);
  positions.set(attacker, offset(escort ? side * .5 : side));
  if (escort) positions.set(escort, offset(-side * .5));
}

export function projectTracks({ flights, contacts }, selected) {
  const live = new Map(contacts.filter(c => c.live && c.kind === "air" && c.pos && !c.eliminated)
    .map(c => [c.id, c]));
  const positions = new Map(), defenders = new Map();
  for (const g of Object.values(flights)) {
    for (const e of g.elements ?? []) {
      if (e.status !== "air" || !e.engagement || !e.opponents?.length) continue;
      const [first, second] = e.opponents.map(id => live.get(id));
      if (!first) continue;
      if (e.kind === "intercept" && e.target === first.id) {
        compact(positions, e, first, second);
      } else {
        if (!defenders.has(first)) defenders.set(first, []);
        defenders.get(first).push(e);
      }
    }
  }
  for (const [attacker, group] of defenders) {
    const defender = group.find(e => e.kind !== "escort") ?? group[0];
    compact(positions, attacker, defender, group.find(e => e !== defender));
  }
  // Keep a single *observed* fix per air group, never its inferred centroid.
  const sightings = new Map();
  const priority = c => 16 * Number(!!(c.live && (c.mapPos || positions.has(c)))) +
    8 * Number(!!c.eliminated) + 4 * Number(!!c.live) + 2 * Number(selected.has(c.id)) + Number(!!c.unitType);
  for (const c of contacts) {
    const key = c.airGroup ?? c.id, previous = sightings.get(key);
    if (!previous || priority(c) > priority(previous) ||
        priority(c) === priority(previous) && c.seen > previous.seen) sightings.set(key, c);
  }
  return { contacts: [...sightings.values()], positions };
}

// The seat supplies elements in play and airborne samples in a replay frame.
// Keep the original position centroid. Only the direction uses aircraft counts.
export function flightMarks(unit, scout, selected) {
  const air = unit.airborne ?? unit.elements.filter(e => e.status === "air");
  const engaged = e => e.engaged || e.engagement;
  const free = air.filter(e => !engaged(e));
  if (!scout || selected || free.length < 2) return air;
  let x = 0, y = 0, dx = 0, dy = 0;
  for (const e of free) {
    x += e.pos.x;
    y += e.pos.y;
    dx += e.count * Math.cos(e.heading);
    dy += e.count * Math.sin(e.heading);
  }
  // Opposite, equally strong vectors have no resultant direction.
  const heading = Math.hypot(dx, dy) < 1e-9 ? free[0].heading : Math.atan2(dy, dx);
  return [{ pos: { x: x / free.length, y: y / free.length }, heading }, ...air.filter(engaged)];
}

const covers = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const around = ({ x, y }, r) => ({ x: x - r, y: y - r, w: r * 2, h: r * 2 });

// Include the stroke and its antialiased edge around each rendezvous ring.
export const meetingLabelObstacles = (marks, radius) => marks.map(mark => around(mark, radius + 2));

// A fixed number of candidates keeps the work linear in the obstacle count.
// Null leaves the point visible; the order and wave panels also identify it.
export function meetingLabelBox(mark, w, h, width, height, obstacles) {
  if (w + 4 > width || h + 4 > height) return null;
  const maxX = width - w - 2, maxY = height - h - 2;
  const clamp = (n, max) => Math.max(2, Math.min(max, n));
  const xs = [mark.x + 9, mark.x - w - 9, mark.x - w / 2];
  const ys = [mark.y - h - 4, mark.y + 8, mark.y - h / 2];
  for (let i = 0; i <= 8; i++) {
    xs.push(2 + (maxX - 2) * i / 8);
    ys.push(2 + (maxY - 2) * i / 8);
  }
  let best = null, cost = Infinity;
  for (const rawY of ys) for (const rawX of xs) {
    const box = { x: clamp(rawX, maxX), y: clamp(rawY, maxY), w, h };
    if (obstacles.some(other => covers(box, other))) continue;
    const d = Math.hypot(box.x + w / 2 - mark.x, box.y + h / 2 - mark.y);
    if (d < cost) { best = box; cost = d; }
  }
  return best;
}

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
    if (sprite.stack) continue;
    if (!(ship || unit.island || sprite.caption) || !unit.name || !inside(p, t)) continue;
    if (ship && shipLabel(unit)[0] === unit.name &&
        !sprites.some(other => other !== sprite && covers(around(other.p, other.radius),
          { x: p.x - half, y: p.y - half, w: shipCardSize, h: 12 }))) continue;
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
    sprite.label = place(sprite.caption ?? unit.name, sprite.caption ? 11 : unit.island ? 14 : 13, (w, h) => {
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
    if (s.ship ? Math.max(Math.abs(s.p.x - cursor.x), Math.abs(s.p.y - cursor.y)) <= half :
        d <= s.radius) {
      if (d <= best) { best = d; nearest = s; }
    }
  }
  return nearest ?? sprites.find(s => s.label && covers(s.label, around(cursor, .01)));
}

function navalFace(stack, tr) {
  const carriers = stack.units.some(u => u.kind === "carrier");
  const mixed = carriers && stack.units.some(u => u.kind === "cruiser");
  const image = carriers ? (stack.side === "jp" ? "kaga" : "yorktown") : "tone";
  return { stack, p: stack.anchor, ship: true, radius: half, color: stack.color, scale: .88,
    selected: stack.members.some(s => s.selected), card: [tr(mixed ? "naval" : carriers ? "carrier" : "cruiser"), ""],
    icon: "ww2-pacific." + image, mixed };
}

function stackGuides(ctx, stacks, active, ui) {
  for (const stack of stacks) {
    if (!stack.naval) line(ctx, [stack.center, stack.anchor], stack.color);
    if (stack !== active?.stack) continue;
    for (const member of stack.members) {
      const focused = member.unit.id === active.preview;
      if (stack.naval && !focused) continue;
      const color = focused ? ui.selection : "#193039", dash = focused ? [] : [2, 3];
      line(ctx, [stack.center, member.p], color, dash);
      ring(ctx, member.p, member.radius, color, dash);
    }
  }
}

function previewBox({ p, radius }, t, w, groups, active) {
  const h = 20, gap = 4;
  const badges = groups.map(s => around(s.center, 13));
  const blocked = active ? [active.box, ...badges] : badges;
  const marks = [around(p, radius)];
  if (active?.stack.naval) marks.push(around(active.stack.anchor, half));
  const right = p.x + radius + gap, left = p.x - radius - gap - w;
  const preferred = right + w <= t.width - gap ? right : left;
  const clampX = x => Math.max(gap, Math.min(t.width - w - gap, x));
  const clampY = y => Math.max(gap, Math.min(t.height - h - gap, y));
  const xs = [preferred, right, left, p.x - w / 2], ys = [p.y + 3];
  // A list can be flush with a badge. Moving clear of one must also
  // clear the other, including when the candidate hits a viewport edge.
  for (const box of [...marks, ...blocked]) {
    xs.push(box.x - w - gap, box.x + box.w + gap);
    ys.push(box.y - h - gap, box.y + box.h + gap);
  }
  const columns = new Set(xs.map(clampX));
  let best, score = Infinity;
  for (const y of new Set(ys.map(clampY))) {
    for (const x of columns) {
      const box = { x, y, w, h };
      if (blocked.some(b => covers(box, b))) continue;
      const cost = Math.hypot(x - preferred, y - p.y - 3) +
        (marks.some(b => covers(box, b)) ? t.width + t.height : 0);
      if (cost < score) { best = box; score = cost; }
    }
  }
  return best;
}

function hoverLabel(ctx, sprite, t, title, ui, groups, active) {
  const label = title(sprite.unit);
  ctx.save();
  ctx.font = "600 12px system-ui";
  const width = Math.min(t.width - 8, ctx.measureText(label).width + 12);
  const box = previewBox(sprite, t, width, groups, active);
  if (box) {
    const { x, y, w, h } = box;
    ctx.fillStyle = ui.panel;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = ui.text;
    ctx.textBaseline = "middle";
    ctx.fillText(label, x + 6, y + h / 2, w - 12);
  }
  ctx.restore();
}

export function lossMarker(unit) {
  if (!unit) return null;
  if (unit.sunk && unit.pos && Number.isFinite(unit.sunkAt ?? unit.seen)) {
    return { pos: unit.pos, at: unit.sunkAt ?? unit.seen, status: "sunkAt" };
  }
  if ((unit.eliminated || unit.state === "lost") && unit.lostPosition && Number.isFinite(unit.lostAt)) {
    return { pos: unit.lostPosition, at: unit.lostAt, status: "eliminatedAt" };
  }
  if (!unit.island && unit.hp <= 0 && unit.pos && Number.isFinite(unit.lostAt)) {
    return { pos: unit.pos, at: unit.lostAt, status: "sunkAt" };
  }
  // Older saves can have a confirmed loss without an exact position or time.
  if (unit.eliminated && unit.pos && Number.isFinite(unit.seen)) {
    return { pos: unit.pos, at: unit.seen, status: "lastKnownAt" };
  }
  return null;
}

export function paintChart(canvas, t, model, assets, selected, overlay, tr) {
  const { map, bases, flights, side, phase } = model;
  const { measure, patrols, drag, tracks, stacks, hovering, interactive, title, time } = overlay;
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
  for (const { points, draft } of overlay.paths ?? []) {
    if (points.length < 2) continue;
    line(ctx, points.map(t.to), ui[side], draft ? [6, 3] : []);
    for (const point of points.slice(1)) ring(ctx, t.to(point), 3, ink);
  }
  for (const search of [overlay.search, ...(overlay.searches ?? [])].filter(Boolean)) {
    for (const path of [search.left, search.right]) line(ctx, [search.center[0], ...path].map(t.to), ui[side], [4, 4]);
    search.tracks.forEach((path, i) => line(ctx, [search.starts?.[i] ?? search.center[0], ...path].map(t.to), ui[side], [4, 4]));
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
      ship: !unit.island, side: unit.side, stackRadius: unit.island ? 0 : half,
      scale: unit.island ? size : .88, radius: half * size });
  }
  for (const unit of Object.values(flights)) {
    const opening = drag?.valid && drag.cmd.id === unit.id ? drag.preview : patrols.get(unit.id);
    const active = selected.has(unit.id);
    if (opening && active) line(ctx, [opening.pos, opening.aim].map(t.to), ui[side], [4, 4]);
    const scout = assets.symbols[symbolId(unit)]?.scout;
    const marks = opening ? [opening] : flightMarks(unit, scout, active);
    const size = scout && active && marks.length > 1 ? marker * .82 : marker;
    const scale = airScale(unit.type) * size * .75;
    for (const [index, e] of marks.entries()) {
      if (active && Number.isFinite(e.navalDetectionRadius)) {
        ring(ctx, t.to(e.pos), e.navalDetectionRadius * t.scale, "#496982", [4, 4]);
      }
      const display = e.mapPos ?? tracks.positions.get(e) ?? e.pos;
      sprites.push({ unit, pos: e.pos, p: t.to(display), heading: e.heading, color: ui[unit.side],
        caption: active && marks.length === 1 ? overlay.profile(unit.type)?.label ?? unit.name.title : null,
        elementId: e.id ?? index, engaged: e.engaged || e.engagement, marker: size,
        side: unit.side, scale, stackRadius: phase === "setup" && !model.replay ? 0 : 13 * scale, radius: 14 * size });
    }
  }
  for (const unit of tracks.contacts) {
    if (!unit.pos || unit.sunk || unit.eliminated) continue;
    const ship = Boolean(reportedClass(unit));
    const enemy = side === "jp" ? "us" : "jp";
    const display = unit.live ? unit.mapPos ?? tracks.positions.get(unit) : null;
    const scale = ship ? .88 : airScale(unit.unitType) * marker * .75;
    const radius = ship ? half : (unit.unitType ? 15 : 7) * marker;
    sprites.push({ unit, pos: unit.pos, p: t.to(display ?? unit.pos), ship, stale: !unit.live,
      color: unit.live ? ui[enemy] : enemy === "us" ? "#638ab0" : "#619276",
      card: ship ? [unit.label || tr(reportedClass(unit)), ""] : null,
      heading: ship ? 0 : unit.heading, radius, scale, marker, engaged: !!display, side: enemy, contact: true,
      stackRadius: unit.live && unit.kind === "air" ? (unit.unitType ? 13 * scale : radius) : 0 });
  }
  for (const s of sprites) s.selected = selected.has(s.unit.id);
  const groups = interactive && (model.replay || phase === "setup" || phase === "play") ? unitStacks(sprites, t) : [];
  const active = stacks.sync(groups, t);
  const hidden = new Set();
  for (const stack of groups) {
    reserved.push(around(stack.center, 13));
    if (!stack.naval) continue;
    for (const member of stack.members) hidden.add(member);
    sprites.push(navalFace(stack, tr));
  }
  // Only painted faces are hit targets. Aircraft remain visible over surface cards.
  const faces = sprites.filter(s => !hidden.has(s));
  faces.sort((a, b) => Number(!!b.ship) - Number(!!a.ship) || Number(a.selected) - Number(b.selected));
  for (const s of faces) symbol(ctx, assets, s);
  labels(ctx, t, faces, reserved, ui, tr);
  stackGuides(ctx, groups, active, ui);
  const meetingPaths = (overlay.meetings ?? []).map(({ points, label }) => ({ path: points.map(t.to), label }));
  const meetingRadius = Math.max(5, 3.5 * scale);
  const meetingObstacles = [...reserved, ...faces.map(s => around(s.p, s.radius)),
    ...faces.map(s => s.label).filter(Boolean),
    ...meetingLabelObstacles(meetingPaths.map(({ path }) => path[0]), meetingRadius)];
  for (const { path, label } of meetingPaths) {
    const color = "#6b3c83";
    const mark = path[0];
    if (path.length > 1) line(ctx, path, color, [6, 3]);
    ring(ctx, mark, meetingRadius, color, [4, 3]);
    ctx.font = "600 11px system-ui";
    const w = Math.ceil(ctx.measureText(label).width) + 6, h = 17;
    const best = meetingLabelBox(mark, w, h, width, height, meetingObstacles);
    if (best) {
      line(ctx, [mark, { x: best.x + best.w / 2, y: best.y + best.h / 2 }], color, [2, 3]);
      caption(ctx, label, best.x + 3, best.y + 12, color, 11, ui.ocean);
      meetingObstacles.push(best);
    }
  }
  for (const id of selected) {
    const unit = flights[id] ?? bases[id] ?? tracks.contacts.find(c => c.id === id);
    const loss = lossMarker(unit);
    if (!loss) continue;
    const p = t.to(loss.pos);
    if (!inside(p, t)) continue;
    ring(ctx, p, 9, ink);
    line(ctx, [{ x: p.x - 4, y: p.y - 4 }, { x: p.x + 4, y: p.y + 4 }], ink);
    line(ctx, [{ x: p.x - 4, y: p.y + 4 }, { x: p.x + 4, y: p.y - 4 }], ink);
    const label = title(unit) + " · " + tr(loss.status, time(loss.at));
    ctx.save();
    ctx.font = "600 12px system-ui";
    const x = Math.max(4, Math.min(p.x + 13, width - ctx.measureText(label).width - 4));
    caption(ctx, label, x, Math.max(15, p.y - 9), ink, 12, ui.ocean);
    ctx.restore();
  }
  const preview = active ? active.stack.members.find(s => s.unit.id === active.preview) :
    interactive && hovering && hitAt(faces, hovering);
  if (preview && !preview.stack) {
    if (active && !preview.ship) symbol(ctx, assets, preview);
    hoverLabel(ctx, preview, t, title, ui, groups, active);
  }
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
  return faces;
}
