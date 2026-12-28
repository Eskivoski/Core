import { languages, labels } from "./labels.js";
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
export async function createBoard(assetBase, { chartPort } = {}) {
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
  let model, filter;
  const tr = key => {
    const index = languages.indexOf(byId("language").value);
    if (key === "setupHint" && chartPort?.command) return labels.chartSetup[index];
    if (key === "navigation") return labels.navigation[index] + " " + labels.chartControls[index];
    return labels[key]?.[index] ?? key;
  };
  const ownBases = () => Object.values(model.bases).filter(b => b.side === model.side);
  const flights = () => Object.values(model.flights);
  const entries = () => [...ownBases(), ...flights(), ...model.contacts];
  const current = () => entries().filter(unit => selected.has(unit.id));

  function icon(type) {
    const symbol = assets.symbols[type];
    if (!symbol) return node("span", "?");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    const path = document.createElementNS(svg.namespaceURI, "path");
    svg.setAttribute("class", "unit-icon");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("viewBox", assets.viewBox.join(" "));
    path.setAttribute("d", assets.geometry[symbol.shape].path);
    svg.append(path);
    return svg;
  }

  for (const flag of all(".legend b")) {
    const image = new Image();
    image.alt = "";
    image.src = new URL(assets.files[assets.flags[flag.dataset.faction]].href, root);
    flag.prepend(image);
  }
  byId("toggle-aircraft-guide").replaceChildren(icon("ww2-pacific.wildcat"));
  for (const [type, symbol] of Object.entries(assets.symbols)) {
    const row = node("li");
    row.append(icon(type), symbol.shape);
    byId("aircraft-guide-list").append(row);
  }

  function name(value) {
    if (!value || typeof value !== "object") return String(value);
    const label = value.title || value.label || value.designation ||
      tr(value.kind === "naval" ? "unknownNaval" : "unknownAircraft");
    return [label, value.number].filter(Boolean).join(" ");
  }
  const title = unit => name(unit.name ?? unit);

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

  const chart = createChart({
    byId, listen, model: () => model, selected, time, tr, assets, port: chartPort,
    select(unit, shift) {
      const contact = model.contacts.includes(unit);
      const multi = model.phase !== "setup" && !contact && (shift || byId("multi").checked);
      if (!multi) selected.clear();
      if (multi && selected.has(unit.id)) selected.delete(unit.id);
      else selected.add(unit.id);
      if (unit.base) expanded.add(unit.base);
      byId(contact ? "tab-contacts" : "tab-units").click();
      roster();
    }
  });

  function selection() {
    const units = current();
    byId("selection-detail").textContent = units.map(title).join(" · ");
    byId("close-selection").hidden = !units.length;
    for (const row of all("[data-unit]")) row.setAttribute("aria-pressed", selected.has(row.dataset.unit));
    chart.sync(units.find(unit => unit.id === selected.values().next().value));
  }

  function unitButton(unit, kind, detail) {
    const button = node("button", "", "unit " + kind);
    button.dataset.unit = unit.id;
    const profile = unit.counter;
    const card = node("span", "", "roster-card " + (kind === "flight" ? "air " + unit.side :
      kind === "base-button" ? "surface" : "unknown"));
    card.append(node("span", profile?.designation), icon(profile?.typeId),
      node("span", profile?.formation ?? unit.count));
    const copy = node("span");
    copy.append(node("strong", title(unit)), node("small", detail));
    button.append(card, copy);
    button.onclick = event => {
      const wasSelected = selected.has(unit.id);
      if ((!byId("multi").checked && !event.shiftKey) || kind === "contact") selected.clear();
      if (wasSelected) selected.delete(unit.id);
      else selected.add(unit.id);
      selection();
    };
    return button;
  }

  function roster() {
    const fleet = byId("fleet");
    fleet.dataset.faction = model.side;
    fleet.replaceChildren();
    for (const base of ownBases()) {
      const groups = flights().filter(g => (g.base || g.origin) === base.id);
      const row = node("div", "", "base-row");
      row.append(unitButton(base, "base-button", tr(base.kind)));
      fleet.append(row);
      if (!groups.length) continue;
      const toggle = node("button", "", "base-toggle");
      const list = groups.map(group => unitButton(group, "flight", group.count));
      function display() {
        const open = expanded.has(base.id);
        toggle.textContent = groups.length + (open ? " −" : " +");
        toggle.setAttribute("aria-label", title(base) + " · " + groups.length);
        toggle.setAttribute("aria-expanded", open);
        for (const item of list) item.hidden = !open;
      }
      toggle.onclick = () => {
        if (expanded.has(base.id)) expanded.delete(base.id);
        else expanded.add(base.id);
        display();
      };
      display();
      row.append(toggle);
      fleet.append(...list);
    }
    const contacts = model.contacts.map(c => unitButton(c, "contact",
      (c.live ? "" : tr("lastPosition") + " · ") + time(c.seen)));
    byId("contacts").replaceChildren(...(contacts.length ? contacts : [node("p", tr("noContacts"), "small")]));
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
    for (const id of selected) if (!entries().some(unit => unit.id === id)) selected.delete(id);
    document.body.hidden = false;
    render();
  }
  return { boardSnapshot, destroy, bindRoomControls(controls) { roomControls = controls; } };
}
