const losses = new Set(["evStrikeSunk", "evShipSunk", "evFlightDestroyed", "evStrikeDestroyedBase", "evBaseDestroyed"]);
const results = new Set(["evIntercept", "evIntercepted", "evInterceptedEscort", "evStrike", "evHit",
  "evHitClosed", "evHitRunway", "evHitDeck", "evCruiserAA"]);
const routine = new Set(["evStart", "evFuelLoss", "evStrikeReturning", "evLaunch", "evCancelContact",
  "evCancelIntercept", "evLand", "evDivert", "evNoBase", "evTransferDivertFull", "evTransferDivert",
  "evCancelTransfer", "evFollowOrdered", "evEscortFuel", "evEscortDivert", "evEscortNoRecovery", "evEscortComplete"]);
const urgent = new Set(["evStrikeHolding", "evUnderIntercept", "evHitClosed", "evShipSunk", "evBaseDestroyed",
  "evNoBase", "evCancelContact", "evCancelIntercept", "evCoordDeadline"]);

function tone(key) {
  if (losses.has(key)) return "loss";
  if (results.has(key)) return "result";
  return routine.has(key) ? "faction" : "notice";
}

// Only the projected event position or a friendly unit can locate a report.
function position(seat, event) {
  const b = seat.bases[event.unit];
  if (b?.side === seat.side) return b.pos;
  const g = seat.flights[event.unit];
  if (g?.side !== seat.side) return event.position;
  const airborne = g.airborne ?? g.elements.filter(e => e.status === "air");
  return airborne.find(e => e.id === event.element)?.pos ?? airborne[0]?.pos ?? event.position ??
    g.lostPosition ?? seat.bases[g.base]?.pos;
}

export function reportedClass(c) {
  return c.kind === "naval" ? c.unitType ||
    (["carrier", "cruiser"].includes(c.observedClass) ? c.observedClass : null) : null;
}

export function createReports({ byId, node, listen, model, tr, name, title, time, chart, select }) {
  const filters = byId("report-filters"), toggle = byId("toggle-report-filters");
  const log = byId("log"), banner = byId("urgent-report"), locate = byId("urgent-locate");
  const detail = byId("contact-detail"), island = byId("midway-report");
  let filter, dismissed, latest, fixed, marked, previous;

  function render() {
    const seat = model();
    byId("pane-log").dataset.faction = seat.side;
    let label = "reportFilters";
    for (const button of filters.children) {
      const active = button.dataset.tone === filter;
      button.setAttribute("aria-pressed", active);
      if (active) label = button.dataset.text;
    }
    toggle.firstElementChild.textContent = tr(label);
    if (filter) toggle.dataset.tone = filter;
    else delete toggle.dataset.tone;
    const rows = [];
    latest = null;
    for (const event of seat.events) {
      const color = tone(event.key);
      if ((filter && filter !== color) || (event.side && seat.side !== "all" && event.side !== seat.side) ||
          event.time > seat.clock.time) continue;
      const text = tr(event.key, ...event.args.map(name));
      if (text === event.key) continue;
      const item = node("li");
      item.dataset.tone = color;
      const stamp = node("time", time(event.time) + (seat.side === "all" ? " · " + tr(event.side) : ""));
      if (position(seat, event)) {
        const button = node("button");
        button.title = tr("locateUnit");
        button.append(stamp, text);
        button.onclick = () => show(event);
        item.append(button);
      } else item.append(stamp, text);
      rows.push(item);
      if (!latest && urgent.has(event.key)) latest = { event, text, key: JSON.stringify(event) };
    }
    if (!rows.length) rows.push(node("li", tr(filter ? "noFilteredReports" : "noReports")));
    const key = JSON.stringify([document.documentElement.lang, filter, seat.events, rows.length]);
    if (previous !== key) {
      previous = key;
      const focused = log.contains(document.activeElement);
      log.replaceChildren(...rows);
      if (focused) log.focus({ preventScroll: true });
    }
    const showAlert = !seat.replay && seat.phase === "play" && latest &&
      latest.key !== dismissed && seat.clock.time - latest.event.time <= 12;
    banner.hidden = !showAlert;
    const message = showAlert ? tr("urgentReport") + " · " + time(latest.event.time) + " — " + latest.text : "";
    const text = byId("urgent-text");
    if (text.textContent !== message) text.textContent = message;
    locate.disabled = !showAlert || !position(seat, latest.event);
    locate.textContent = tr(locate.disabled ? "cannotLocateUnit" : "locateUnit");
  }

  function show(event) {
    const seat = model();
    const p = position(seat, event);
    if (!p) return;
    const unit = seat.flights[event.unit] ?? seat.bases[event.unit];
    if (unit?.side === seat.side) select(unit);
    chart.locate(p);
  }
  listen(filters, "click", event => {
    const button = event.target.closest("button[data-tone]");
    if (!button) return;
    filter = filter === button.dataset.tone ? null : button.dataset.tone;
    log.scrollTop = 0;
    render();
  });
  listen(locate, "click", () => { if (latest) show(latest.event); });
  listen(byId("dismiss-urgent"), "click", () => {
    dismissed = latest?.key;
    render();
    log.focus({ preventScroll: true });
  });

  function status(c) {
    if (c.sunk) return tr("sunkAt", time(c.sunkAt ?? c.seen));
    if (c.eliminated) return tr("eliminatedContact");
    return c.live ? tr(c.source === "radar" ? "radar" : "visual") + " · " + time(c.seen) :
      tr("lastKnownAt", time(c.seen));
  }
  function estimate(c) {
    if (c.sunk || c.eliminated) return status(c);
    if (c.damage) return tr("damageEstimate", tr(c.damage)) + (c.closed ? " · " + tr("deckClosedEstimate") : "");
    if (c.kind === "naval") return c.unitType ? tr(c.unitType) : reportedClass(c) ?
      tr("possibleShipType", tr(c.observedClass)) : tr("unidentifiedNaval");
    const n = c.observedLosses;
    return n == null ? tr("noEstimate") : tr("lossEstimate",
      tr(n === 0 ? "lossNone" : n <= 2 ? "lossFew" : n <= 5 ? "lossSeveral" : "lossMany"));
  }
  function inspect(unit) {
    const seat = model(), intel = seat.midwayIntel;
    if (unit?.id !== marked) fixed = false;
    marked = unit?.id;
    const c = !fixed && seat.contacts.includes(unit) ? unit : null;
    island.hidden = seat.phase === "setup" || !seat.bases.midway;
    island.textContent = seat.bases.midway?.name ?? "";
    island.setAttribute("aria-pressed", fixed);
    detail.hidden = !fixed && !c;
    const note = byId("note-contact");
    note.hidden = !c?.pos || seat.replay || c.live || !(c.kind === "naval" || c.eliminated);
    note.onclick = note.hidden ? null : () => chart.note(c.pos);
    let assessment, at;
    if (fixed) {
      assessment = tr("midwayVisible");
      if (seat.side === "jp" && intel) {
        const runway = intel.destroyed ? "baseDestroyed" : intel.runway == null ? "runwayUnknown" :
          intel.runway ? "runwayOpen" : "runwayClosed";
        assessment = tr("estimatedInstallations", intel.installations) + " · " + tr(runway);
        if (intel.runwayObservedAt != null) assessment += " (" + time(intel.runwayObservedAt) + ")";
        at = intel.assessedAt;
      }
    } else if (c) {
      assessment = estimate(c);
      if (!c.sunk) at = c.assessedAt;
    }
    byId("contact-name").textContent = fixed ? island.textContent : c ? title(c) : "";
    byId("contact-assessment").textContent = (assessment ?? "") +
      (at != null ? " · " + tr("assessmentTime", time(at)) : "");
  }
  listen(island, "click", () => {
    const midway = model().bases.midway;
    if (chart.target(midway)) return;
    fixed = !fixed;
    inspect(model().contacts.find(c => c.id === marked) ?? model().bases[marked] ?? model().flights[marked]);
    if (fixed) chart.locate(midway.pos);
  });
  return { render, inspect, status, reset() {
    filter = dismissed = latest = marked = previous = null;
    fixed = false;
    log.scrollTop = 0;
  } };
}
