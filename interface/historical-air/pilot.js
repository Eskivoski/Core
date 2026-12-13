// Use the T05I session and Play lifecycle on the historical family route.
import { render, sides, validate } from "./game.js";
import { overview } from "./chart.js";
import { messages } from "./messages.js";

const scenario = "battle-of-britain-1940";
const base = document.querySelector('meta[name="historical-base"]').content;
const accountBase = base.slice(0, base.lastIndexOf("/"));
const query = "?scenarioId=" + scenario;
const idPattern = /^[a-f0-9]{24}$/;
const room = /^\/partida\/([a-f0-9]{24})$/.exec(location.pathname.slice(base.length))?.[1];
const roomPath = id => base + (id ? "/partida/" + id : "/") + query;
const playFrame = window.frameElement?.hasAttribute("data-demo-frame") ? parent : null;
const clientIsVisible = () => !document.hidden && !leaving && location.pathname + location.search === roomPath(room) &&
  (!playFrame || playRouteMatches());
const preference = "midway-language";
const pollMs = 2000;
const languageMenu = document.querySelector("#language");
const languageLabel = document.querySelector("#language-label");
const title = document.querySelector("#title");
const rooms = document.querySelector("#rooms");
const refresh = document.querySelector("#refresh");
const status = document.querySelector("#status");
const announcement = document.querySelector("#announcement");
const view = document.querySelector("#view");

let language, notice = "loading";
let active, timer, display, signature, identity, viewTag, authorized = false, leaving = false;
const presentation = { zoom: 1, left: 0, top: 0 };
const contrast = document.querySelector("#contrast");
let chart;

function playRouteMatches() {
  const hash = playFrame.location.hash;
  try { return hash.startsWith("#play=") && decodeURIComponent(hash.slice(6)) === roomPath(room); }
  catch { return false; }
}

function chooseLanguage(saved) {
  const options = [...languageMenu.options].map(option => option.value);
  const preferred = [saved, ...navigator.languages].filter(Boolean);
  return preferred.map(value => options.find(option => option.toLowerCase() === value.toLowerCase()) ??
    options.find(option => option.split("-")[0] === value.toLowerCase().split("-")[0])).find(Boolean) ?? "en";
}

function storedLanguage() {
  try { return localStorage.getItem(preference); }
  catch { return null; }
}

function text(key, values = {}) {
  const pack = language.split("-")[0];
  return (messages[pack][key] ?? key)
    .replace(/\{(\w+)\}/g, (_, name) => values[name]);
}

function setNotice(key) {
  notice = key;
  const label = key ? text(key) : "";
  if (status.textContent !== label) status.textContent = label;
}

function element(tag, label = "", style = "") {
  const node = document.createElement(tag);
  node.className = style;
  node.textContent = label;
  return node;
}

function button(label, action, style) {
  const node = element("button", label, style);
  node.type = "button";
  node.onclick = action;
  return node;
}

function follow(path) {
  if (playFrame?.location.hash.startsWith("#play=")) {
    // Website owns the bookmark and resolves the room against its authorized list.
    playFrame.location.hash = "#play=" + encodeURIComponent(path);
  } else {
    location.assign(path);
  }
}

function routeLink(node, id, valid) {
  const path = roomPath(id);
  node.href = path;
  node.onclick = event => {
    if (!clientIsVisible() || !valid()) return event.preventDefault();
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    follow(path);
  };
}

function clear() {
  chart?.disconnect();
  chart = display = signature = undefined;
  presentation.unit = presentation.sector = null;
  presentation.left = presentation.top = 0;
  view.replaceChildren();
  announcement.textContent = "";
}

function failure(key) {
  const focusWasInView = view.contains(document.activeElement);
  clear();
  authorized = false;
  setNotice(key);
  if (focusWasInView) status.focus();
}

async function request(path, signal, input) {
  const headers = { "X-Midway": "1" };
  if (viewTag) headers["X-Midway-View"] = viewTag;
  if (input) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    headers, credentials: "same-origin", cache: "no-store", redirect: "error",
    signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    method: input ? "POST" : "GET", body: input ? JSON.stringify(input) : undefined
  });
  const data = await response.json().catch(error => {
    if (response.ok) throw error;
    return null;
  });
  return { status: response.status, ok: response.ok, tag: response.headers.get("X-Midway-View"), data };
}

function denial(result) {
  return ({ 401: "expired", 403: "denied", 404: "missing" })[result.status] ?? "failed";
}

async function checkAccess(ticket) {
  const result = await request(base + "/api/access" + query, ticket.signal);
  if (!ticket.current()) return false;
  if (!result.ok) failure(denial(result));
  else if (result.data?.scenarioId !== scenario || !Array.isArray(result.data.modes)) failure("failed");
  else if (viewTag && result.tag !== viewTag) failure("expired");
  else if (result.data.signedIn !== true) failure("signIn");
  else if (!result.tag || !result.data.modes.includes("local")) failure("denied");
  else {
    viewTag = result.tag;
    authorized = true;
    return true;
  }
  return false;
}

function isHistorical(value) {
  return value?.id === scenario && value.ruleset === "air.sector" && value.rulesVersion === 1;
}

function isRoomId(value) {
  return typeof value === "string" && idPattern.test(value);
}

function roomView(data) {
  if (data?.roomId !== room || !isHistorical(data.scenario) ||
      data.game?.scenarioId !== scenario || !Object.hasOwn(sides, data.seat) ||
      data.mode !== "local" || !data.definition?.sha256 ||
      typeof data.epoch !== "string" || !data.epoch ||
      !Number.isSafeInteger(data.revision) || data.revision < 0) throw new Error("Invalid historical room view");
  const binding = JSON.stringify([data.seat, data.scenario.version, data.scenario.rulesVersion,
    data.definition?.sha256, data.saveVersion, data.historyVersion]);
  if (identity && identity !== binding) throw new Error("Historical room binding changed");
  validate(data.game, data.seat);
  identity = binding;
  return { seat: data.seat, epoch: data.epoch, revision: data.revision, game: data.game };
}

function drawLobby(root, snapshot) {
  const briefing = element("section", "", "briefing panel");
  const copy = element("div");
  const sheet = element("div", "", "sheet");
  sheet.setAttribute("aria-hidden", "true");
  sheet.append(element("canvas"));
  const date = new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(new Date(1940, 8, 15));
  copy.append(element("h2", date), element("p", text("lobbyHelp"), "intro"), element("p", text("rules"), "intro"));
  const create = button(text("create"), () => {
    if (display === snapshot && authorized && !active?.writing) update({ scenarioId: scenario, mode: "local" });
  }, "primary");
  create.dataset.historicalCreate = "";
  create.dataset.focus = "create";
  copy.append(create);
  briefing.append(copy, sheet);
  root.append(briefing);
  const list = element("section", "", "panel saved");
  list.append(element("h2", text("rooms")));
  if (snapshot.length === 0) list.append(element("p", text("empty")));
  else {
    const entries = element("ul");
    for (const { id, side, phase, updatedAt } of snapshot) {
      const link = element("a");
      routeLink(link, id, () => display === snapshot && authorized && !active?.writing);
      link.dataset.focus = id;
      link.textContent = [text("seat", { side: sides[side] }), text(phase === "finished" ? "finished" : "resume"),
        Number.isFinite(updatedAt) ? new Date(updatedAt).toLocaleString(language) : null].filter(Boolean).join(" · ");
      const entry = element("li");
      entry.append(link);
      entries.append(entry);
    }
    list.append(entries);
  }
  root.append(list);
  return { chart: overview(sheet), focus: create };
}

function draw(snapshot, focusTurn = false) {
  const currentFocus = view.contains(document.activeElement) && document.activeElement.dataset.focus;
  chart?.disconnect();
  const next = document.createDocumentFragment();
  let turn;
  if (room) {
    if (display !== snapshot) presentation.unit = presentation.sector = null;
    const submit = order => {
      if (display === snapshot && authorized && !active?.writing) {
        update({ epoch: snapshot.epoch, revision: snapshot.revision, order });
      }
    };
    turn = render(next, snapshot, { text, element, button, submit, presentation });
  } else {
    turn = drawLobby(next, snapshot);
  }
  display = snapshot;
  view.replaceChildren(next);
  chart = turn?.chart;
  chart?.connect();
  const label = turn?.announcement ?? "";
  if (announcement.textContent !== label) announcement.textContent = label;
  if (focusTurn && (document.activeElement === status || document.activeElement === document.body)) turn.focus.focus();
  else if (currentFocus) {
    (view.querySelector('[data-focus="' + CSS.escape(currentFocus) + '"]:not(:disabled)') ?? turn?.focus ?? title)
      .focus({ preventScroll: true });
  }
}

async function read(ticket, focusTurn = false) {
  if ((!room || !authorized) && !await checkAccess(ticket)) return;
  if (!ticket.current()) return;
  const endpoint = room ? base + "/api/partida/" + room + "/estado" + query : accountBase + "/api/partidas";
  const result = await request(endpoint, ticket.signal);
  if (!ticket.current()) return;
  if (!result.ok) return failure(denial(result));
  let snapshot;
  if (room) snapshot = roomView(result.data);
  else snapshot = result.data.games.filter(row => isRoomId(row?.id) && isHistorical(row.scenario) &&
    row.mode === "local" && Object.hasOwn(sides, row.side));
  apply(snapshot, focusTurn);
}

function apply(snapshot, focusTurn) {
  const next = JSON.stringify(snapshot);
  if (next !== signature) {
    draw(snapshot, focusTurn);
    signature = next;
  }
  if (notice !== "conflict" && notice !== "unconfirmed") setNotice("");
}

async function write(ticket, input) {
  const endpoint = base + (room ? "/api/partida/" + room + "/orden" : "/api/partidas") + query;
  const result = await request(endpoint, ticket.signal, input);
  if (!ticket.current()) return;
  view.inert = false;
  if (room && result.status === 409) {
    clear();
    setNotice("conflict");
    await read(ticket, true);
  } else if (!result.ok) {
    failure(result.status >= 500 ? "unconfirmed" : denial(result));
  } else if (room) {
    apply(roomView(result.data), true);
  } else {
    if (result.status !== 201 || !isRoomId(result.data?.id) || !isHistorical(result.data.scenario)) {
      throw new Error("Invalid historical creation response");
    }
    return leaveForRoom(result.data.id);
  }
}

function leaveForRoom(id) {
  suspend();
  leaving = true;
  setNotice("loading");
  follow(roomPath(id));
}

async function update(input, manual = false) {
  if (!clientIsVisible() || active?.writing || (input && !authorized)) return;
  if (active && !input && !manual) return;
  clearTimeout(timer);
  active?.controller.abort();
  const controller = new AbortController();
  const ticket = { controller, signal: controller.signal, writing: Boolean(input),
    current: () => active === ticket && clientIsVisible() };
  active = ticket;
  if (input) {
    // Keep a focus target outside the inert view, including on a denied write.
    setNotice("sending");
    if (view.contains(document.activeElement)) status.focus();
    view.inert = true;
    refresh.disabled = true;
  } else if (manual) {
    setNotice("loading");
  }
  try {
    if (input) await write(ticket, input);
    else await read(ticket);
  } catch {
    if (ticket.current()) failure(input ? "unconfirmed" : "failed");
  } finally {
    if (ticket.current()) {
      active = undefined;
      view.inert = false;
      refresh.disabled = false;
      timer = setTimeout(update, pollMs);
    }
  }
}

function suspend() {
  clearTimeout(timer);
  active?.controller.abort();
  active = undefined;
  authorized = false;
  clear();
  view.inert = false;
  refresh.disabled = false;
}

function localize(saved) {
  language = chooseLanguage(saved);
  languageMenu.value = document.documentElement.lang = language;
  languageLabel.textContent = text("language");
  title.textContent = text("title");
  document.title = text("title") + " · Eskivoski";
  rooms.textContent = text("rooms");
  refresh.textContent = text("refresh");
  contrast.textContent = text("contrast");
  setNotice(notice);
  if (display) draw(display);
}

contrast.onclick = () => {
  const high = document.documentElement.classList.toggle("contrast");
  contrast.setAttribute("aria-pressed", String(high));
};
rooms.hidden = !room && !playFrame;
if (playFrame) {
  rooms.href = playFrame.location.pathname + playFrame.location.search + "#my-games";
  rooms.target = "_parent";
  rooms.onclick = event => {
    event.preventDefault();
    if (clientIsVisible() && !active?.writing) playFrame.location.hash = "my-games";
  };
} else routeLink(rooms, undefined, () => !active?.writing);
refresh.hidden = false;
refresh.onclick = () => update(undefined, true);
languageMenu.onchange = () => {
  try { localStorage.setItem(preference, languageMenu.value); } catch { /* Storage is optional. */ }
  localize(languageMenu.value);
};
window.addEventListener("storage", event => {
  if (event.key === preference) localize(event.newValue);
});
function playRouteChanged() {
  if (!playRouteMatches()) suspend();
  else update();
}
playFrame?.addEventListener("hashchange", playRouteChanged);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) suspend();
  else update();
});
window.addEventListener("pagehide", () => {
  playFrame?.removeEventListener("hashchange", playRouteChanged);
  leaving = true;
  suspend();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) {
    playFrame?.addEventListener("hashchange", playRouteChanged);
    leaving = false;
    update();
  }
});
localize(storedLanguage());
if (location.pathname + location.search === roomPath(room)) update();
else failure("missing");
