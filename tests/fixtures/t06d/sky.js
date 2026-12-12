import { messages } from "./messages.js";

const el = id => document.getElementById(id);
const text = (id, value) => { el(id).textContent = value; };
const title = value => value[0].toUpperCase() + value.slice(1);
const idOf = counter => counter.ref.instanceId;
const fraction = c => c.part ? c.part.index + "/" + c.part.total : "";
const nameOf = c => [c.designation, fraction(c)].filter(Boolean).join(" ");
const label = c => [nameOf(c), title(c.assignmentId), c.entryId].join(" · ");

// Each launcher link grants just one perspective. Keep credentials and an
// unanswered request in this tab, never in the query, path or local storage.
if (location.hash) {
  const grant = location.hash.slice(1);
  if (grant !== sessionStorage.t06dGrant) sessionStorage.removeItem("t06dOrder");
  sessionStorage.t06dGrant = grant;
  history.replaceState(null, "", "/");
}
window.addEventListener("hashchange", () => location.reload());
let request = JSON.parse(sessionStorage.getItem("t06dOrder"));
let language = sessionStorage.t06dLanguage || (navigator.language.startsWith("es") ? "es" : "en");
const t = key => messages[language][key];
let data, frames, selected, status, lastOrder, error;
let index = 0;
let zoom = 100;
let timer;
let busy = false;

const counters = () => frames ? frames[index].counters : data.view.counters;
const byId = id => counters().find(c => idOf(c) === id);
const actions = () => data.menu.find(row => row.id === selected)?.actions ?? [];

function translate() {
  document.documentElement.lang = language;
  el("language").value = language;
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = t(node.dataset.text);
  for (const node of document.querySelectorAll("[data-label]")) node.setAttribute("aria-label", t(node.dataset.label));
  text("error", error ? t(error) : "");
}

function drawBoard() {
  const focused = document.activeElement.closest(".counter")?.dataset.id;
  const tiles = [];
  // Keep the parts of an entry side by side, including in older frames.
  const entries = Map.groupBy(counters(), c => c.entryId);
  for (const counter of [...entries.values()].flat()) {
    const button = el("tile").content.firstElementChild.cloneNode(true);
    button.dataset.id = idOf(counter);
    button.setAttribute("aria-label", label(counter));
    button.setAttribute("aria-pressed", selected === idOf(counter));
    button.querySelector(".face").dataset.type = counter.ref.typeId;
    button.querySelector("strong").textContent = counter.designation;
    button.querySelector(".fraction").textContent = fraction(counter);
    button.querySelector(".base").textContent = title(counter.assignmentId);
    button.querySelector(".entry").textContent = counter.entryId;
    button.onclick = () => {
      if (!request && !data.view.pending && selected !== idOf(counter)) status = "";
      selected = idOf(counter);
      for (const tile of tiles) tile.setAttribute("aria-pressed", tile === button);
      drawPanel();
    };
    tiles.push(button);
  }
  el("counters").replaceChildren(...tiles);
  if (focused) (tiles.find(tile => tile.dataset.id === focused) || tiles.find(tile => tile.dataset.id === selected)).focus();
}

function drawOrder() {
  const counter = byId(selected);
  const action = actions().find(a => a.kind === el("action").value);
  el("destination").hidden = !(action.targets || action.assignments);
  text("target-label", t(action.targets ? "target" : "base"));
  const targets = action.targets ?? action.assignments ?? [];
  el("target").replaceChildren(...targets.map(id => new Option(action.targets ? label(byId(id)) : title(id), id)));

  const pick = ["split", "reorganize"].includes(action.kind);
  el("selection").hidden = !pick;
  el("contents").hidden = pick;
  el("choices").replaceChildren(...counter.elements.map(id => {
    const choice = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.value = id;
    input.setAttribute("aria-label", t("element") + " " + id.toUpperCase());
    choice.append(input, id.toUpperCase());
    return choice;
  }));
}

function drawPanel() {
  const counter = byId(selected);
  text("unit", nameOf(counter));
  text("type", t(counter.ref.typeId) + " · " + counter.entryId);
  text("origin", title(counter.originId));
  text("assigned", title(counter.assignmentId));
  text("elements", counter.elements.join(" · ").toUpperCase());
  el("references").replaceChildren();
  for (const [key, value] of Object.entries({
    entry: counter.entryId, instance: selected, parent: counter.parentId,
    affiliation: counter.affiliation, scale: counter.scale
  })) {
    if (!value) continue;
    const term = document.createElement("dt");
    const detail = document.createElement("dd");
    term.textContent = t(key);
    detail.textContent = value;
    el("references").append(term, detail);
  }
  const state = frames ? "viewing" : status;
  const notice = el("notice");
  notice.dataset.status = state || "";
  const parts = state ? [t(state)] : [];
  if (lastOrder && ["confirmed", "pending", "rejected"].includes(state)) {
    parts.push(t(lastOrder.kind));
    if (lastOrder.assignmentId) parts.push(title(lastOrder.assignmentId));
    if (lastOrder.elements) parts.push(lastOrder.elements.join(", ").toUpperCase());
    if (state === "rejected") parts.push(t("again"));
  }
  if (notice.textContent !== parts.join(" · ")) notice.textContent = parts.join(" · ");
  el("retry").hidden = !request;
  el("orders").hidden = Boolean(frames || request || !actions().length);
  el("contents").hidden = false;
  if (!el("orders").hidden) {
    el("action").replaceChildren(...actions().map(a => new Option(t(a.kind), a.kind)));
    if (lastOrder && ["rejected", "invalid"].includes(state) && actions().some(a => a.kind === lastOrder.kind)) {
      el("action").value = lastOrder.kind;
    }
    text("send", t("send"));
    drawOrder();
  }
}

function render() {
  translate();
  if (!data) return;
  el("workspace").hidden = false;
  document.body.className = data.side;
  text("seat", title(data.player) + " · " + t(data.side));
  text("board-title", t(frames ? "replay" : "board"));
  el("live").hidden = Boolean(frames);
  el("frames").hidden = !frames;
  el("replay").hidden = !data.replay;
  el("replay").disabled = Boolean(request || data.view.pending);
  text("replay", t(frames ? "return" : "replay"));
  if (frames) {
    text("frame", t("frame") + " " + (index + 1) + " / " + frames.length);
    el("back").setAttribute("aria-disabled", index === 0);
    el("next").setAttribute("aria-disabled", index === frames.length - 1);
  }
  if (!byId(selected)) selected = idOf(counters()[0]);
  drawBoard();
  drawPanel();
}

function changeZoom(delta) {
  zoom = Math.min(140, Math.max(80, zoom + delta));
  el("counters").className = "z" + zoom;
  text("scale", zoom + "%");
  el("smaller").setAttribute("aria-disabled", zoom === 80);
  el("larger").setAttribute("aria-disabled", zoom === 140);
}

async function api(url, order) {
  const response = await fetch(url, {
    headers: { Authorization: "Bearer " + sessionStorage.t06dGrant, "Content-Type": "application/json" },
    method: order ? "POST" : "GET",
    body: order ? JSON.stringify(order) : undefined
  });
  const result = await response.json();
  if (response.status >= 500) throw new Error();
  return result;
}

function forgetRequest() {
  sessionStorage.removeItem("t06dOrder");
  request = null;
}

// Poll only the seat view. Once the pending ID disappears, the original
// envelope retrieves the terminal receipt, including after a lost response.
async function update(mode) {
  if (busy) return;
  busy = true;
  clearTimeout(timer);
  error = null;
  try {
    let result;
    if (mode === "replay" && !frames) {
      const history = await api("/replay");
      if (history.error) error = history.error;
      else {
        frames = history;
        index = frames.length - 1;
      }
    } else {
      frames = null;
      if (mode === "poll") {
        result = await api("/view");
        if (!result.error && result.view.pending && result.view.pending === data.view.pending) {
          timer = setTimeout(() => update("poll"), 450);
          return;
        }
      }
      if (request) {
        lastOrder = request.order;
        result = await api("/orders", request);
        if (result.receipt) {
          status = result.receipt.status;
          selected = status === "confirmed"
            ? result.receipt.childId || lastOrder.to?.instanceId || lastOrder.from.instanceId
            : lastOrder.from.instanceId;
          if (status !== "pending") forgetRequest();
        } else if (["conflict", "invalid"].includes(result.error)) {
          status = result.error;
          forgetRequest();
          result = await api("/view");
        }
      } else {
        result ??= await api("/view");
        status = mode === "poll" ? "updated" : "";
        lastOrder = null;
      }
      if (result.error) {
        error = result.error;
        data = null;
        el("workspace").hidden = true;
      } else {
        data = result;
        if (data.view.pending) {
          status = "pending";
          if (request?.requestId !== data.view.pending) lastOrder = null;
          timer = setTimeout(() => update("poll"), 450);
        }
      }
    }
  } catch {
    if (request && data) status = "lost";
    else error = "unavailable";
  } finally {
    busy = false;
  }
  const focusNotice = mode === "order" || document.activeElement === el("retry");
  render();
  if (focusNotice && data) el("notice").focus();
}

el("orders").onsubmit = event => {
  event.preventDefault();
  if (busy || request || frames || data.view.pending) return;
  const kind = el("action").value;
  const order = { kind, from: byId(selected).ref };
  if (kind === "reassign") order.assignmentId = el("target").value;
  if (kind === "merge" || kind === "reorganize") order.to = byId(el("target").value).ref;
  if (kind === "split" || kind === "reorganize") {
    order.elements = [...el("choices").querySelectorAll(":checked")].map(input => input.value);
  }
  request = { requestId: crypto.randomUUID(), revision: data.view.revision, order };
  sessionStorage.t06dOrder = JSON.stringify(request);
  update("order");
};
el("retry").onclick = () => update("order");
el("action").onchange = drawOrder;
el("language").onchange = event => {
  sessionStorage.t06dLanguage = language = event.target.value;
  render();
};
el("larger").onclick = () => changeZoom(20);
el("smaller").onclick = () => changeZoom(-20);
el("replay").onclick = () => update("replay");
el("back").onclick = () => { if (index > 0) { index--; render(); } };
el("next").onclick = () => { if (index < frames.length - 1) { index++; render(); } };

translate();
text("error", t("loading"));
update("initial");
