import { languages, labels } from "./labels.js";
import { symbolId, shipLabel, resolveIcon, projectTracks } from "./chart.js";
import { createGuide, rosterStatus } from "./cards.js";
import { createChart } from "./map-events.js";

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

function tone(key) {
  if (["evStart", "evLand", "evLaunch", "evDivert"].includes(key)) return "faction";
  if (["evStrike", "evHitClosed", "evCruiserAA"].includes(key)) return "result";
  if (["evStrikeSunk", "evShipSunk", "evFlightDestroyed", "evStrikeDestroyedBase", "evBaseDestroyed"].includes(key)) return "loss";
  return "notice";
}

// Only the isolated host supplies the asset route. Importing the module alone
// neither requests reference media nor opens a room.
export async function createBoard(assetBase, { chartPort, definition } = {}) {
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
  let model, tracks, filter;
  const tr = (key, ...args) => {
    const index = languages.indexOf(byId("language").value);
    if (key === "setupHint" && chartPort?.command) return labels.chartSetup[index];
    if (key === "navigation") return labels.navigation[index] + " " + labels.chartControls[index];
    const text = labels[key]?.[index] ?? key;
    return args.length ? text.replace(/\{(\d+)\}/g, (_, i) => args[i]) : text;
  };
  // Only the room-bound public definition can supply performance data.
  const config = () => (definition?.rulesVersion ?? 1) === model.scenario.rulesVersion ? definition : null;
  const profile = type => config()?.types[type];
  const ownBases = () => Object.values(model.bases).filter(b => b.side === model.side);
  const flights = () => Object.values(model.flights);
  const entries = () => [...ownBases(), ...flights(), ...tracks.contacts];
  const current = () => [...selected].map(id =>
    model.flights[id] ?? model.bases[id] ?? tracks.contacts.find(c => c.id === id)).filter(Boolean);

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
  const guide = createGuide({ byId, node, assets, root, tr, icon, listen, profile });

  function name(value) {
    if (!value || typeof value !== "object") return String(value);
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

  function renderReports() {
    byId("pane-log").dataset.faction = model.side;
    for (const button of all("#report-filters button")) {
      button.setAttribute("aria-pressed", button.dataset.tone === filter);
    }
    const log = byId("log");
    log.replaceChildren();
    for (const event of model.events) {
      const color = tone(event.key);
      if (filter && color !== filter) continue;
      const item = node("li");
      item.dataset.tone = color;
      item.append(node("time", time(event.time)), tr(event.key).replace(/\{(\d+)\}/g,
        (_, index) => name(event.args[index])));
      log.append(item);
    }
    if (!log.childElementCount) log.append(node("li", tr(filter ? "noFilteredReports" : "noReports")));
  }

  function renderChat() {
    byId("map-chat").hidden = model.waitingForResume || model.mode !== "pvp";
    const list = byId("chat-messages");
    list.replaceChildren();
    if (byId("map-chat").hidden) {
      byId("chat-preview").textContent = "";
      return;
    }
    for (const message of model.chat) list.append(node("li", tr(message.side) + " · " + message.text));
    byId("chat-preview").textContent = list.lastElementChild?.textContent ?? tr("chatEmpty");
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
  }

  const chart = createChart({
    byId, listen, model: () => model, selected, time, tr, assets, profile, port: chartPort,
    tracks: () => tracks, title, icon,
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

  function selection() {
    const units = current();
    byId("selection-detail").textContent = units.map(title).join(" · ");
    byId("close-selection").hidden = !units.length;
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
    const copy = node("span");
    copy.append(node("strong", title(unit)), node("small", detail));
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
    const contacts = tracks.contacts.map(c => unitButton(c, "contact",
      (c.live ? "" : tr("lastPosition") + " · ") + time(c.seen)));
    byId("contacts").replaceChildren(...(contacts.length ? contacts : [node("p", tr("noContacts"), "small")]));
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
      item.title = tr(item.dataset.label);
      item.setAttribute("aria-label", item.title);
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
      tr(results.winner) + " · " + tr("jp") + " " + results.jp + " · " + tr("us") + " " + results.us : "";
    byId("side").replaceChildren(new Option(tr(side), side));
    byId("map-mode").textContent = (phase === "setup" ? tr("deployment") : tr("operationsMap")) + " · " + tr(side);
    guide.render();
    renderReports();
    renderChat();
    roster();
    roomControls?.render(model);
    overflow();
  }

  listen(byId("language"), "change", render);
  // Read-only seats keep focusable controls but cannot change the room.
  listen(byId("speed"), "change", () => {
    const speed = Number(byId("speed").value);
    byId("speed").value = model.clock.speed;
    if (model.clock.speeds.includes(speed)) roomControls?.speed(speed);
  });
  for (const key of ["controls", "help"]) click("open-" + key, () => {
    byId("dialog-title").textContent = tr(key);
    byId("instructions").textContent = key === "controls" ? tr("navigation") : byId("setup").querySelector("p").textContent;
    dialog.showModal();
  });
  for (const button of all("button[aria-expanded]")) {
    if (button.id === "toggle-map-notes") continue;
    listen(button, "click", () => {
      const panel = byId(button.getAttribute("aria-controls"));
      panel.hidden = !panel.hidden;
      button.setAttribute("aria-expanded", !panel.hidden);
    });
  }
  for (const button of all("#report-filters button")) listen(button, "click", () => {
    filter = filter === button.dataset.tone ? null : button.dataset.tone;
    renderReports();
  });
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
    filter = null;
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
  function boardSnapshot(next) {
    if (lifetime.signal.aborted) throw new Error("Closed board");
    if (!next || next.scenario?.id !== "midway-1942" ||
        model && (model.roomId !== next.roomId || model.side !== next.side)) {
      destroy();
      return;
    }
    if (model?.epoch !== next.epoch) reset();
    model = next;
    tracks = projectTracks(model, selected);
    for (const id of selected) if (!entries().some(unit => unit.id === id)) selected.delete(id);
    document.body.hidden = false;
    render();
  }
  return { boardSnapshot, destroy, bindRoomControls(controls) { roomControls = controls; } };
}
