import { distance, inside } from "./camera.js";

// Only an explicit seat checkpoint copies the notes out of this view.
export function createNotes({ byId, listen, tr, time, model, paint, ui, chartChanged }) {
  const panel = byId("map-notes"), toggle = byId("toggle-map-notes");
  const place = byId("place-map-note"), list = byId("note-list");
  const editor = byId("note-editor"), input = byId("note-input"), card = byId("note-card");
  const notes = [];
  let selected, draft, placing = false, number = 1;
  const label = note => note.number + " · " + time(note.time);

  function localize() {
    place.textContent = tr(placing ? "mapNoteChoosePoint" : "mapNotePlace");
    place.setAttribute("aria-pressed", placing);
    byId("map").classList.toggle("placing-note", placing);
  }
  function show(note) {
    selected = note;
    placing = false;
    draft = null;
    input.value = "";
    input.setCustomValidity("");
    editor.hidden = true;
    card.hidden = !note;
    byId("note-card-title").textContent = note ? label(note) : "";
    byId("note-text").textContent = note?.text ?? "";
    card.scrollTop = 0;
    for (const row of list.children) row.setAttribute("aria-pressed", row.dataset.note === String(note?.number));
    localize();
    paint();
  }
  function open(enabled) {
    panel.hidden = !enabled;
    toggle.setAttribute("aria-expanded", enabled);
    list.replaceChildren();
    if (enabled) {
      if (!byId("aircraft-guide-list").hidden) byId("toggle-aircraft-guide").click();
      for (const note of notes) {
        const row = document.createElement("button");
        row.textContent = label(note);
        row.dataset.note = note.number;
        list.append(row);
      }
    }
    show(null);
  }
  function editAt(point, existing) {
    if (!inside(point, model().map)) return;
    if (panel.hidden) open(true);
    show(null);
    draft = { point: { ...point }, existing };
    editor.hidden = false;
    input.value = existing?.text ?? "";
    input.focus();
    paint();
  }
  function dismiss() {
    if (!placing && !draft && !selected) return false;
    show(null);
    place.focus();
    return true;
  }
  listen(toggle, "click", () => open(panel.hidden));
  listen(byId("toggle-aircraft-guide"), "click", () => { if (!panel.hidden) open(false); });
  listen(place, "click", () => {
    const start = !placing;
    show(null);
    placing = start;
    localize();
    paint();
  });
  listen(list, "click", event => {
    const row = event.target.closest("[data-note]");
    if (row) show(notes.find(note => note.number === Number(row.dataset.note)));
  });
  listen(byId("edit-map-note"), "click", () => editAt(selected.point, selected));
  listen(byId("delete-map-note"), "click", () => {
    if (!selected) return;
    notes.splice(notes.indexOf(selected), 1);
    chartChanged?.();
    open(true);
    place.focus();
  });
  listen(byId("note-cancel"), "click", dismiss);
  listen(input, "input", () => input.setCustomValidity(""));
  listen(editor, "submit", event => {
    event.preventDefault();
    const text = input.value.trim();
    if (!text) {
      input.setCustomValidity(tr("mapNoteText"));
      input.reportValidity();
      return;
    }
    if (!draft) return;
    if (draft.existing) draft.existing.text = text;
    else notes.push({ point: draft.point, text, number: number++, time: model().clock.time });
    chartChanged?.();
    open(false);
    toggle.focus();
  });

  function markerAt(t, cursor) {
    if (panel.hidden) return;
    if (selected && distance(t.to(selected.point), cursor) <= 11) return selected;
    return notes.findLast(note => distance(t.to(note.point), cursor) <= 10);
  }
  function pick(t, cursor) {
    if (draft) return true;
    if (placing) {
      editAt(t.from(cursor));
      return true;
    }
    const note = markerAt(t, cursor);
    if (note || selected) show(note);
    return !!note;
  }
  function locate(p, { width, height }) {
    const x = Math.max(0, Math.min(width, p.x)), y = Math.max(0, Math.min(height, p.y));
    byId("note-card-location").hidden = x === p.x && y === p.y;
    const across = Math.max(width - x, x) >= 163;
    const right = x < width / 2, below = y < height / 2;
    card.style.maxWidth = (across ? Math.max(width - x, x) - 19 : width - 8) + "px";
    card.style.maxHeight = (across ? height - 8 : Math.max(height - y, y) - 19) + "px";
    const left = across ? (right ? x + 15 : x - card.offsetWidth - 15) : (width - card.offsetWidth) / 2;
    const top = across ? y - 8 : below ? y + 15 : y - card.offsetHeight - 15;
    card.style.left = left + "px";
    card.style.top = Math.max(4, Math.min(height - 4 - card.offsetHeight, top)) + "px";
  }
  function draw(ctx, t) {
    if (panel.hidden) return;
    ctx.save();
    ctx.font = "bold 10px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    function mark(note, active) {
      const p = t.to(note.point);
      ctx.beginPath();
      ctx.arc(p.x, p.y, active ? 10 : 8, 0, Math.PI * 2);
      ctx.fillStyle = active ? ui.teal : ui.gold;
      ctx.strokeStyle = ui.panel;
      ctx.lineWidth = active ? 2 : 1;
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = ui.panel;
      ctx.fillText(note.number ?? "+", p.x, p.y, 15);
    }
    for (const note of notes) if (note !== selected && note !== draft?.existing) mark(note, false);
    if (selected) {
      mark(selected, true);
      locate(t.to(selected.point), t);
    }
    if (draft) mark(draft, true);
    ctx.restore();
  }
  return {
    localize, editAt, pick, dismiss, draw,
    snapshot: () => structuredClone(notes),
    restore(saved) {
      notes.splice(0, notes.length, ...structuredClone(saved));
      number = 1 + Math.max(0, ...notes.map(note => note.number));
      open(false);
    },
    get editing() { return placing || !!draft; },
    owns: (t, cursor) => placing || draft || markerAt(t, cursor),
    reset() {
      notes.length = 0;
      number = 1;
      open(false);
    }
  };
}
