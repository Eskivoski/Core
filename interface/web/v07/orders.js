import { inside, distance } from "./camera.js";
import { createPlanner, eligible, strikeTime } from "./planner.js";
import {
  navalSelection, forceActions, organizationChoices, targets, waveOf, targetUnit,
  orderCommand, flightForecast, canFollowContact, remainingRoutes
} from "./order-plans.js";

const organizationKeys = {
  split: "organizationSplit", merge: "organizationMerge",
  reorganize: "organizationReorganize", reassign: "organizationReassign"
};
const levels = ["lowFlightLevel", "mediumFlightLevel", "highFlightLevel"];
const plotting = mode => ["course", "route", "search", "attackRoute", "withdrawalRoute",
  "navalCreate", "navalJoin", "navalCourse", "navalWithdrawal"].includes(mode);
const actions = { course: "route", retarget: "retargetWave", organization: "organizeUnit" };
const pointLabel = p => [p.x, p.y].map(n => +n.toFixed(3)).join(", ");
const routeLabel = route => route.map(pointLabel).join(" → ");

export function createOrders({ byId, node, listen, model, port, current, finishSelection, setup, profile, title, name, tr, time, paint, locate }) {
  const panel = byId("actions"), status = byId("order-status");
  const detail = node("div", "", "order-detail small");
  const buttons = node("div", "", "controls");
  const forecast = node("div", "", "order-forecast small");
  const form = node("form", "", "order-point");
  const coordinates = ["X", "Y"].map(axis => {
    const input = node("input");
    input.type = "number";
    input.step = "any";
    input.required = true;
    input.min = 0;
    input.placeholder = axis;
    input.name = axis;
    input.setAttribute("aria-label", axis);
    return input;
  });
  const add = node("button");
  form.append(...coordinates, add);
  const quantity = node("input");
  quantity.type = "number";
  quantity.min = quantity.step = 1;
  quantity.required = true;
  quantity.id = "order-count";
  const count = node("label", "", "small");
  const countText = node("span");
  count.append(countText, quantity);

  let draft, pending, notice, signature, controls, paths, searches, lastSelection, setupEdit;
  const ignored = new Set();
  const ids = () => current().map(u => u.id);
  const available = () => port?.command && port.preview && !model().replay && !model().waitingForResume &&
    (model().phase === "play" || model().phase === "setup" && !model().ready[model().side]);
  const option = g => port.preview({ kind: "options", id: g.id }) ?? {};
  const waveIds = (wave, mode) => port.preview({ kind: "members", wave,
    retarget: mode === "retarget", withRoute: mode === "withdrawalRoute" }) ?? [];
  const canEdit = () => available() && !pending && !setup.pending && port.active?.() !== false;
  const planner = createPlanner({ byId, node, listen, model, title, tr, port, locate, update, send, canEdit });
  panel.append(forecast, detail, form, count, planner.editor, buttons);
  const canPlot = () => draft && (plotting(draft.mode) || draft.mode === "coordPoint" || draft.mode === "coordTarget") &&
    !draft.loadout && !draft.target && !draft.stop;
  const aiming = () => !!(canPlot() || draft && targets[draft.mode] && !draft.target);
  const label = id => {
    const unit = targetUnit(model(), id);
    return unit ? title(unit) : tr("contactExpired");
  };

  function participants() {
    if (!draft?.members) return current();
    return draft.members.map(id => model().flights[id]).filter(Boolean);
  }
  function stamp(revision = model().revision) {
    const seat = model();
    const groups = current();
    const offers = draft.mode === "organization" ? organizationChoices(seat, groups[0]) : null;
    const members = draft.members ? waveIds(draft.wave, draft.mode) : null;
    const forces = !groups[0]?.type ? navalSelection(seat, ids()).forces.map(f => [f.number, f.memberIds]) : null;
    return JSON.stringify([seat.epoch, revision, seat.phase, members, forces, offers,
      groups.map(g => [g.id, g.counter?.part, g.base, g.package, g.order?.escortPackage,
        g.count, g.hp > 0, g.order?.coordination, g.type === "kate" && g.state === "air"])]);
  }
  function end(key) {
    draft = null;
    form.reset();
    notice = key && (() => tr(key));
  }
  function update() {
    sync();
    paint();
  }
  function begin(mode, extra = {}) {
    end();
    draft = { mode, opened: model(), ids: ids(), route: [], ...extra };
    draft.stamp = stamp();
    if (targets[mode]) byId(["transfer", "escort"].includes(mode) ? "tab-units" : "tab-contacts").click();
    update();
  }

  // While the transport owns a command, only its own retry can repeat it.
  // Never resubmit against a newer revision or infer success from polling.
  async function send(cmd, affected = current()) {
    if (!canEdit()) return;
    if (draft && draft.stamp !== stamp()) {
      end("onlineStateChanged");
      return update();
    }
    const opened = draft?.opened ?? model();
    const submitted = cmd.kind === "coordinate" && draft;
    const selection = lastSelection;
    const expected = affected.map(u => u.id);
    const entry = cmd.kind === "organization" && opened.flights[cmd.from].counter.entryId;
    pending = cmd;
    end();
    update();
    let result;
    try {
      result = await port.command(opened, cmd);
    } catch {
      result = { status: "unknown" };
    }
    if (pending !== cmd) return;
    pending = null;
    if (result?.status === "accepted" && lastSelection === selection &&
        ["order", "returnWave", "cancel", "course", "coordinate"].includes(cmd.kind)) finishSelection();
    const accepted = result?.accepted;
    const missing = accepted && expected.filter(id => !accepted.includes(id));
    const list = values => values.map(id => title(opened.flights[id] ?? opened.bases[id] ?? id)).join(", ");
    if (result?.status !== "accepted") {
      // The room consumes one revision even on a 422. Reopen for explicit
      // review only if that was the sole change to this seat and selection.
      if (submitted && result?.status === "rejected" && lastSelection === selection &&
          model().revision === opened.revision + 1) {
        draft = submitted;
        if (stamp(opened.revision) === draft.stamp) {
          draft.opened = model();
          draft.stamp = stamp();
        }
      }
      const key = { conflict: "onlineStateChanged", rejected: "onlineRejected",
        blocked: "cannotOrder", unavailable: "cannotOrder" }[result?.status] ?? "unknownOrder";
      notice = () => tr(key);
    } else if (cmd.kind === "coordDecision") {
      notice = () => tr("coordDone");
    } else if (missing?.length) {
      notice = () => tr("orderPartial", list(accepted), list(missing));
    } else if (entry) {
      const parts = Object.values(model().flights).filter(g => g.counter?.entryId === entry && g.count);
      notice = () => [tr("organizationAccepted"), ...parts.map(g => title(g) + " · " + g.id + " × " + g.count)].join("\n");
    } else {
      notice = () => accepted ? tr("orderedOne", list(accepted)) : tr("organizationAccepted");
    }
    update();
  }

  function validTarget(unit) {
    const { mode, ids } = draft;
    if (!unit || ids.includes(unit.id) || unit.sunk || unit.eliminated) return false;
    const seat = model();
    if (draft.coordinated) {
      const options = port.preview({ kind: "strikeTargets", ids });
      return unit.id === "midway" ? options?.midway :
        options?.naval && seat.contacts.includes(unit) && unit.live && unit.kind === "naval";
    }
    if (mode === "transfer") return current().some(g => option(g).transfers?.includes(unit.id));
    if (mode === "escort") return seat.flights[unit.id] && unit.count && !profile(unit.type)?.fighter;
    if (unit.id === "midway") return seat.side === "jp" && unit.hp > 0 &&
      ["attack", "attackRoute", "retarget"].includes(mode);
    if (!seat.contacts.includes(unit) || unit.kind !== (mode === "intercept" ? "air" : "naval")) return false;
    if (mode === "shadow") return port.preview({ kind: mode, id: ids[0], target: unit.id });
    if (mode === "follow") return current().some(g => canFollowContact(port, g, unit));
    return true;
  }
  function target(unit) {
    if (draft?.coordinated) {
      if (draft.mode !== "coordTarget" || !canEdit()) return true;
      if (!validTarget(unit)) notice = () => tr("coordInvalid");
      else {
        draft.target = unit.id;
        draft.mode = "coordPlan";
        notice = null;
      }
      update();
      return true;
    }
    if (!draft || !targets[draft.mode]) return false;
    if (draft.target || !canEdit()) return true;
    if (draft.mode === "attackRoute" && !draft.route.length || !validTarget(unit)) {
      notice = () => tr("cannotOrder");
    } else {
      draft.target = unit.id;
      draft.live = unit.live;
      if (draft.mode === "escort") draft.escortWave = unit.order?.kind === "attack" ? unit.package : null;
      notice = null;
    }
    update();
    return true;
  }
  function append(point) {
    if (!canEdit() || !canPlot()) return;
    const { route } = draft;
    const limit = draft.coordinated ? 31 : 32;
    notice = null;
    if (!inside(point, model().map)) notice = () => tr("navalRouteInvalid");
    else if (draft.mode === "coordPoint") {
      draft.point = point;
      draft.mode = "coordTarget";
      byId("tab-contacts").click();
    } else if (route.length >= limit) notice = () => tr("waypointLimit", limit);
    else if ((route.length || draft.point) && distance(route.at(-1) ?? draft.point, point) <= .1) notice = () => tr("waypointDuplicate");
    else {
      route.push(point);
      draft.risk = null;
    }
    update();
  }
  function point(pos, hit) {
    if (!draft) return false;
    if (!canPlot()) return !aiming() || !hit;
    if (draft.mode === "coordTarget") {
      if (hit?.stack) return false;
      if (hit?.contact || hit?.unit?.id === "midway" && model().side === "jp") return target(hit.unit);
    }
    if (draft.mode === "attackRoute" && draft.route.length &&
        (hit?.contact || hit?.unit?.id === "midway")) return target(hit.unit);
    append(pos);
    return true;
  }
  listen(form, "submit", event => {
    event.preventDefault();
    if (!canEdit()) return;
    const [x, y] = coordinates.map(el => el.valueAsNumber);
    if (setup.aiming) setup.pick({ x, y });
    else append({ x, y });
    form.reset();
    if (!form.hidden) coordinates[0].focus();
  });

  function confirm() {
    if (draft.mode === "organization") return send(draft.review);
    const cmd = orderCommand(draft);
    if (cmd.kind === "course") {
      const plan = port.preview(cmd);
      if (!plan) {
        notice = () => tr("navalRouteInvalid");
        return update();
      }
      if (plan.risk.length && JSON.stringify(plan.risk) !== draft.risk) {
        draft.risk = JSON.stringify(plan.risk);
        return update();
      }
    }
    if (draft.kate && !draft.payload) {
      draft.loadout = true;
      return update();
    }
    send(cmd, participants());
  }
  function back() {
    if (!draft) return false;
    if (draft.mode === "coordPlan") {
      delete draft.target;
      draft.mode = "coordTarget";
    } else if (draft.mode === "coordTarget") {
      delete draft.point;
      draft.route = [];
      draft.mode = "coordPoint";
    } else if (draft.loadout) {
      draft.loadout = false;
      delete draft.payload;
    } else if (draft.target && draft.mode === "attackRoute") {
      delete draft.target;
    } else end();
    notice = null;
    update();
    return true;
  }

  function organizationMenu({ info, first, choices, button }) {
    const { choice, review } = draft;
    info.push(first.id + " × " + first.count);
    if (review) {
      info.push(tr(organizationKeys[review.action]) + (review.count ? " × " + review.count : ""));
      const id = review.assignmentId ?? review.to;
      if (id) info.push(label(id) + " · " + id);
      if (review.assignmentId) info.push(tr("organizationTransferTiming"));
      button("organizationConfirm", confirm);
      button("organizationEdit", () => { draft.review = null; update(); });
    } else {
      for (const offer of choices) {
        const { action, assignmentId, to } = offer;
        const id = assignmentId ?? to;
        const suffix = id ? " · " + label(id) + " · " + id : "";
        button(action + (id ? ":" + id : ""), () => {
          draft.choice = offer;
          quantity.value = 1;
          update();
        }, tr(organizationKeys[action]) + suffix, choice?.action === action && choice.to === to &&
          choice.assignmentId === assignmentId);
      }
      if (choice) {
        countText.textContent = tr("organizationQuantity", first.count - 1);
        quantity.max = first.count - 1;
        button("organizationReview", () => {
          if (choice.amount && !quantity.reportValidity()) return;
          const { amount, ...fields } = choice;
          draft.review = { kind: "organization", from: first.id, ...fields,
            ...(amount && { count: quantity.valueAsNumber }) };
          update();
        });
      }
    }
    button("back", back);
  }

  function editOrder({ info, units, course, cmd, button }) {
    const seat = model(), { mode, route, target: objective } = draft;
    const { missions } = seat.capabilities;
    const single = units.length === 1;
    const groups = units.filter(g => g.type && g.count);
    const any = role => groups.some(g => profile(g.type)?.[role]);
    const immediate = (key, cmd) => button(key, () => send(cmd));
    info.push(tr(draft.stop ? "stop" : actions[mode] ?? mode));
    if (draft.loadout) {
      for (const [key, payload] of [["kateTorpedo", "torpedo"], ["kateBombs", "bombs"]]) {
        button(key, () => { draft.payload = payload; update(); }, tr(key), draft.payload === payload);
      }
      button("kateConfirm", confirm, tr("organizationConfirm"), null, !draft.payload);
    } else if (mode === "navalDissolve") {
      for (const stop of [false, true]) immediate(stop ? "navalStopShips" : "navalKeepCourse", { ...cmd, stop });
    } else {
      if (mode === "navalWithdrawal" && !route.length) immediate("navalWithdrawAuto", cmd);
      if (mode === "route" && missions && units.length > 1 && any("strike")) {
        button("requireStrike", () => { draft.requiresStrike = !draft.requiresStrike; update(); },
          tr("routeRequiresStrike"), !!draft.requiresStrike);
      }
      if (route.length && !objective) button("undo", () => {
        route.pop();
        draft.risk = notice = null;
        update();
      });
      if (targets[mode] && !objective && (mode !== "attackRoute" || route.length)) {
        info.push(tr(targets[mode] === "mapAttack" && seat.side === "us" ? "navalTarget" : targets[mode]));
        if (seat.side === "jp" && seat.bases.midway.hp > 0 && ["attack", "attackRoute", "retarget"].includes(mode)) {
          button("midway", () => target(seat.bases.midway), seat.bases.midway.name);
        }
      } else if (canPlot()) {
        info.push(tr(mode === "search" ? "mapSearchRoute" : mode === "withdrawalRoute" ? "mapAirWaveWithdrawal" :
          mode === "navalWithdrawal" ? "navalWithdrawalHelp" : draft.force ? "navalMeetingRoute" :
            mode === "route" && missions && !single ? "mapAirWaveRoute" : "mapRoute"));
      }
      if (objective) {
        const unit = targetUnit(seat, objective);
        if (draft.escortWave != null) info.push(tr("escortWaveLabel", draft.escortWave));
        info.push([label(objective), unit.live === false && tr("lastPosition"), unit.pos && pointLabel(unit.pos)]
          .filter(Boolean).join(" · "));
      }
      if (course?.risk.length) info.push(tr("courseRisk", course.risk.map(r =>
        name(r.name) + " (" + (r.destination ? tr("riskDivert", r.destination) : tr("riskNoBase")) + ")").join(", ")));
      if (objective || !targets[mode] && (route.length || draft.stop)) {
        button("confirm", confirm, tr(draft.risk ? "confirmRisk" : objective || draft.stop ? "organizationConfirm" : "confirm"));
      }
    }
    button("back", back);
  }

  function orderMenu({ info, seat, units, first, force, choices, button, rows }) {
    const air = !!first.type;
    const groups = air ? units.filter(g => g.count) : [];
    const single = units.length === 1;
    const { missions, flightProfile } = seat.capabilities;
    const play = seat.phase === "play";
    function heading(key) { rows.push(node("strong", tr(key), "small")); }
    const choice = (key, extra, text) => button(key, () => begin(key, extra), text);
    const selected = ids();
    const immediate = (key, cmd) => button(key, () => send(cmd));
    if (play && seat.capabilities.coordination && seat.coordinated?.some(p =>
        p.side === seat.side && p.ids.some(id => selected.includes(id)))) {
      // Reserved members cannot accept ordinary missions or profile edits.
      // Only a queued launch can still be cancelled independently.
      const queued = groups.filter(g => g.state !== "air" && g.order?.coordination);
      if (queued.length) button("cancel", () => send({ kind: "cancel", ids: queued.map(g => g.id) }, queued));
      return;
    }
    const options = groups.map(option);
    const any = role => groups.some(g => profile(g.type)?.[role]);
    const kate = missions && groups.some((g, i) => g.type === "kate" && g.state !== "air" && options[i].route);
    if (choices.length) choice("organization", {}, tr("organizeUnit"));
    if (play && !air && !first.island && units.every(u => u.hp > 0)) {
      button("route", () => begin("course"), tr(force.forces.length ? "navalIndividualCourse" : "route"));
      if (units.some(u => u.route.length || u.followTarget)) {
        button("stop", () => {
          begin("course", { stop: true });
          confirm();
        });
      }
      if (single && first.kind === "cruiser" && seat.side === "jp" &&
          seat.contacts.some(c => c.live && c.kind === "naval")) choice("shadow");
      for (const key of force.actions) {
        const number = force.forces[0]?.number;
        choice(key, { force: { kind: "taskForce", action: forceActions[key],
          ...(number && { number }), ...(force.free.length && { ids: force.free }) } });
      }
    }
    if (play && groups.length) {
      if (eligible(seat, units, profile)) {
        const targets = port.preview({ kind: "strikeTargets", ids: selected });
        const blocked = !targets?.midway && !(targets?.naval &&
          seat.contacts.some(c => c.live && c.kind === "naval" && !c.sunk && !c.eliminated));
        button("coordAttack", () => begin("coordPoint", { coordinated: true, edits: new Map() }),
          tr("coordAttack"), null, blocked);
        if (blocked) info.push(tr("coordNeedTarget"));
      }
      const scout = any("scout");
      const blocked = options.every(o => o.route === false);
      button("route", () => begin(scout ? "search" : "route", { kate: !scout && kate }),
        tr(scout ? "search" : "route"), null, blocked);
      if (blocked) info.push(tr("needEnemyContact"));
      if (groups.some(g => profile(g.type)?.scout && g.state === "air")) choice("follow");
      if (any("fighter")) {
        immediate("patrol", { kind: "order", ids: selected, order: { kind: "patrol" } });
        choice("intercept");
        choice("escort");
        if (single) {
          const scouts = seat.contacts.filter(c => options[0].scouts?.includes(c.id) && !ignored.has(first.id + ":" + c.id));
          for (const c of scouts) button("scout:" + c.id, () => begin("intercept", { target: c.id, live: true }),
            tr("interceptScout", title(c)));
          if (scouts.length) button("keepOrders", () => {
            for (const c of scouts) ignored.add(first.id + ":" + c.id);
            update();
          }, tr("maintainOrders"));
        }
      }
      if (any("strike")) {
        choice("attack");
        if (missions) choice("attackRoute");
      }
      const wave = waveOf(first);
      if (wave != null && units.every(u => waveOf(u) === wave)) {
        const member = groups.find((g, i) => options[i].wave);
        if (member) choice("retarget", { wave, member: member.id, members: waveIds(wave, "retarget") }, tr("retargetWave"));
        const members = waveIds(wave, "returnWave");
        if (members.length) {
          button("returnWave", () => send({ kind: "returnWave", wave }, members.map(id => seat.flights[id])));
        }
        if (missions) {
          const routed = waveIds(wave, "withdrawalRoute");
          if (routed.length) choice("withdrawalRoute", { wave, members: routed });
        }
      }
      if (groups.some(g => g.state === "air")) immediate("return",
        { kind: "order", ids: selected, order: { kind: "return" } });
      if (options.some(o => o.transfers?.length)) choice("transfer");
      if (groups.some(g => g.state !== "air" && g.order)) immediate("cancel", { kind: "cancel", ids: selected });
      if (single && missions && options[0].priority) immediate("launchPriority", { kind: "launchPriority", id: first.id });
    }
    if (groups.length && flightProfile) {
      heading("flightAltitude");
      levels.forEach((key, level) => button("flightLevel:" + level,
        () => send({ kind: "flightProfile", ids: selected, level }), tr(key), groups.every(g => g.flightLevel === level)));
      heading("flightPower");
      for (const maxSpeed of [false, true]) {
        button("flightSpeed:" + (maxSpeed ? "maximum" : "cruise"),
          () => send({ kind: "flightProfile", ids: selected, maxSpeed }),
          tr(maxSpeed ? "flightMaximum" : "flightCruise"), groups.every(g => g.maxSpeed === maxSpeed));
      }
    }
  }

  function forecasts({ seat, course, reports, cmd, single }) {
    const { mode, route, target: objective } = draft ?? {};
    for (const unit of participants()) {
      const preview = course?.courses.find(b => b.id === unit.id)?.route ?? route;
      const target = targetUnit(seat, objective);
      const points = preview ? [setup.position(unit), ...preview] : [];
      if (target) points.push(setup.position(target));
      if (points.length > 1 && points.every(Boolean)) paths.push({ draft: true, points });
      if (!draft) {
        const legs = remainingRoutes(seat, unit);
        for (const path of legs) paths.push({ points: path });
        if (single && legs[0]?.length > 1) reports.push(routeLabel(legs[0].slice(1)));
      }
      if (!unit.type) {
        const legs = course?.courses.find(b => b.id === unit.id)?.route ?? unit.route;
        const knots = course ? Math.min(...current().map(b => b.speed)) : unit.routeSpeed ?? unit.speed;
        if ((!draft || course) && legs?.length && knots > 0) {
          const miles = legs.reduce((d, p, i) => d + distance(i ? legs[i - 1] : unit.pos, p), 0);
          const minutes = (!course && unit.routeTimes?.length) ? unit.routeTimes.at(-1) : 60 * miles / knots;
          reports.push(title(unit) + " · " + tr("flightEta", tr("minutes", Math.ceil(minutes))));
        }
        if (!draft && unit.followTarget) reports.push(tr("shadow") + " · " + label(unit.followTarget));
        continue;
      }
      if (!unit.count) continue;
      const fuel = unit.elements.filter(e => e.status === "air").map(e => e.fuel);
      const amount = value => profile(unit.type)?.cruise == null ?
        tr("minutes", +value.toFixed(1)) : tr("aircraftCardMiles", +value.toFixed(1));
      const row = single && !draft?.members ? [] : [title(unit)];
      if (!draft && unit.order?.coordination) {
        const plan = seat.coordinated.find(p => p.id === unit.order.coordination);
        if (plan?.present.includes(unit.id)) row.push(tr("coordHolding"));
        else if (unit.state !== "air") row.push(tr("coordTakeoff") + " " + strikeTime(unit.order.launchAt));
      }
      if (fuel.length && fuel.every(Number.isFinite)) row.push(tr("minimumFuel", amount(Math.min(...fuel))));
      if (unit.launchPriority) row.push(tr("launchPrioritized"));
      const payload = (unit.type === "kate" && unit.state !== "air" && draft?.payload) || unit.order?.payload || unit.payload;
      if (payload) row.push(tr(payload === "torpedo" ? "flightTorpedo" : "flightBombs"));
      const order = cmd?.order ?? unit.order;
      if (!draft && unit.order?.target && unit.order.kind !== "follow") row.push(label(unit.order.target));
      if (order && !order.coordination && (!draft || cmd.order && (targets[mode] ? objective : route.length))) {
        const projection = flightForecast(port, unit, cmd?.order);
        if (projection?.search) searches.push(projection.search);
        const estimate = projection?.estimate;
        if (estimate) {
          const { eta, fuelCost, returnMargin, returnEta, confirmedRendezvousAt, rendezvousEta } = estimate;
          if (Number.isFinite(confirmedRendezvousAt)) row.push(tr("flightMeetingConfirmed", time(confirmedRendezvousAt)));
          if (Number.isFinite(rendezvousEta)) row.push(tr("flightMeetingEta", tr("minutes", Math.ceil(rendezvousEta))));
          if (Number.isFinite(eta)) row.push(tr("flightEta", tr("minutes", Math.ceil(eta))));
          if (Number.isFinite(fuelCost)) row.push(tr("fuelCost", amount(fuelCost)));
          if (Number.isFinite(returnEta) && returnEta > 0) row.push(tr("recoveryTime", tr("minutes", Math.ceil(returnEta))));
          if (Number.isFinite(returnMargin)) row.push(tr("reserveMargin", amount(returnMargin)));
          if (!Number.isFinite(returnMargin) || returnMargin < 0) row.push(tr("flightFuelWarning"));
        } else if (draft && !projection && order.kind === "attack" && profile(unit.type)?.fighter) {
          row.push(tr("escort"));
        } else if (draft && !projection) row.push(tr("cannotOrder"));
      }
      if (row.length) reports.push(row.join(" · "));
    }

  }

  function sync() {
    const seat = model(), units = current(), first = units[0];
    const selection = JSON.stringify(ids());
    if (selection !== lastSelection || setupEdit !== setup.draft) {
      setupEdit = setup.draft;
      if (draft) end();
      else notice = null;
      lastSelection = selection;
      form.reset();
    }
    if (draft && (!available() || draft.stamp !== stamp() ||
        draft.coordinated && !eligible(seat, units, profile))) end("onlineStateChanged");
    if (draft?.target) {
      const chosen = targetUnit(seat, draft.target);
      const escortWave = chosen?.order?.kind === "attack" ? chosen.package : null;
      if (draft.mode === "escort" && draft.escortWave !== escortWave) end("onlineStateChanged");
      else if (!validTarget(chosen) || draft.live && !chosen.live) end("contactExpired");
    }
    paths = [];
    searches = [];
    const editingSetup = setup.draft;
    const writable = !!available();
    planner.syncStatus(pending, writable);
    if (draft?.mode !== "coordPlan" && !planner.editor.hidden) planner.hide();
    byId("map-actions").hidden = !!draft || !!pending;
    panel.hidden = !writable || !first || first.side !== seat.side || !!pending || setup.pending;
    panel.disabled = panel.hidden;
    status.hidden = !writable || !notice && !pending;
    status.textContent = status.hidden ? "" : pending ? tr("organizationWaiting") : notice();
    if (panel.hidden) return;
    const single = units.length === 1;
    const rows = [], info = [], reports = [];
    const handlers = new Map();
    function button(key, action, text = tr(key), pressed, disabled = false) {
      const b = node("button", text);
      b.type = "button";
      b.dataset.key = key;
      if (pressed != null) b.setAttribute("aria-pressed", pressed);
      if (["confirm", "kateConfirm", "organizationConfirm", "coordConfirm"].includes(key)) b.className = "primary";
      b.disabled = disabled;
      handlers.set(key, action);
      rows.push(b);
    }
    const force = navalSelection(seat, ids());
    const { mode, route, target: objective } = draft ?? {};
    const cmd = draft && !draft.coordinated && orderCommand(draft);
    const course = mode === "course" ? port.preview(cmd) : null;
    const choices = single && first.type ? organizationChoices(seat, first) : [];
    count.hidden = !draft?.choice?.amount || !!draft?.review;
    form.hidden = !editingSetup && !canPlot();
    if (!form.hidden) {
      const { width, height } = seat.map;
      coordinates[0].max = width;
      coordinates[1].max = height;
      form.title = tr("chartCoordinateHint", width, height);
      add.textContent = tr(editingSetup && editingSetup.field !== "route" ? "applyCoordinates" : "waypointAdd");
    }
    if (editingSetup) {
      if (editingSetup.route.length) info.push(routeLabel(editingSetup.route));
    } else if (mode === "organization") {
      organizationMenu({ info, first, choices, button });
    } else if (draft?.coordinated) {
      info.push(tr("coordAttack"), tr(mode === "coordPoint" ? "coordPickPoint" :
        mode === "coordTarget" ? "coordPickTarget" : "coordSchedule"));
      if (draft.point) info.push(tr("coordMapPoint") + " · " + pointLabel(draft.point));
      if (mode === "coordPlan") {
        info.push(label(objective) + " · " + pointLabel(targetUnit(seat, objective).pos));
        planner.review(draft, button);
      } else if (mode === "coordTarget") {
        if (route.length) button("undo", () => {
          route.pop();
          notice = null;
          update();
        });
        if (validTarget(seat.bases.midway)) {
          button("midway", () => target(seat.bases.midway), seat.bases.midway.name);
        }
      }
      button("back", back);
    } else if (draft) {
      editOrder({ info, units, course, cmd, button });
    } else {
      orderMenu({ info, seat, units, first, force, choices, button, rows });
    }

    for (const f of force.forces) {
      info.push(tr("navalForceMembers", f.number, f.memberIds.map(label).join(", ")));
      if (f.representativeId) info.push(tr("representative", label(f.representativeId)));
    }
    if (route?.length) info.push(routeLabel(route));
    if (course?.courses.length > 1) {
      for (const b of course.courses) reports.push(label(b.id) + " · " + routeLabel(b.route));
    }
    if (seat.phase === "play" && !draft?.coordinated) forecasts({ seat, course, reports, cmd, single });

    // Polls can change an ETA without interrupting keyboard input, focus or
    // the click in progress. Never retain a handler from a previous snapshot.
    controls = handlers;
    const next = JSON.stringify([selection, mode, objective, rows.map(row => row.outerHTML)]);
    if (signature !== next) {
      const focused = buttons.contains(document.activeElement) && document.activeElement.dataset.key;
      buttons.replaceChildren(...rows);
      signature = next;
      if (focused) (rows.find(row => row.dataset.key === focused) ??
        rows.find(row => row.tagName === "BUTTON" && !row.disabled))?.focus({ preventScroll: true });
    }
    detail.textContent = info.join("\n");
    forecast.textContent = reports.join("\n");
  }

  listen(buttons, "click", event => {
    if (event.detail > 1 || !canEdit() || panel.hidden) return;
    controls.get(event.target.dataset.key)?.();
  });
  return {
    sync, point, target, cancel: back,
    get aiming() { return aiming(); },
    get editing() { return !!draft || !!pending; },
    overlay(cursor) {
      if (cursor && !inside(cursor, model().map)) cursor = null;
      const meetings = planner.meetings(draft, cursor);
      if (!cursor || !canPlot() || draft.route.length >= 32 || draft.point) return { paths, searches, meetings };
      const route = [...draft.route, cursor];
      if (draft.mode === "search") {
        const fans = draft.ids.map(id => port.preview({ kind: "order", id, order: { kind: "search", route } }));
        return { paths: [], searches: fans.filter(Boolean), meetings };
      }
      const courses = draft.mode === "course" && port.preview({ kind: "course", ids: draft.ids, route })?.courses;
      return { meetings, paths: participants().map(unit => ({ draft: true, points: [setup.position(unit),
        ...(courses ? courses.find(c => c.id === unit.id).route : route)] })) };
    },
    reset() {
      pending = lastSelection = signature = controls = setupEdit = null;
      paths = searches = [];
      ignored.clear();
      planner.reset();
      end();
      buttons.replaceChildren();
      detail.textContent = forecast.textContent = status.textContent = "";
    }
  };
}
