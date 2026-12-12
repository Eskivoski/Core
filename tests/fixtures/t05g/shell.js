const language = navigator.language.startsWith("es") ? "es" : "en";
const words = language === "en" ? {
  rooms: "My rooms", refresh: "Refresh", seat: "Seat", empty: "No rooms available.",
  opening: "Opening…", sending: "Sending…", revoked: "Access denied.", expired: "Session expired.",
  missing: "Room unavailable.", stale: "Order rejected. Review the refreshed room before trying again.",
  failed: "Unable to confirm the room state. Refresh before continuing."
} : {
  rooms: "Mis salas", refresh: "Actualizar", seat: "Asiento", empty: "No hay salas disponibles.",
  opening: "Abriendo…", sending: "Enviando…", revoked: "Acceso denegado.", expired: "Sesión caducada.",
  missing: "Sala no disponible.", stale: "Orden rechazada. Revisa la sala actualizada antes de volver a intentarlo.",
  failed: "No se pudo confirmar el estado de la sala. Actualiza antes de continuar."
};
const view = document.querySelector("#view");
const status = document.querySelector("#status");
const rooms = document.querySelector("#rooms");
const refresh = document.querySelector("#refresh");
document.documentElement.lang = language;
rooms.textContent = words.rooms;
refresh.textContent = words.refresh;
rooms.onclick = () => open();
let generation = 0;

function element(tag, label = "", style = "") {
  const node = document.createElement(tag);
  node.className = style;
  node.textContent = label;
  return node;
}

function button(label, action, style) {
  const node = element("button", label, style);
  node.onclick = action;
  return node;
}

function seatLabel(room) {
  return words.seat + " · " + room.seat;
}

function heading(title, seat) {
  document.title = title + " · Eskivoski";
  const line = element("div", "", "title-row");
  const h1 = element("h1", title);
  h1.tabIndex = -1;
  line.append(h1);
  if (seat) line.append(element("span", seat, "seat"));
  view.append(line);
  return h1;
}

function choose(list, current) {
  const h1 = heading(words.rooms);
  if (!list.length) view.append(element("p", words.empty));
  const choices = element("div", "", "choices");
  for (const room of list) {
    const card = button("", () => {
      if (current()) open(room.roomId);
    }, "choice");
    card.append(element("span", seatLabel(room), "eyebrow"), element("strong", room.title[language]));
    choices.append(card);
  }
  view.append(choices);
  return h1;
}

// A new selection invalidates old reads, submissions, imports and detached
// controls. Switching away does not imply cancellation of an accepted order.
function clear() {
  generation++;
  view.replaceChildren();
  delete view.dataset.module;
  status.textContent = "";
  document.title = "Eskivoski";
  refresh.hidden = true;
  refresh.onclick = null;
}

async function open(id, input, notice = "") {
  clear();
  const ticket = generation;
  const current = () => ticket === generation;
  rooms.hidden = !id;
  status.textContent = input ? words.sending : words.opening;
  const path = id ? "/api/rooms/" + id : "/api/rooms";
  try {
    const response = await fetch(path + (input ? "/orders" : ""), {
      method: input ? "POST" : "GET", headers: { "X-T05G": "1", "Content-Type": "application/json" },
      body: JSON.stringify(input), redirect: "error", cache: "no-store"
    });
    // Drain even a superseded or denied response. It can otherwise keep
    // the browser connection busy until the discarded body is collected.
    const data = await response.json();
    if (!current()) return;
    if (response.status === 409 && input) return open(id, undefined, words.stale);
    if (!response.ok) {
      status.textContent = ({ 401: words.expired, 403: words.revoked, 404: words.missing })[response.status] || words.failed;
      return;
    }
    let focus;
    if (!id) {
      focus = choose(data, current);
    } else {
      if (data.roomId !== id || !["circuit", "roster"].includes(data.module)) throw new Error();
      const { render } = await import("./" + data.module + ".js");
      if (!current()) return;
      const style = element("link");
      style.rel = "stylesheet";
      style.href = "/" + data.module + ".css";
      view.append(style);
      view.dataset.module = data.module;
      const title = heading(data.title[language], seatLabel(data));
      const submit = order => {
        if (current()) open(id, { epoch: data.epoch, revision: data.revision, order });
      };
      focus = render(view, data, { submit, language, element, button }) ?? title;
    }
    status.textContent = notice;
    focus.focus();
  } catch {
    if (!current()) return;
    view.replaceChildren();
    delete view.dataset.module;
    document.title = "Eskivoski";
    status.textContent = words.failed;
  } finally {
    if (current()) {
      refresh.hidden = false;
      refresh.onclick = () => open(id);
    }
  }
}

window.addEventListener("pagehide", clear);
window.addEventListener("pageshow", event => { if (event.persisted) open(); });
open();
