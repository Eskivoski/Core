import { messages } from "./messages.js";

const byId = id => document.getElementById(id);
const pilotNames = { luna: "Luna", sol: "Sol" };
const historyLabels = { advance: "loggedAdvance", circle: "loggedCircle" };
let language = Object.hasOwn(messages, navigator.language.split("-")[0]) ? navigator.language.split("-")[0] : "en";
let session;
let selected;
let enlarged = false;
let pending = false;
let feedback;

function text(key, values = {}) {
  const phrase = messages[language][key];
  return phrase.replace(/\{(\w+)\}/g, (_, name) => values[name]);
}

const number = value => new Intl.NumberFormat(language).format(value);
const pilot = id => pilotNames[id];
const place = id => text(id ?? "start");
const has = name => session.view.capabilities.modules.includes(name);

function el(tag, value = "", className = "") {
  const node = document.createElement(tag);
  node.textContent = value;
  node.className = className;
  return node;
}

function panel(id, label, values) {
  const section = el("section", "", "panel " + id);
  section.id = id;
  const heading = el("h2", text(label, values));
  heading.id = id + "-heading";
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading);
  return section;
}

function button(label, onClick, className = "") {
  const control = el("button", label, className);
  control.type = "button";
  control.addEventListener("click", onClick);
  return control;
}

function renderScore() {
  const section = panel("scoreboard", "scoreboard");
  const scores = el("dl");
  for (const [index, unit] of session.view.aircraft.entries()) {
    const pair = el("div", "", "pilot-" + index);
    pair.dataset.pilot = unit.id;
    pair.append(el("dt", pilot(unit.id)), el("dd", number(unit.score)));
    scores.append(pair);
  }
  section.append(scores);
  return section;
}

function renderResult() {
  const result = session.view.result;
  const winner = result.winner && pilot(result.winner);
  const section = panel("result", result.outcome === "draw" ? "draw" : "win", { pilot: winner });
  const heading = section.firstElementChild;
  heading.tabIndex = -1;
  section.append(el("p", text(result.reason, { pilot: winner })));
  return section;
}

function renderMap() {
  const { aircraft, route, pointsPerBeacon } = session.view;
  const section = panel("map", "map");
  const viewport = el("div", "", "viewport");
  const routeList = el("ol", "", "route");
  routeList.setAttribute("role", "list");
  const detail = has("selection") ? "selection" : has("orders") && session.view.phase === "play" ? "orders" : null;
  const hintText = text("mapPoints", { points: number(pointsPerBeacon) }) + (detail ? " " + text("routeHelp") : "");
  const hint = el("p", hintText, "map-hint");
  const zoom = button(text("zoom"), () => {
    enlarged = !enlarged;
    applyZoom();
  }, "zoom");
  section.firstElementChild.after(zoom, hint);

  function applyZoom() {
    zoom.setAttribute("aria-pressed", String(enlarged));
    viewport.classList.toggle("enlarged", enlarged);
    if (enlarged) {
      viewport.tabIndex = 0;
      viewport.setAttribute("role", "region");
      viewport.setAttribute("aria-label", text("zoom"));
    } else {
      viewport.removeAttribute("tabindex");
      viewport.removeAttribute("role");
      viewport.removeAttribute("aria-labelledby");
      viewport.scrollLeft = 0;
    }
  }

  for (const id of [null, ...route]) {
    const station = el("li", "", "station");
    station.dataset.place = id ?? "start";
    const dot = el("span", "", "beacon");
    dot.setAttribute("aria-hidden", "true");
    const markers = el("div", "", "markers");
    aircraft.forEach((unit, index) => {
      if (unit.position !== id) return;
      const label = pilot(unit.id);
      const style = "marker pilot-" + index;
      const marker = detail ? button(label, () => select(unit.id), style) : el("span", label, style);
      marker.dataset.aircraft = unit.id;
      if (detail) {
        marker.setAttribute("aria-label", text("token", { pilot: label, place: place(id) }));
        marker.setAttribute("aria-controls", detail);
        marker.setAttribute("aria-pressed", String(unit.id === selected));
      }
      markers.append(marker);
    });
    station.append(el("span", place(id), "station-name"), dot, markers);
    routeList.append(station);
  }
  viewport.append(routeList);
  section.append(viewport);
  applyZoom();
  return section;
}

function renderSelection(unit) {
  const section = panel("selection", "selection");
  section.append(el("strong", pilot(unit.id), "selected-pilot"),
    el("p", text("visited", { visited: number(unit.visited), total: number(session.view.route.length) })),
    el("p", unit.next ? text("next", { place: place(unit.next) }) : text("routeComplete")));
  return section;
}

function renderOrders(unit) {
  const section = panel("orders", "orders");
  const { active, capabilities } = session.view;
  const options = unit.actions.filter(({ order }) => capabilities.actions.includes(order.action));
  if (!options.length) {
    section.append(el("p", text(active === unit.id ? "noOrders" : "otherPilot")));
    return section;
  }
  const controls = el("div", "", "orders-buttons");
  for (const { order, enabled, reason } of options) {
    const values = order.target ? { target: place(order.target) } : {};
    const control = button(text(order.action, values), () => sendCommand("order", order),
      order.action === "advance" ? "primary" : "");
    control.disabled = !enabled;
    if (reason === "waiting-for-turn") control.setAttribute("aria-describedby", "waiting");
    controls.append(control);
  }
  section.append(controls);
  if (options.some(({ reason }) => reason === "waiting-for-turn")) {
    const waiting = el("p", text("waiting"));
    waiting.id = "waiting";
    section.append(waiting);
  }
  return section;
}

function renderHistory() {
  const section = panel("history", "history");
  if (!session.view.history.length) {
    section.append(el("p", text("emptyHistory")));
    return section;
  }
  const events = el("ol");
  for (const { actor, order } of session.view.history) {
    events.append(el("li", text(historyLabels[order.action], {
      pilot: pilot(actor), target: order.target && place(order.target)
    })));
  }
  section.append(events);
  return section;
}

function contextPanels() {
  const unit = session.view.aircraft.find(entry => entry.id === selected);
  const panels = [];
  if (has("selection")) panels.push(renderSelection(unit));
  if (has("orders") && session.view.phase === "play") panels.push(renderOrders(unit));
  return panels;
}

function select(id) {
  selected = id;
  for (const marker of document.querySelectorAll("[data-aircraft]")) {
    marker.setAttribute("aria-pressed", String(marker.dataset.aircraft === id));
  }
  byId("context")?.replaceChildren(...contextPanels());
}

function showFeedback() {
  byId("feedback").textContent = feedback ? text(feedback) : "";
}

function render() {
  document.documentElement.lang = language;
  document.title = text("title");
  for (const [id, key] of Object.entries({
    title: "title", "language-label": "language", reset: "reset", "reset-title": "reset",
    "reset-question": "resetQuestion", cancel: "cancel", confirm: "reset", retry: "retry"
  })) byId(id).textContent = text(key);
  showFeedback();
  if (!session) {
    byId("turn").textContent = feedback ? "" : text("loading");
    byId("retry").hidden = !feedback;
    return;
  }
  const { view } = session;
  byId("mode").textContent = text(view.mode);
  byId("round").textContent = text("round", { round: number(view.round), rounds: number(view.rounds) });
  byId("turn").textContent = view.active ? text("turn", { pilot: pilot(view.active) }) : text("finished");
  byId("score-slot").replaceChildren(...(has("scoreboard") ? [renderScore()] : []));
  byId("result-slot").replaceChildren(...(has("result") && view.result ? [renderResult()] : []));
  byId("retry").hidden = true;
  byId("reset").hidden = false;

  const workspace = byId("workspace");
  const scroll = workspace.querySelector(".viewport")?.scrollLeft ?? 0;
  workspace.replaceChildren();
  if (has("map")) {
    workspace.append(renderMap());
    if (enlarged) workspace.querySelector(".viewport").scrollLeft = scroll;
  }
  const context = contextPanels();
  if (!context.length && !has("history")) return;
  const side = el("div", "", "side");
  if (context.length) {
    const container = el("div", "", "context");
    container.id = "context";
    container.append(...context);
    side.append(container);
  }
  if (has("history")) side.append(renderHistory());
  workspace.append(side);
}

function accept(data) {
  session = data;
  selected = data.view.active ?? selected ?? data.view.aircraft[0].id;
  render();
}

async function load() {
  if (pending) return;
  pending = true;
  try {
    const response = await fetch("/api/circuit");
    const data = await response.json();
    feedback = data.error;
    if (response.ok) accept(data);
    else render();
  } catch {
    feedback = "connectionError";
    render();
  } finally {
    pending = false;
  }
}

async function sendCommand(command, order) {
  if (pending) return;
  pending = true;
  try {
    const response = await fetch("/api/" + command, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: session.revision, order })
    });
    const data = await response.json();
    feedback = data.error;
    if (response.ok) {
      accept(data);
      (byId("result-heading") ?? byId("turn")).focus();
    } else if (response.status === 409) {
      pending = false;
      await load();
      feedback ??= "stale";
      showFeedback();
      byId("turn").focus();
    } else {
      showFeedback();
    }
  } catch {
    feedback = "connectionError";
    showFeedback();
  } finally {
    pending = false;
  }
}

const locale = byId("language");
const stored = localStorage.getItem("t05c-language");
if (Object.hasOwn(messages, stored)) language = stored;
locale.value = language;
locale.addEventListener("change", () => {
  language = locale.value;
  localStorage.setItem("t05c-language", language);
  render();
});
const dialog = byId("reset-dialog");
byId("reset").addEventListener("click", () => {
  dialog.returnValue = "";
  dialog.showModal();
});
dialog.addEventListener("close", () => {
  if (dialog.returnValue === "reset") sendCommand("reset");
});
byId("retry").addEventListener("click", load);
render();
load();
