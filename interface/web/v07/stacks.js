import { distance, inside } from "./camera.js";

export const shipCardSize = 36;
const half = shipCardSize / 2;
const square = (a, b, r) => Math.abs(a.x - b.x) <= r && Math.abs(a.y - b.y) <= r;
const clamp = (n, low, high) => Math.max(low, Math.min(n, high));

function adjacent(a, b) {
  if (a.side !== b.side || !!a.ship !== !!b.ship) return false;
  return a.ship ? square(a.p, b.p, shipCardSize + 1) :
    distance(a.p, b.p) <= a.stackRadius + b.stackRadius + 2;
}

// Grow the whole component before counting units. Two pairs of the same
// squadron can bridge separate neighbours, or belong to different stacks.
export function unitStacks(sprites, bounds) {
  const pending = new Set(sprites.filter(s => s.stackRadius && inside(s.p, bounds)));
  const stacks = [];
  for (const first of pending) {
    pending.delete(first);
    const members = [first];
    for (const member of members) {
      for (const other of pending) {
        if (!adjacent(member, other)) continue;
        pending.delete(other);
        members.push(other);
      }
    }
    const units = [...new Map(members.map(s => [s.unit.id, s.unit])).values()];
    if (units.length < 2) continue;
    const naval = !!first.ship;
    const mean = axis => members.reduce((sum, s) => sum + s.p[axis], 0) / members.length;
    const anchor = naval ? { x: mean("x"), y: mean("y") } :
      members.reduce((a, b) => b.p.x > a.p.x ? b : a).p;
    // Keep focus when one scout expands into several pairs. Disjoint groups
    // of pairs can still have exactly the same unit IDs.
    const ids = units.map(u => u.id).sort();
    const key = JSON.stringify([first.side, naval, ids]);
    stacks.push({ key, naval, members, units, anchor, side: first.side, color: first.color });
  }
  const keys = new Set(stacks.map(s => s.key));
  if (keys.size < stacks.length) {
    const duplicates = stacks.filter(s => stacks.some(other => other !== s && other.key === s.key));
    for (const s of duplicates) s.key += JSON.stringify(s.members.map(m => [m.unit.id, m.elementId]).sort());
  }
  positionBadges(stacks, sprites, bounds);
  return stacks;
}

function positionBadges(stacks, sprites, { width, height }) {
  const hidden = new Set(stacks.filter(s => s.naval).flatMap(s => s.members));
  const ships = sprites.filter(s => s.ship && !hidden.has(s)).map(s => s.p)
    .concat(stacks.filter(s => s.naval).map(s => s.anchor));
  const badges = [];
  for (const stack of stacks) {
    const { anchor, naval } = stack;
    const offsets = naval ? [half + 14] : [26, 42, 60];
    const directions = naval ? [[1,0], [-1,0], [0,1], [0,-1]] :
      [[1,-1], [1,1], [-1,-1], [-1,1], [1,0], [0,-1], [0,1], [-1,0]];
    let best = Infinity;
    for (const offset of offsets) {
      for (const [dx, dy] of directions) {
        const x = anchor.x + dx * offset, y = anchor.y + dy * offset;
        const p = { x: clamp(x, 13, width - 13), y: clamp(y, 12, height - 12) };
        const outside = naval && (x !== p.x || y !== p.y);
        const collisions = badges.filter(b => Math.abs(b.x - p.x) < 28 && Math.abs(b.y - p.y) < 24).length;
        const overlaps = ships.filter(b => square(b, p, half + 11)).length +
          sprites.filter(s => !s.ship && !s.unit.island && distance(s.p, p) < (s.stackRadius || s.radius) + 9).length;
        const cost = Number(outside) * 1000 + collisions * 100 + overlaps * 10 + offset / 10;
        if (cost >= best) continue;
        best = cost;
        stack.center = p;
      }
    }
    badges.push(stack.center);
  }
}

// Keep the same buttons during camera changes and equivalent seat snapshots.
// Only the current projection supplies a selectable row. A badge has no order port.
export function createStacks({ byId, paint, select, title, icon, symbolId, tr }) {
  const layer = byId("unit-stacks"), canvas = byId("map");
  const views = new Map();
  let active, preview, serial = 0;

  function close(restore = false) {
    if (!active) return false;
    const { badge, list } = active;
    active = preview = null;
    if (restore) badge.focus({ preventScroll: true });
    list.hidden = true;
    badge.setAttribute("aria-expanded", "false");
    return true;
  }
  function open(view, focus) {
    if (view !== active) {
      close();
      active = view;
      view.list.hidden = false;
      view.badge.setAttribute("aria-expanded", "true");
      paint();
    }
    if (focus) view.badge.focus({ preventScroll: true });
  }
  function create() {
    const root = document.createElement("div");
    root.className = "unit-stack";
    const badge = document.createElement("button"), list = document.createElement("div");
    badge.type = "button";
    badge.className = "unit-stack-count";
    list.className = "unit-stack-list";
    list.hidden = true;
    list.id = "stack-list-" + ++serial;
    badge.setAttribute("aria-controls", list.id);
    badge.setAttribute("aria-expanded", "false");
    root.append(badge, list);
    layer.append(root);
    const view = { root, badge, list };
    // Replacing a badge under a parked mouse fires pointerenter after an
    // epoch reset. Only actual mouse movement should start a new hover.
    badge.onpointermove = event => {
      if (event.pointerType === "mouse" && !event.buttons && !active?.list.contains(document.activeElement)) open(view);
    };
    badge.onclick = event => {
      open(view, true);
      if (!event.detail) list.firstElementChild.focus();
    };
    root.onpointerleave = () => {
      if (view === active && !root.contains(document.activeElement) && close()) paint();
    };
    root.addEventListener("focusout", event => {
      if (view === active && !root.contains(event.relatedTarget) && close()) paint();
    });
    root.onkeydown = event => {
      if (event.key !== "Escape" || active !== view) return;
      event.preventDefault();
      event.stopPropagation();
      close(true);
      paint();
    };
    const highlight = target => {
      if (active !== view) return;
      const id = target.closest("[data-unit-id]")?.dataset.unitId;
      if (preview === id) return;
      preview = id;
      paint();
    };
    root.addEventListener("focusin", event => highlight(event.target));
    list.onpointerover = event => highlight(event.target);
    list.onpointerleave = () => highlight(document.activeElement);
    list.onclick = event => {
      const row = event.target.closest("[data-unit-id]");
      const unit = view.stack.units.find(u => u.id === row?.dataset.unitId);
      if (view !== active || !unit) return;
      close(true);
      select(unit, event.shiftKey);
    };
    return view;
  }

  function sync(stacks, { width, height }) {
    const keys = new Set(stacks.map(s => s.key));
    for (const [key, view] of views) {
      if (keys.has(key)) continue;
      if (view === active) close();
      if (view.root.contains(document.activeElement)) canvas.focus({ preventScroll: true });
      view.root.remove();
      views.delete(key);
    }
    for (const stack of stacks) {
      const { key, naval, side, units, center: { x, y } } = stack;
      if (!views.has(key)) views.set(key, create());
      const view = views.get(key);
      const { root, badge, list } = view;
      view.stack = stack;
      root.dataset.stackKind = naval ? "naval" : "air";
      root.dataset.faction = side;
      root.style.left = x + "px";
      root.style.top = y + "px";
      // Movement can change traversal order without changing membership.
      // Never rebind the focused row to another ship or flight.
      const byUnit = new Map(units.map(u => [u.id, u]));
      view.order ??= [...byUnit.keys()];
      const names = [];
      for (const [i, id] of view.order.entries()) {
        const unit = byUnit.get(id);
        const name = title(unit), image = symbolId(unit);
        names.push(name);
        let row = list.children[i];
        if (!row) {
          row = document.createElement("button");
          row.type = "button";
          row.dataset.unitId = id;
          list.append(row);
        }
        if (row.dataset.image !== image || row.textContent !== name) {
          row.dataset.image = image;
          row.replaceChildren(icon(image), name);
        }
      }
      if (badge.textContent !== String(units.length)) badge.textContent = units.length;
      badge.setAttribute("aria-label", tr("units") + " (" + units.length + ") · " + names.join(", "));
      if (active !== view) continue;
      // Put an air list on the far side of the badge whenever possible,
      // so its preview does not cover the aircraft at a chart edge.
      const below = Math.abs(y - stack.anchor.y) > 12 && Math.min(y, height - y) > 60 ?
        y > stack.anchor.y : y <= height / 2;
      list.style.top = below ? "12px" : "auto";
      list.style.bottom = below ? "auto" : "12px";
      list.style.maxHeight = Math.min(192, (below ? height - y : y) - 14) + "px";
      list.style.maxWidth = Math.min(256, width - 8) + "px";
      const w = list.offsetWidth, h = list.offsetHeight;
      const left = clamp(x - 13, 4, width - w - 4);
      list.style.left = (left - x) + "px";
      view.box = { x: left, y: below ? y + 12 : y - 12 - h, w, h };
    }
    if (active) return { stack: active.stack, preview, box: active.box };
  }
  return {
    sync,
    activate: stack => open(views.get(stack.key), true),
    hoverFace(stack) {
      if (active?.root.contains(document.activeElement)) return;
      if (stack) open(views.get(stack.key));
      else if (active?.stack.naval) close();
    },
    dismiss() {
      if (!close()) return false;
      paint();
      return true;
    },
    reset: () => sync([], {})
  };
}
