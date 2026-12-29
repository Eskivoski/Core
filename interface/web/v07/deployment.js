import { distance, inside } from "./camera.js";
import { flightMarks, symbolId } from "./chart.js";

// Screen feedback only. The room validates the drop independently.
export function inSector(model, point) {
  const { axis, half, inner, outer } = model.zone;
  const anchor = model.bases.midway.pos;
  const range = distance(anchor, point);
  const a = Math.atan2(point.y - anchor.y, point.x - anchor.x) - axis;
  return inside(point, model.map) && range >= inner - 1e-7 && range <= outer + 1e-7 &&
    Math.abs(Math.atan2(Math.sin(a), Math.cos(a))) <= half + 1e-7;
}

export function createDeployment({ byId, tr, listen, model, time, port, paint, notes, assets, onEdit }) {
  const actions = byId("map-actions"), status = byId("map-status");
  const patrols = new Map();
  let selected, draft, pending, notice, search;
  const editable = () => port?.command && !model().replay && model().phase === "setup" &&
    !model().waitingForResume && !model().ready[model().side];
  const preview = cmd => port?.preview?.(cmd);
  const patrol = (id, field, pos) => ({ kind: "patrolSetup", id, field, pos });
  const order = route => ({ kind: "search", route });
  const plotting = () => draft?.field === "route";

  function position(unit) {
    if (!unit) return;
    if (model().phase === "setup" && unit.opening) return patrols.get(unit.id)?.pos;
    const mark = unit.type && flightMarks(unit, assets.symbols[symbolId(unit)]?.scout, false)[0];
    return unit.lostPosition ?? mark?.pos ?? unit.pos ?? model().bases[unit.base]?.pos;
  }
  function controls() {
    const keys = [];
    let message = notice ? tr(notice) : "";
    const unit = selected;
    if (editable() && !pending && !draft) keys.push("restoreDeployment");
    if (editable() && !pending && unit?.side === model().side) {
      if (draft) {
        if (plotting() && draft.route.length) keys.push("undo", "confirm");
        keys.push("back");
        message ||= tr("mapNoteChoosePoint");
      } else if (unit.hp > 0 && !unit.island) {
        keys.push("deploy");
      } else if (patrols.has(unit.id)) {
        keys.push("bearing", "heading");
        const degrees = Math.round(unit.opening.heading * 180 / Math.PI + 450) % 360;
        message ||= tr("heading") + " · " + String(degrees).padStart(3, "0") + "°";
      } else if (unit.firstLaunchAt && port.preview) {
        keys.push("route");
        if (unit.order) keys.push("cancel");
        message ||= tr("firstLaunch").replace("{0}", time(unit.firstLaunchAt)) +
          " · " + tr(unit.order ? "searchQueued" : "noLaunchOrder");
      }
    }
    if (!model().replay && unit && position(unit) && (unit.state === "lost" || unit.hp <= 0 ||
        unit.kind === "naval" && !unit.live)) keys.push("mapNotePlace");
    // Preserve keyboard focus on equal-version snapshots.
    if (actions.dataset.keys !== keys.join(" ")) {
      actions.dataset.keys = keys.join(" ");
      actions.replaceChildren(...keys.map(key => {
        const button = document.createElement("button");
        button.dataset.mapAction = key;
        return button;
      }));
    }
    for (const button of actions.children) button.textContent = tr(button.dataset.mapAction);
    status.hidden = !message;
    if (status.textContent !== message) status.textContent = message;
    byId("center-map-unit").setAttribute("aria-disabled", !position(unit));
  }
  function updateSearch() {
    search = null;
    if (model().phase !== "setup" || !selected?.firstLaunchAt) return;
    const planned = plotting() ? order(draft.route) : selected.order;
    if (planned?.kind === "search" && (planned.pos || planned.route?.length)) {
      search = preview({ kind: "order", id: selected.id, order: planned });
    }
  }
  function refresh() {
    updateSearch();
    controls();
    onEdit();
    paint();
  }
  function sync(unit) {
    const { phase, flights, bases, revision } = model();
    if (unit?.id !== selected?.id || !editable() || draft && draft.opened.revision !== revision) {
      draft = notice = null;
    }
    selected = unit;
    patrols.clear();
    if (phase === "setup" && port?.preview) {
      // Re-project the current bearing through the room preview. The length
      // of this direction vector does not determine the patrol radius.
      const { x, y } = bases.midway.pos;
      for (const g of Object.values(flights)) {
        if (!g.opening) continue;
        const a = g.opening.bearing;
        const pose = preview(patrol(g.id, "bearing", { x: x + Math.cos(a), y: y + Math.sin(a) }));
        if (pose) patrols.set(g.id, pose);
      }
    }
    updateSearch();
    controls();
  }
  async function send(opened, cmd) {
    if (!editable() || pending || port.active?.() === false || opened.revision !== model().revision || opened.epoch !== model().epoch) return;
    pending = cmd;
    draft = notice = null;
    refresh();
    let result;
    try {
      result = await port.command(opened, cmd);
    } catch {
      // A lost response is not a reason to create a second intent.
    }
    if (pending !== cmd) return;
    pending = null;
    const accepted = result?.status === "accepted" && (!cmd.ids || result.accepted?.includes(cmd.ids[0]));
    if (model().phase === "setup") notice = accepted ? "chartAccepted" :
      !result || result.status === "unknown" ? "unknownOrder" : "chartRejected";
    refresh();
  }
  listen(actions, "click", event => {
    const key = event.target.dataset.mapAction;
    if (!key || actions.hidden || event.detail > 1) return;
    if (key === "restoreDeployment") return send(model(), { kind: key });
    if (!selected) return;
    if (key === "mapNotePlace") return notes.editAt(position(selected));
    if (!editable() || pending) return;
    const ids = [selected.id];
    notice = null;
    if (key === "cancel") return send(model(), { kind: "cancel", ids });
    if (key === "confirm") return send(draft.opened, { kind: "order", ids, order: order(draft.route) });
    if (key === "undo") draft.route.pop();
    else if (key === "back") draft = null;
    else draft = { opened: model(), field: key, route: [] };
    refresh();
  });
  function pick(point) {
    if (!draft) return false;
    const id = selected.id;
    notice = null;
    if (plotting()) {
      const route = draft.route;
      if (inside(point, model().map) && route.length < 32 &&
          (!route.length || distance(route.at(-1), point) > .1) &&
          preview({ kind: "order", id, order: order([...route, point]) })) route.push(point);
      else notice = "chartInvalidPoint";
    } else if (draft.field === "deploy") {
      if (inSector(model(), point)) send(draft.opened, { kind: "deploy", id, pos: point });
      else notice = "deployWithinZone";
    } else {
      const cmd = patrol(id, draft.field, point);
      if (inside(point, model().map) && preview(cmd)) {
        send(draft.opened, cmd);
        return true;
      }
      notice = "patrolInvalidPoint";
    }
    refresh();
    return true;
  }
  function drop(unit, pos, onCanvas) {
    const cmd = unit.opening ? patrol(unit.id, "bearing", pos) : { kind: "deploy", id: unit.id, pos };
    const previewPose = unit.opening && inside(pos, model().map) && preview(cmd);
    const valid = onCanvas && (unit.opening ? !!previewPose : inSector(model(), pos));
    return { cmd, valid, preview: previewPose };
  }
  return {
    sync, patrols, position, pick, drop,
    get draft() { return draft; },
    get pending() { return !!pending; },
    get search() { return search; },
    get aiming() { return !!draft; },
    canDrag: s => editable() && !pending && !draft && s && s.unit.side === model().side && (s.ship || s.unit.opening),
    commit(opened, drag) {
      if (drag.valid) send(opened, drag.cmd);
      else {
        notice = drag.cmd.field ? "patrolDragInvalid" : "deployWithinZone";
        controls();
      }
    },
    cancel() {
      if (!draft) return false;
      draft = notice = null;
      refresh();
      return true;
    },
    reset() {
      pending = selected = draft = notice = search = null;
      patrols.clear();
    }
  };
}
