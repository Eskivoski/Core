// Read-only chart for the shell. M07-17 owns the interactive NM transform.
export function paintChart(canvas, model, assets, zoom, center, selected) {
  const { map, bases, flights, contacts, side, zone } = model;
  const { ui, counters } = assets.palette;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  const ratio = window.devicePixelRatio;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const ctx = canvas.getContext("2d");
  ctx.scale(ratio, ratio);
  const scale = zoom * Math.min((width - 24) / (map.width + 16), (height - 16) / (map.height + 14));
  const x = n => width / 2 + (n - (center?.x ?? map.width / 2)) * scale;
  const y = n => height / 2 + (n - (center?.y ?? map.height / 2)) * scale;
  ctx.strokeStyle = ui["map-ink"];
  ctx.globalAlpha = .18;
  ctx.beginPath();
  ctx.rect(x(0), y(0), map.width * scale, map.height * scale);
  for (let i = 20; i < map.width; i += 20) {
    ctx.moveTo(x(i), y(0));
    ctx.lineTo(x(i), y(map.height));
  }
  for (let i = 20; i < map.height; i += 20) {
    ctx.moveTo(x(0), y(i));
    ctx.lineTo(x(map.width), y(i));
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
  if (model.phase === "setup" && zone) {
    const { inner, outer, axis, half } = zone;
    const cx = x(map.width / 2), cy = y(map.height / 2);
    ctx.beginPath();
    ctx.arc(cx, cy, outer * scale, axis - half, axis + half);
    ctx.arc(cx, cy, inner * scale, axis + half, axis - half, true);
    ctx.closePath();
    ctx.fillStyle = "#fff";
    ctx.globalAlpha = .35;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = ui[side];
    ctx.stroke();
    ctx.setLineDash([]);
  }

  function mark(unit, pos, color, surface = false) {
    if (!pos) return;
    ctx.save();
    ctx.translate(x(pos.x), y(pos.y));
    ctx.strokeStyle = ctx.fillStyle = color;
    if (surface && !unit.island) {
      ctx.fillStyle = counters.surface.face;
      ctx.beginPath();
      ctx.roundRect(-18, -18, 36, 36, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = counters.surface.ink;
      ctx.font = "bold 8px Segoe UI";
      ctx.textAlign = "center";
      ctx.fillText(unit.counter?.designation || "", 0, -9);
      ctx.fillText(unit.counter?.formation || "", 0, 15);
    }
    const symbol = assets.symbols[unit.counter?.typeId || "ww2-pacific." + unit.id];
    ctx.save();
    if (symbol) {
      if (unit.island) ctx.fillStyle = assets.palette.atoll.reefInk;
      else ctx.scale(surface ? .82 : .48, surface ? .82 : .48);
      ctx.fill(new Path2D(assets.geometry[symbol.shape].path));
      if (unit.island) {
        for (const [part, ink] of [["lagoon", "lagoon"], ["islands", "land"]]) {
          ctx.fillStyle = assets.palette.atoll[ink];
          ctx.fill(new Path2D(assets.atoll[part]));
        }
      }
    } else {
      ctx.setLineDash(unit.live ? [] : [3, 3]);
      ctx.strokeRect(-8, -8, 16, 16);
    }
    ctx.restore();
    if (selected.has(unit.id)) {
      ctx.strokeStyle = ui.selection;
      ctx.beginPath();
      ctx.arc(0, 0, surface ? 24 : 12, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (unit.name && surface) {
      ctx.textAlign = "start";
      ctx.fillStyle = unit.island ? ui.land : color;
      ctx.font = "bold 13px Segoe UI";
      ctx.fillText(unit.name, 20, 4);
    }
    ctx.restore();
  }

  for (const base of Object.values(bases)) mark(base, base.pos, ui[base.side], true);
  for (const flight of Object.values(flights)) {
    for (const element of flight.elements) {
      if (element.status === "air") mark(flight, element.pos, ui[side]);
    }
  }
  for (const contact of contacts) mark(contact, contact.pos, ui[side === "jp" ? "us" : "jp"]);
}
