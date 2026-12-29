import { targetUnit } from "./order-plans.js";

const startMinutes = 4 * 60 + 30;
const fallbackKeys = { proceed: "coordProceed", cancel: "coordCancel" };
const pad = n => String(n).padStart(2, "0");
const finite = Number.isFinite;
const pointLabel = p => [p.x, p.y].map(n => +n.toFixed(3)).join(", ");

export function strikeTime(minutes) {
  if (!finite(minutes)) return "—";
  const seconds = Math.round((startMinutes + minutes) * 60);
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60].map(pad).join(":");
}

function plansFor(seat) {
  if (!seat.capabilities.coordination || seat.phase !== "play" || seat.replay) return [];
  return (seat.coordinated ?? []).filter(plan => plan.side === seat.side);
}

export function eligible(seat, groups, profile) {
  if (!seat.capabilities.coordination || seat.phase !== "play" || seat.replay ||
      groups.length < 2 || groups.length > 100 || new Set(groups.map(g => g.id)).size !== groups.length) return false;
  const reserved = new Set(plansFor(seat).flatMap(p => p.ids));
  return new Set(groups.map(g => g.base)).size > 1 &&
    groups.some(g => profile(g.type)?.strike) && groups.every(g =>
      g.side === seat.side && g.count > 0 && !g.order && !reserved.has(g.id) &&
      ["ready", "service"].includes(g.state) && (profile(g.type)?.fighter || profile(g.type)?.strike));
}

// A draft contains only explicit edits. The room-bound forecast supplies
// every unedited time again on each tick, including runway rescheduling.
export function schedule(seat, draft, preview) {
  const { ids, target, point, route, edits, fallback } = draft;
  const request = { kind: "coordinate", ids, target, point, route };
  const invalid = new Map(), launches = {};
  const onClock = t => finite(t) && Number.isInteger(t * 4) &&
    t >= seat.clock.time && t < seat.clock.limitMinutes;
  for (const [key, value] of edits) {
    if (!onClock(value)) {
      invalid.set(key, ids.includes(key) && value < seat.clock.time ? "coordPreparation" : "coordStep");
    } else if (ids.includes(key)) launches[key] = value;
    else request[key] = value;
  }
  const plan = preview({ ...request, launches });
  if (!plan || !Array.isArray(plan.rows) || plan.rows.length !== ids.length || plan.rows.some((row, i) => row.id !== ids[i])) {
    return { invalid, reason: "coordInvalid" };
  }
  const { first, meetAt, deadline, rows } = plan;
  if (!onClock(meetAt) || meetAt < first) invalid.set("meetAt", finite(first) ? "coordTooEarly" : "coordPreparation");
  if (!onClock(deadline) || deadline < meetAt) invalid.set("deadline", "coordDeadlineInvalid");
  for (const row of rows) {
    if (!invalid.has(row.id) && row.reason) invalid.set(row.id, row.reason);
  }
  const pvp = seat.mode === "pvp";
  const choice = !pvp || Object.hasOwn(fallbackKeys, fallback);
  const valid = plan.valid && !invalid.size && finite(first) && rows.every(r =>
    onClock(r.launchAt) && finite(r.arrival) && finite(r.margin) && r.margin > 0);
  const command = valid && choice && { ...request, meetAt, deadline,
    launches: rows.map(r => r.launchAt), ...(pvp && { fallback }) };
  const reason = invalid.values().next().value ?? (!valid ? "coordInvalid" : !choice ? "coordChoice" : null);
  return { plan, invalid, reason, command };
}

export function createPlanner({ byId, node, listen, model, title, tr, port, locate, update, send, canEdit }) {
  const editor = node("div", "", "coord-plan small");
  const status = node("section", "", "box");
  status.id = "coord-status";
  status.hidden = editor.hidden = true;
  byId("map").closest(".map-area").prepend(status);
  const clock = node("p");
  const feedback = node("p");
  feedback.setAttribute("role", "status");
  const policy = node("label");
  const policyLabel = node("span");
  const select = node("select");
  select.id = "coord-fallback";
  policy.append(policyLabel, select);
  const fields = new Map();
  let editing, statusKey;

  function field(key) {
    const row = node("div");
    const heading = node("strong");
    const label = node("label"), text = node("span"), input = node("input");
    input.type = "time";
    input.step = "15";
    input.required = true;
    input.dataset.coordTime = key;
    label.append(text, input);
    const detail = node("p"), reason = node("p", "", "coord-error");
    detail.id = "coord-info-" + key;
    reason.id = "coord-error-" + key;
    input.setAttribute("aria-describedby", detail.id + " " + reason.id);
    row.append(heading, label, detail, reason);
    fields.set(key, { heading, text, input, detail, reason });
    return row;
  }

  listen(editor, "input", event => {
    if (!editing) return;
    const input = event.target;
    if (input === select) editing.fallback = select.value;
    else if (input.dataset.coordTime) editing.edits.set(input.dataset.coordTime,
      input.valueAsNumber / 60000 - startMinutes);
    update();
  });
  // An untouched field may have been focused while its automatic time
  // changed. Refresh it before allowing confirmation.
  listen(editor, "focusout", event => {
    if (editing && event.target.dataset.coordTime) update();
  });

  function hide() {
    editing = null;
    editor.hidden = true;
    fields.clear();
    editor.replaceChildren();
    select.replaceChildren();
  }

  function review(draft, button) {
    const seat = model();
    if (editing !== draft) {
      hide();
      editing = draft;
      editor.hidden = false;
      editor.append(clock, field("meetAt"), field("deadline"), ...draft.ids.map(field), policy, feedback);
      policy.hidden = seat.mode !== "pvp";
      if (!policy.hidden) {
        for (const value of ["", "proceed", "cancel"]) select.append(new Option("", value));
        select.value = draft.fallback ?? "";
      }
    }
    const { plan, invalid, reason, command } = schedule(seat, draft, port.preview);
    clock.textContent = tr("coordFirst", strikeTime(plan?.first));
    if (!policy.hidden) {
      policyLabel.textContent = tr("coordFallback");
      for (const option of select.options) option.textContent = tr(fallbackKeys[option.value] ?? "coordChoice");
    }
    let aligned = true;
    for (const [key, { input, text, heading, detail, reason }] of fields) {
      const row = plan?.rows.find(r => r.id === key);
      const group = seat.flights[key];
      const value = group ? row?.launchAt : plan?.[key];
      const bad = invalid.get(key);
      const shown = draft.edits.has(key) ? draft.edits.get(key) : value;
      const base = group && seat.bases[group.base].name;
      const name = group && title(group);
      heading.textContent = group ? name.startsWith(base + " ") ? name : name + " · " + base : "";
      text.textContent = tr(group ? "coordTakeoff" : key === "meetAt" ? "coordMeeting" : "coordDeadline");
      input.setAttribute("aria-label", [heading.textContent, text.textContent].filter(Boolean).join(" · "));
      input.setAttribute("aria-invalid", String(!!bad));
      const expected = finite(shown) ? Math.round((shown + startMinutes) * 60000) : NaN;
      if (!Object.is(input.valueAsNumber, expected)) {
        if (input === document.activeElement) aligned = false;
        else input.value = finite(shown) ? strikeTime(shown) : "";
      }
      const margin = row?.margin;
      const reserve = !finite(margin) ? "—" : margin > 0 && margin < .01 ? "<0.01" : +margin.toFixed(2);
      detail.textContent = row && finite(row.arrival) && (!bad || bad === row.reason) ?
        tr("coordArrivalFuel", strikeTime(row.arrival), reserve) : "";
      reason.textContent = bad ? tr(bad) : "";
    }
    const message = tr(reason ?? "coordEarly");
    if (feedback.textContent !== message) feedback.textContent = message;
    feedback.className = reason ? "coord-error" : "";
    button("coordAuto", () => {
      draft.edits.clear();
      update();
    });
    button("coordConfirm", () => {
      if (command && aligned) send(command);
    }, tr("coordConfirm"), null, !command || !aligned);
  }

  function syncStatus(pending, writable) {
    const seat = model();
    const plans = plansFor(seat);
    const deciding = p => p.awaiting || seat.mode === "pvp" &&
      seat.clock.time >= p.meetAt && seat.clock.time < p.deadline;
    plans.sort((a, b) => Number(deciding(b)) - Number(deciding(a)) || a.deadline - b.deadline);
    const rows = plans.map(p => {
      const row = node("article");
      row.dataset.wave = p.id;
      const urgent = deciding(p);
      const name = targetUnit(seat, p.target);
      const heading = node("strong", tr(p.awaiting ? "coordDecision" : "coordProgress",
        p.wave, p.present.length, p.ids.length, strikeTime(p.deadline)));
      if (urgent) heading.setAttribute("role", "alert");
      const summary = node("summary", [name ? title(name) : tr("contactExpired"),
        tr("coordMapPoint") + " · " + pointLabel(p.point),
        tr("coordMeeting") + " " + strikeTime(p.meetAt),
        urgent && !p.awaiting && tr("coordWindow", strikeTime(p.deadline)),
        p.fallback && tr("coordFallback") + " · " + tr(fallbackKeys[p.fallback])].filter(Boolean).join(" · "));
      const details = node("details", "", "small");
      details.append(summary);
      for (const id of p.ids) {
        const g = seat.flights[id];
        const state = p.present.includes(id) ? tr("coordHolding") :
          g?.order?.coordination === p.id ? tr("coordTakeoff") + " " + strikeTime(g.order.launchAt) : tr("coordMissing");
        details.append(node("p", (g ? title(g) : id) + " · " + state));
      }
      const buttons = node("div", "", "controls");
      function action(decision, key, allowed = true) {
        const button = node("button", tr(key));
        button.dataset.plan = p.id;
        button.dataset.deadline = p.deadline;
        button.dataset.decision = decision;
        button.disabled = decision !== "locate" && (!allowed || !!pending || !writable);
        buttons.append(button);
      }
      action("locate", "coordLocate");
      if (urgent) {
        action("proceed", "coordProceed", p.canProceed);
        action("wait", "coordWait", p.canWait);
      }
      action("cancel", "coordCancel");
      row.append(heading, details, buttons);
      return row;
    });
    const key = rows.map(r => r.outerHTML).join("");
    if (statusKey === key) return;
    statusKey = key;
    const expanded = new Set([...status.querySelectorAll("details[open]")].map(d => d.parentNode.dataset.wave));
    const active = status.contains(document.activeElement) && document.activeElement.dataset;
    for (const row of rows) row.querySelector("details").open = expanded.has(row.dataset.wave);
    status.replaceChildren(...rows);
    status.hidden = !rows.length;
    if (active) [...status.querySelectorAll("button")].find(b =>
      b.dataset.plan === active.plan && b.dataset.decision === active.decision)?.focus({ preventScroll: true });
  }

  listen(status, "click", event => {
    const button = event.target.closest("button");
    if (!button || button.disabled || event.detail > 1) return;
    const { plan, deadline, decision } = button.dataset;
    const current = plansFor(model()).find(p => p.id === plan && p.deadline === Number(deadline));
    if (!current) return;
    if (decision === "locate") locate(current.point);
    else if (canEdit()) send({ kind: "coordDecision", plan, deadline: current.deadline, decision }, []);
  });

  function meetings(draft, cursor) {
    const seat = model(), plans = plansFor(seat);
    if (draft?.point) plans.push(draft);
    return plans.map(plan => {
      const objective = targetUnit(seat, plan.target)?.pos;
      const points = [plan.point, ...plan.route];
      if (objective) points.push(objective);
      else if (plan === draft && cursor && plan.route.length < 31) points.push(cursor);
      return { points, label: plan.wave ? tr("coordMapWave", plan.wave) : tr("coordMapPoint") };
    });
  }

  return { editor, review, hide, meetings, syncStatus, reset() {
    hide();
    status.hidden = true;
    statusKey = null;
    status.replaceChildren();
  } };
}
