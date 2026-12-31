import { createCamera, distance, inside, zoomStep } from "./camera.js";
import { hitAt, paintChart, symbolId } from "./chart.js";
import { createOrders } from "./orders.js";
import { createDeployment } from "./deployment.js";
import { createNotes } from "./notes.js";
import { createStacks } from "./stacks.js";

export function createChart({ byId, listen, model, selected, select, time, tr, assets, profile, port, tracks, title, icon, node, current, name, finishSelection, chartChanged }) {
  const canvas = byId("map"), camera = createCamera(canvas);
  const measureForm = byId("measure-form"), measureResult = byId("measure-result");
  let sprites = [], pointer, measure, drag, focus, hovering;
  const shared = { byId, listen, model, time, tr, paint };
  const notes = createNotes({ ...shared, ui: assets.palette.ui, chartChanged });
  const setup = createDeployment({ ...shared, notes, port, assets, onEdit: () => orders.sync() });
  const orders = createOrders({ ...shared, port, setup, current, node, profile, title, name, finishSelection, locate });
  const stacks = createStacks({ byId, paint, select, title, icon, symbolId, tr });

  function cancelPointer() {
    if (!pointer) return;
    const { id, ruler } = pointer;
    pointer = drag = null;
    if (ruler) { measure = null; showMeasure(); }
    canvas.classList.remove("panning");
    if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
  }
  function paint() {
    const seat = model();
    if (!seat || !canvas.clientWidth || !canvas.clientHeight) return;
    if (camera.resize(seat.map)) cancelPointer();
    const t = camera.projection();
    canvas.classList.toggle("aiming", setup.aiming || orders.aiming);
    const cursor = hovering && inside(hovering, t) ? t.from(hovering) : null;
    sprites = paintChart(canvas, t, seat, assets, selected,
      { measure, drag, patrols: setup.patrols, search: setup.search, ...orders.overlay(cursor), profile, title, time,
        tracks: tracks(), stacks, hovering, interactive: !pointer?.moved && !pointer?.ruler &&
          !setup.aiming && !notes.editing }, tr);
    notes.draw(canvas.getContext("2d"), t);
  }
  function sync(unit) {
    if (pointer && (pointer.opened.revision !== model().revision ||
        pointer.opened.phase !== model().phase || model().waitingForResume ||
        model().ready[model().side] !== pointer.opened.ready[model().side])) cancelPointer();
    setup.sync(unit);
    orders.sync();
    focus = setup.position(unit);
    notes.localize();
    for (const input of measureForm.querySelectorAll("input")) {
      input.max = input.name.startsWith("x") ? model().map.width : model().map.height;
    }
    showMeasure();
    paint();
  }

  function showMeasure() {
    const value = measure && new Intl.NumberFormat(document.documentElement.lang,
      { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(distance(...measure));
    measureResult.textContent = measure ? tr("measureResult", value) : "";
  }
  listen(measureForm, "submit", event => {
    event.preventDefault();
    const inputs = measureForm.elements;
    cancelPointer();
    measure = [{ x: inputs.x1.valueAsNumber, y: inputs.y1.valueAsNumber },
      { x: inputs.x2.valueAsNumber, y: inputs.y2.valueAsNumber }];
    showMeasure();
    paint();
  });
  listen(byId("measure-clear"), "click", () => {
    measure = null;
    measureForm.reset();
    showMeasure();
    paint();
  });

  for (const [id, factor] of [["zoom-in", zoomStep], ["zoom-out", 1 / zoomStep]]) {
    listen(byId(id), "click", () => {
      cancelPointer();
      camera.zoomAt(factor);
      paint();
    });
  }
  listen(byId("zoom-reset"), "click", () => {
    cancelPointer();
    camera.reset();
    paint();
  });
  function locate(point) {
    if (!point) return;
    cancelPointer();
    camera.center(point);
    paint();
  }
  listen(byId("center-map-unit"), "click", () => locate(focus));
  function wheel(event) {
    event.preventDefault();
    if (pointer) return;
    camera.resize(model().map);
    camera.zoomAt(Math.exp(-event.deltaY * (event.deltaMode ? .045 : .0018)), camera.cursor(event));
    paint();
  }
  listen(canvas, "wheel", wheel);
  listen(byId("unit-stacks"), "wheel", event => {
    if (event.target.closest(".unit-stack-count")) wheel(event);
  });
  listen(canvas, "contextmenu", event => event.preventDefault());
  listen(canvas, "pointerdown", event => {
    if (!event.isPrimary || pointer || ![0, 2].includes(event.button)) return;
    event.preventDefault();
    hovering = null;
    stacks.dismiss();
    canvas.focus({ preventScroll: true });
    const start = camera.cursor(event), t = camera.projection();
    const ruler = event.button === 2;
    pointer = { id: event.pointerId, start, last: start, opened: model(), ruler };
    canvas.setPointerCapture(event.pointerId);
    if (ruler) {
      measure = [t.from(start), t.from(start)];
      paint();
    } else if (!notes.owns(t, start)) {
      const face = hitAt(sprites, start);
      // Only a deliberately selected ship can be dragged from a combined face.
      // Preserve its true grab offset from the pointer, never the stack centroid.
      const hit = face?.stack ? face.stack.members.find(s => s.selected) : face;
      pointer.hit = face?.unit?.id;
      pointer.aiming = orders.aiming;
      if (!orders.editing && setup.canDrag(hit)) {
        const point = t.from(start);
        pointer.unit = hit.unit;
        pointer.offset = { x: hit.pos.x - point.x, y: hit.pos.y - point.y };
      }
    }
  });
  function move(cursor) {
    const t = camera.projection();
    if (pointer.ruler) {
      measure[1] = t.from(cursor);
      return;
    }
    pointer.moved ||= distance(cursor, pointer.start) >= 5;
    if (!pointer.moved) return;
    canvas.classList.add("panning");
    if (pointer.unit) {
      const point = t.from(cursor);
      drag = setup.drop(pointer.unit,
        { x: point.x + pointer.offset.x, y: point.y + pointer.offset.y }, inside(cursor, t));
    } else {
      camera.pan(cursor.x - pointer.last.x, cursor.y - pointer.last.y);
      pointer.last = cursor;
    }
  }
  listen(canvas, "pointermove", event => {
    if (!pointer && event.pointerType === "mouse") {
      const point = camera.cursor(event);
      const hit = hitAt(sprites, point);
      if (!hovering && !hit && !orders.aiming) return;
      hovering = hit || orders.aiming ? point : null;
      if (model().replay || model().phase === "play") stacks.hoverFace(hit?.stack);
      paint();
      return;
    }
    if (event.pointerId !== pointer?.id) return;
    move(camera.cursor(event));
    paint();
  });
  listen(canvas, "pointerleave", event => {
    if (!hovering) return;
    hovering = null;
    if (!byId("unit-stacks").contains(event.relatedTarget)) stacks.hoverFace(null);
    paint();
  });
  // Complete gestures here, never from the subsequent synthetic click.
  listen(canvas, "pointerup", event => {
    if (event.pointerId !== pointer?.id) return;
    const cursor = camera.cursor(event);
    move(cursor);
    const { opened, moved, ruler, hit: startedOn, aiming } = pointer;
    pointer = null;
    canvas.classList.remove("panning");
    if (ruler) showMeasure();
    if (drag) {
      const drop = drag;
      drag = null;
      setup.commit(opened, drop);
    } else if (!ruler && !moved) {
      const t = camera.projection();
      if (inside(cursor, t) && !notes.pick(t, cursor) && !setup.pick(t.from(cursor))) {
        const hit = hitAt(sprites, cursor);
        // A disappearing or moving contact cannot turn a target click into
        // another sighting or a waypoint between pointerdown and pointerup.
        if (aiming !== orders.aiming || aiming && startedOn !== hit?.unit?.id) return paint();
        if (orders.point(t.from(cursor), hit)) return paint();
        if (hit?.stack) stacks.activate(hit.stack);
        else if (hit && (orders.aiming || model().side === "all" || hit.unit.side === model().side || model().contacts.includes(hit.unit))) {
          select(hit.unit, event.shiftKey);
        }
      }
    }
    paint();
  });
  for (const type of ["pointercancel", "lostpointercapture"]) listen(canvas, type, event => {
    if (event.pointerId !== pointer?.id) return;
    cancelPointer();
    paint();
  });
  listen(canvas, "keydown", event => {
    const delta = { ArrowRight: [-32, 0], ArrowLeft: [32, 0], ArrowUp: [0, 32], ArrowDown: [0, -32] }[event.key];
    if (!delta || pointer) return;
    event.preventDefault();
    camera.pan(...delta);
    paint();
  });
  listen(document, "keydown", event => {
    if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
    if (pointer) cancelPointer();
    else if (stacks.dismiss() || notes.dismiss() || setup.cancel() || orders.cancel()) return;
    else { measure = null; showMeasure(); }
    paint();
  });
  return {
    sync, paint, locate, target: orders.target, notes,
    get aiming() { return setup.aiming || orders.aiming; },
    note: point => notes.editAt(point),
    reset() {
      cancelPointer();
      measure = focus = hovering = null;
      measureForm.reset();
      showMeasure();
      camera.reset();
      setup.reset();
      orders.reset();
      notes.reset();
      stacks.reset();
      sprites = [];
    }
  };
}
