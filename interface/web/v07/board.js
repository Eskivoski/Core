import { languages, labels } from "./labels.js";
import { symbolId, shipLabel, resolveIcon, projectTracks, lossMarker } from "./chart.js";
import { createGuide, rosterStatus } from "./cards.js";
import { createChart } from "./map-events.js";
import { createReports, reportedClass } from "./reports.js";
import { reportLabels } from "./report-labels.js";
import { createAlarm, createChat } from "./communications.js";
import { canFollowContact } from "./order-plans.js";

const byId = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);

function node(tag, text = "", className = "") {
  const element = document.createElement(tag);
  element.textContent = text;
  element.className = className;
  return element;
}

function time(minutes) {
  const elapsed = 270 + Math.floor(minutes);
  return [Math.floor(elapsed / 60), elapsed % 60].map(n => String(n).padStart(2, "0")).join(":");
}

function speedOption(clock, speed) {
  const minutes = clock.limitMinutes / (clock.scale * speed);
  const duration = Number.isInteger(minutes / 60) ? (minutes / 60) + " h" : minutes + " min";
  return new Option((speed === .5 ? "½" : speed) + "× · " + duration, speed);
}

// Only the isolated host supplies the asset route. Importing the module alone
// neither requests reference media nor opens a room.
export async function createBoard(assetBase, { chartPort, definition, chartChanged, languageChanged,
  review = false, scenarioId = "midway-1942" } = {}) {
  if (review && chartPort) throw new Error("A review cannot control a seat");
  const root = new URL(assetBase, location.href);
  if (root.origin !== location.origin) throw new Error("Expected same-origin board assets");
  const response = await fetch(new URL("manifest.json", root));
  if (!response.ok) throw new Error("Reference assets unavailable");
  const assets = await response.json();
  const toolbar = byId("toolbar");
  const dialog = document.querySelector("dialog");
  const selected = new Set(), expanded = new Set();
  const lifetime = new AbortController();
  const listen = (element, event, handler) =>
    element.addEventListener(event, handler, { signal: lifetime.signal });
  const click = (id, handler) => listen(byId(id), "click", handler);
  let model, tracks;
  const tr = (key, ...args) => {
    const index = languages.indexOf(byId("language").value);
    if (key === "setupHint" && chartPort?.command) return labels.chartSetup[index];
    if (key === "navigation") return labels.navigation[index] + " " + labels.chartControls[index];
    const text = (labels[key] ?? reportLabels[key])?.[index] ?? key;
    return args.length ? text.replace(/\{(\d+)\}/g, (_, i) => args[i]) : text;
  };
  // Only the room-bound public definition can supply performance data.
  const config = () => (definition?.rulesVersion ?? 1) === model.scenario.rulesVersion ? definition : null;
  const profile = type => config()?.types[type];
  const ownBases = () => Object.values(model.bases).filter(b => model.side === "all" || b.side === model.side);
  const flights = () => Object.values(model.flights);
  const unitById = id => model.flights[id] ?? model.bases[id] ?? tracks.contacts.find(c => c.id === id);
  const current = () => [...selected].map(unitById).filter(Boolean);

  function icon(type) {
    const symbol = resolveIcon(assets, type);

    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("class", "unit-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", assets.viewBox.join(" "));
    if (!symbol) {
      const { ringRadius, dotRadius, strokeWidth } = assets.missingImage.unknown;
      for (const radius of [ringRadius, dotRadius]) {
        const circle = document.createElementNS(svg.namespaceURI, "circle");
        circle.setAttribute("r", radius);
        if (radius === dotRadius) circle.setAttribute("class", "contact-dot");
        else circle.setAttribute("stroke-width", strokeWidth);
        svg.append(circle);
      }
      return svg;
    }
    path.setAttribute("d", assets.geometry[symbol.shape].path);
    svg.append(path);
    const detail = assets.geometry[symbol.shape].detail;
    if (detail) {
      const line = document.createElementNS(svg.namespaceURI, "path");
      line.setAttribute("class", "icon-detail");
      line.setAttribute("d", detail);
      svg.append(line);
    }
    if (symbol.scout) {
      const circle = document.createElementNS(svg.namespaceURI, "circle");
      const { x, y, radius, strokeWidth } = assets.scoutMark;
      circle.setAttribute("cx", x);
      circle.setAttribute("cy", y);
      circle.setAttribute("r", radius);
      circle.setAttribute("stroke-width", strokeWidth);
      svg.append(circle);
    }
    return svg;
  }

  for (const flag of all(".legend b")) {
    const image = new Image();
    image.alt = "";
    image.src = new URL(assets.files[assets.flags[flag.dataset.faction]].href, root);
    flag.prepend(image);
  }
  byId("midway-card-name").after(icon("ww2-pacific.midway"));
  const guide = createGuide({ byId, node, assets, root, tr, icon, listen, profile });

  function name(value) {
    if (!value || typeof value !== "object") return String(value);
    if (!value.label && reportedClass(value)) return value.unitType ?
      tr(value.unitType) : tr("possibleShipType", tr(value.observedClass));
    const label = value.title || value.label || value.designation ||
      tr(value.kind === "naval" ? "unknownNaval" : "unknownAircraft");
    return [label, value.number].filter(Boolean).join(" ");
  }
  function title(unit) {
    if (!unit.type) return name(unit.name ?? unit);
    const { designation, section, qualifier, diverted, number, serial, title } = unit.name;
    const label = profile(unit.type)?.label ?? title;
    const parts = designation ? [designation, section && tr("squadronSection", section),
      qualifier && tr(qualifier), label] : [number || serial ? tr("numberedAircraft", label, serial || number) : label];
    const part = unit.counter?.part;
    if (part) parts.push(part.sparse ? String(part.index) : part.index + "/" + part.total);
    if (diverted) parts.push(tr("divertedGroup"));
    return parts.filter(Boolean).join(" · ");
  }

  function choose(unit, shift, toggle) {
    if (chart.target(unit)) return;
    const contact = model.contacts.includes(unit);
    const first = current()[0];
    const multi = model.phase !== "setup" && !contact && (shift || byId("multi").checked) &&
      first?.side === model.side && !!first.type === !!unit.type &&
      (unit.type || (!first.island && !unit.island && first.hp > 0 && unit.hp > 0));
    const remove = (toggle || multi) && selected.has(unit.id);
    if (!multi) selected.clear();
    if (remove) selected.delete(unit.id);
    else selected.add(unit.id);
    if (unit.base) expanded.add(unit.base);
    byId(contact ? "tab-contacts" : "tab-units").click();
    if (toggle) selection();
    else roster();
    const loss = remove ? null : lossMarker(unit);
    if (loss) chart.locate(loss.pos);
  }

  const chart = createChart({
    byId, listen, model: () => model, selected, time, tr, assets, profile, port: chartPort,
    tracks: () => tracks, title, icon, chartChanged,
    current, node, name,
    finishSelection() {
      const first = selected.values().next().value;
      selected.clear();
      if (first) selected.add(first);
      byId("multi").checked = false;
      selection();
    },
    select: (unit, shift) => choose(unit, shift, false)
  });

  const alarm = createAlarm({ button: byId("detection-alarm"), listen, tr, assets, root });
  const chat = createChat({ byId, node, listen, port: chartPort, tr });
  const reports = createReports({ byId, node, listen, model: () => model, tr, name, title, time, chart,
    selectIsland(unit) {
      const active = selected.has(unit.id);
      selected.clear();
      if (!active) selected.add(unit.id);
      selection();
      if (!active) chart.locate(unit.pos);
    },
    select(unit) {
      if (chart.aiming) return;
      selected.clear();
      selected.add(unit.id);
      if (unit.base) expanded.add(unit.base);
      byId("tab-units").click();
      roster();
    }
  });

  // A restored PvP room is inspectable before either player can issue orders.
  function flightDetails(unit) {
    if (!unit || model.replay || model.flights[unit.id] !== unit || unit.side !== model.side) return [];
    const levels = ["lowFlightLevel", "mediumFlightLevel", "highFlightLevel"];
    const details = [];
    const air = unit.elements.find(e => e.status === "air");
    if (levels[air?.level]) {
      let altitude = tr("flightAltitude") + " · " + tr(levels[air.level]);
      if (levels[air.levelTarget] && air.levelChangeAt > model.clock.time) {
        const delay = Math.ceil(air.levelChangeAt - model.clock.time);
        altitude += " → " + tr(levels[air.levelTarget]) + " · " + tr("nextLevel", tr("minutes", delay));
      }
      details.push(altitude);
    }
    if (unit.payload === "bombs" || unit.payload === "torpedo") {
      details.push(tr(unit.payload === "bombs" ? "kateBombs" : "kateTorpedo"));
    }
    return details;
  }

  const numbers = values => [...new Set(values)].sort((a, b) => a - b).join(" / ");
  const speedDetail = speeds => tr("currentSpeed", tr("aircraftCardKnots", numbers(speeds)));

  function operatingDetails(unit) {
    if (!unit || model.replay || unit.side !== model.side) return [];
    if (model.bases[unit.id] === unit && !unit.island && Number.isFinite(unit.speed)) {
      const speed = unit.hp > 0 && unit.route.length ? unit.routeSpeed ?? unit.speed : 0;
      return [speedDetail([Math.round(speed)])];
    }
    if (model.flights[unit.id] !== unit) return [];
    const airborne = unit.elements.filter(e => e.status === "air");
    const speeds = airborne.map(e => e.speed).filter(Number.isFinite).map(Math.round);
    const radii = airborne.map(e => e.navalDetectionRadius).filter(Number.isFinite);
    const details = [];
    if (speeds.length) details.push(speedDetail(speeds));
    else if (!airborne.length && unit.count > 0) details.push(speedDetail([0]));
    if (radii.length) details.push(tr("scoutRadius", numbers(radii)));
    return details;
  }

  function trackingDetails(unit) {
    const targets = new Map();
    for (const e of unit.elements ?? []) {
      if (e.status !== "air" || e.kind !== "follow" || e.returning || !e.target) continue;
      targets.set(e.target, targets.get(e.target) || e.observingTarget);
    }
    return [...targets].map(([id, observing]) => {
      const target = model.contacts.find(c => c.id === id);
      return tr(observing ? "trackingTarget" : "reacquiringTarget", target ? title(target) : tr("contactExpired"));
    });
  }

  function selection() {
    const units = current();
    reports.inspect(units[0]);
    const details = units.length === 1 ? flightDetails(units[0]) : [];
    byId("selection-tracking").textContent = units.flatMap(trackingDetails).join("\n");
    byId("selection-detail").textContent = [...units.map(title), ...details].join(" · ");
    byId("selection-operating").textContent = units.length === 1 ? operatingDetails(units[0]).join(" · ") : "";
    byId("close-selection").hidden = !units.length;
    renderContacts(units);
    for (const row of all("[data-unit]")) row.setAttribute("aria-pressed", selected.has(row.dataset.unit));
    chart.sync(units[0]);
  }

  function unitButton(unit, kind, detail) {
    const button = node("button", "", "unit " + kind);
    button.dataset.unit = unit.id;
    const known = resolveIcon(assets, symbolId(unit));
    const air = kind === "flight" || kind === "contact" && known?.portrait;
    const side = unit.side ?? (model.side === "us" ? "jp" : "us");
    const style = air ? "air " + side : known ? "surface" : "unknown";
    const card = node("span", "", "roster-card " + style);
    let code, footer;
    if (kind === "flight") {
      const designation = unit.name.designation ?? unit.counter?.designation;
      const prefix = model.bases[unit.origin]?.name + " ";
      const short = designation?.startsWith(prefix) ? designation.slice(prefix.length) : designation;
      code = short && short.length <= 8 ? short : unit.name.title;
      footer = model.bases[unit.base]?.name;
    } else if (kind === "base-button") {
      [code, footer] = shipLabel(unit);
      if (!model.replay) {
        button.title = tr("reorderBase");
        button.setAttribute("aria-keyshortcuts", "Alt+ArrowUp Alt+ArrowDown");
      }
    } else {
      code = unit.label;
      footer = unit.number;
    }
    card.append(node("span", code), icon(symbolId(unit)), node("span", footer));
    const copy = node("span"), status = node("small", detail);
    if (kind === "contact" && (unit.eliminated || unit.sunk)) status.dataset.tone = "loss";
    copy.append(node("strong", title(unit)), status);
    button.append(card, copy);
    button.onclick = event => choose(unit, event.shiftKey, true);
    return button;
  }

  const fleet = byId("fleet");
  let fleetOrder = [], dragged;
  function reorder(id, target, after) {
    if (target === id || !fleetOrder.includes(target)) return;
    fleetOrder = fleetOrder.filter(key => key !== id);
    fleetOrder.splice(fleetOrder.indexOf(target) + Number(after), 0, id);
    chartChanged?.();
  }
  listen(fleet, "keydown", event => {
    const key = event.target.closest(".base-button")?.dataset.unit;
    if (model.replay || !key || !event.altKey || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
    event.preventDefault();
    const down = event.key === "ArrowDown";
    reorder(key, fleetOrder[fleetOrder.indexOf(key) + (down ? 1 : -1)], down);
    roster();
    document.activeElement.scrollIntoView({ block: "nearest" });
  });
  const clearDrop = () => fleet.querySelector(".drop-before, .drop-after")?.classList.remove("drop-before", "drop-after");
  listen(fleet, "dragstart", event => {
    dragged = event.target.closest(".base-row")?.dataset.base;
    if (!dragged) return;
    event.dataTransfer.setData("text/plain", dragged);
    event.dataTransfer.effectAllowed = "move";
  });
  function dropTarget(event) {
    const row = event.target.closest(".base-row, .flight");
    if (!row || row.dataset.base === dragged) return;
    const rect = row.getBoundingClientRect();
    const after = row.classList.contains("flight") || event.clientY > rect.top + rect.height / 2;
    return { row, after };
  }
  listen(fleet, "dragover", event => {
    if (!dragged) return;
    event.preventDefault();
    clearDrop();
    const target = dropTarget(event);
    if (target) target.row.classList.add(target.after ? "drop-after" : "drop-before");
  });
  listen(fleet, "dragleave", event => { if (!fleet.contains(event.relatedTarget)) clearDrop(); });
  listen(fleet, "drop", event => {
    if (!dragged) return;
    event.preventDefault();
    const target = dropTarget(event);
    if (target) reorder(dragged, target.row.dataset.base, target.after);
    dragged = null;
    roster();
  });
  listen(fleet, "dragend", () => {
    if (!dragged) return;
    dragged = null;
    roster();
  });

  function renderContacts(units) {
    const list = byId("contacts");
    const focus = list.contains(document.activeElement) ? document.activeElement.dataset.unit : null;
    const scroll = list.scrollTop;
    const canTrack = model.phase === "play" && !model.replay && !model.waitingForResume;
    const contacts = [...tracks.contacts]
      .sort((a, b) => Number(!!(a.eliminated || a.sunk)) - Number(!!(b.eliminated || b.sunk)))
      .map(c => {
        const trackable = canTrack && c.source === "visual" && units.some(g => canFollowContact(chartPort, g, c));
        const status = reports.status(c);
        return unitButton(c, "contact", trackable ? status + " · " + tr("canFollowContact") : status);
      });
    list.replaceChildren(...(contacts.length ? contacts : [node("p", tr("noContacts"), "small")]));
    list.scrollTop = scroll;
    if (focus) contacts.find(row => row.dataset.unit === focus)?.focus({ preventScroll: true });
  }

  function roster() {
    const { baseStatus, flightStatus } = rosterStatus(model, config(), tr, time);
    const focus = document.activeElement;
    const focused = focus.dataset.unit ?? focus.closest(".base-row")?.dataset.base;
    const scroll = fleet.scrollTop;
    const bases = ownBases().map(b => b.id);
    fleetOrder = fleetOrder.filter(id => bases.includes(id));
    for (const id of bases) if (!fleetOrder.includes(id)) fleetOrder.push(id);
    fleet.dataset.faction = model.side;
    const rows = [];
    for (const id of fleetOrder) {
      const base = model.bases[id];
      const groups = flights().filter(g => (g.base || g.origin) === id);
      const row = node("div", "", "base-row");
      row.draggable = !model.replay;
      row.dataset.base = id;
      row.append(unitButton(base, "base-button", baseStatus(base)));
      rows.push(row);
      if (!groups.length) continue;
      const toggle = node("button", "", "base-toggle");
      const list = groups.map(group => {
        const button = unitButton(group, "flight", flightStatus(group));
        button.dataset.base = id;
        return button;
      });
      function display() {
        const open = expanded.has(id);
        toggle.textContent = groups.length + (open ? " −" : " +");
        toggle.setAttribute("aria-label", tr(open ? "collapseGroups" : "expandGroups", title(base)));
        toggle.setAttribute("aria-expanded", open);
        for (const item of list) item.hidden = !open;
      }
      toggle.onclick = () => {
        if (expanded.has(id)) expanded.delete(id);
        else expanded.add(id);
        display();
      };
      display();
      row.append(toggle);
      rows.push(...list);
    }
    if (!dragged) {
      fleet.replaceChildren(...rows);
      fleet.scrollTop = scroll;
    }
    if (focused && !focus.isConnected) {
      const row = [...all("[data-unit]")].find(item => item.dataset.unit === focused);
      const next = focus.classList.contains("base-toggle") ? row?.nextElementSibling : row;
      next?.focus({ preventScroll: true });
    }
    selection();
  }

  function overflow() {
    const needed = toolbar.scrollWidth > toolbar.clientWidth + 1;
    for (const id of ["previous", "next"]) byId(id).hidden = !needed;
  }
  for (const [id, direction] of [["previous", -1], ["next", 1]]) {
    click(id, () => toolbar.scrollBy(direction * toolbar.clientWidth * .8, 0));
  }
  listen(toolbar, "focusin", event => event.target.scrollIntoView({ block: "nearest", inline: "nearest" }));
  const resize = new ResizeObserver(() => { overflow(); chart.paint(); });
  resize.observe(byId("map"));
  resize.observe(document.querySelector(".strip"));

  let roomControls, speedScale;
  function render() {
    const lang = byId("language").value;
    document.documentElement.lang = lang;
    for (const item of all("[data-text]")) item.textContent = tr(item.dataset.text);
    for (const item of all("[data-label]")) {
      const label = tr(item.dataset.label);
      item.setAttribute("aria-label", label);
      if (item.matches("button, input, select")) item.title = label;
    }
    const { phase, side, clock, results } = model;
    byId("clock").textContent = time(clock.time);
    byId("pause").textContent = tr(clock.paused && phase === "play" ? "resume" : "pause");
    const speeds = clock.speeds.length ? clock.speeds : [clock.speed];
    const options = byId("speed").options;
    const scale = clock.limitMinutes / clock.scale;
    if (speedScale !== scale || options.length !== speeds.length ||
        speeds.some((speed, i) => Number(options[i].value) !== speed)) {
      speedScale = scale;
      byId("speed").replaceChildren(...speeds.map(speed => speedOption(clock, speed)));
    }
    byId("speed").value = clock.speed;
    byId("setup").hidden = phase !== "setup";
    byId("end").hidden = phase !== "end";
    byId("result").textContent = results ?
      (results.winner === "draw" ? tr("draw") : tr("victory", tr(results.winner))) +
      " · " + tr("jp") + " " + results.jp + " · " + tr("us") + " " + results.us +
      (results.decidedByObjectives ? " · " + tr("objectiveResult") : "") : "";
    byId("side").replaceChildren(new Option(tr(side), side));
    byId("map-mode").textContent = (phase === "setup" ? tr("deployment") : tr("operationsMap")) + " · " + tr(side);
    guide.render();
    reports.render();
    chat.render(model);
    alarm.display(model);
    roster();
    roomControls?.render(model);
    overflow();
  }

  listen(byId("language"), "change", () => {
    if (model) render();
    languageChanged?.();
  });
  // Read-only seats keep focusable controls but cannot change the room.
  listen(byId("speed"), "change", () => {
    const speed = Number(byId("speed").value);
    byId("speed").value = model.clock.speed;
    if (model.clock.speeds.includes(speed)) roomControls?.speed(speed);
  });
  for (const key of ["controls", "help"]) click("open-" + key, () => {
    byId("dialog-title").textContent = tr(key);
    byId("instructions").textContent = key === "controls" ? tr("navigation") + " " + tr("measureHelp") : tr("helpOverview");
    dialog.showModal();
  });
  for (const button of all("button[aria-expanded]")) {
    if (button.id === "toggle-map-notes" || button.id === "chat-toggle") continue;
    listen(button, "click", () => {
      const panel = byId(button.getAttribute("aria-controls"));
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", !panel.hidden);
    });
  }
  for (const button of all(".side-tabs button")) listen(button, "click", () => {
    for (const tab of all(".side-tabs button")) {
      tab.setAttribute("aria-pressed", tab === button);
      byId(tab.getAttribute("aria-controls")).hidden = tab !== button;
    }
  });
  const clear = () => { selected.clear(); selection(); };
  click("close-selection", clear);
  listen(byId("multi"), "change", clear);

  function reset() {
    selected.clear();
    expanded.clear();
    guide.reset();
    fleetOrder = [];
    dragged = null;
    reports.reset();
    chat.reset();
    alarm.reset();
    chart.reset();
    dialog.close();
    byId("multi").checked = false;
    for (const button of all("button[aria-expanded=true]:not(.base-toggle)")) button.click();
    byId("tab-units").click();
  }
  function destroy() {
    if (lifetime.signal.aborted) return;
    reset();
    model = null;
    resize.disconnect();
    lifetime.abort();
    document.body.hidden = true;
    document.body.replaceChildren();
  }
  function boardSnapshot(next, savedChart) {
    if (lifetime.signal.aborted) throw new Error("Closed board");
    if (!next || next.scenario?.id !== scenarioId ||
        (review ? !next.replay : model && (model.roomId !== next.roomId || model.side !== next.side))) {
      destroy();
      return;
    }
    if (model?.epoch !== next.epoch) {
      reset();
      if (savedChart && !review) {
        chart.notes.restore(savedChart.notes);
        fleetOrder = [...savedChart.fleetOrder];
      }
    }
    alarm.snapshot(next);
    model = next;
    tracks = projectTracks(model, selected);
    for (const id of selected) if (!unitById(id)) selected.delete(id);
    document.body.hidden = false;
    render();
  }
  return { boardSnapshot, destroy, chat,
    privateChart: () => ({ notes: chart.notes.snapshot(), fleetOrder: [...fleetOrder] }),
    disconnected() { alarm.stop(); chat.status(); },
    bindRoomControls(controls) { roomControls = controls; } };
}
