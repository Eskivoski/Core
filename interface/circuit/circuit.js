export const pilots = { luna: "Luna", sol: "Sol" };

// Reuse T05C's language pack and route layout. This projection belongs to
// one seat throughout the game, including while the other pilot is active.
export function render(root, { game, seat }, { text, element, button, submit, presentation }) {
  const has = key => game.capabilities.modules.includes(key);
  const name = id => pilots[id];
  const place = id => text(id ?? "start");
  const panel = key => {
    const section = element("section", "", "panel " + key);
    section.append(element("h2", text(key)));
    return section;
  };

  const status = element("div", "", "flight");
  const turn = element("div");
  const turnHeading = element("h2", game.active ? text("turn", { pilot: name(game.active) }) : text("finished"));
  turnHeading.tabIndex = -1;
  turnHeading.dataset.focus = "turn";
  turn.append(element("p", text("round", game), "eyebrow"), turnHeading);
  status.append(turn);
  if (has("scoreboard")) {
    const scores = element("dl", "", "scores");
    scores.setAttribute("aria-label", text("scoreboard"));
    game.aircraft.forEach((unit, index) => {
      const pair = element("div", "", "pilot-" + index);
      pair.append(element("dt", name(unit.id)), element("dd", unit.score));
      scores.append(pair);
    });
    status.append(scores);
  }
  root.append(status);
  let result;
  if (has("result") && game.result) {
    const values = { pilot: name(game.result.winner) };
    result = element("h2", text(game.result.outcome === "draw" ? "draw" : "win", values));
    result.tabIndex = -1;
    result.dataset.focus = "result";
    const summary = element("section", "", "panel result");
    summary.append(result, element("p", text(game.result.reason, values)));
    root.append(summary);
  }

  const details = element("div", "", "details");
  const selection = has("selection") && panel("selection");
  const orders = has("orders") && game.phase === "play" && panel("orders");
  if (selection) details.append(selection);
  if (orders) details.append(orders);
  if (has("history")) {
    const history = panel("history");
    if (game.history.length) {
      const entries = element("ol");
      for (const { actor, order } of game.history) {
        entries.append(element("li", text(order.action === "advance" ? "loggedAdvance" : "loggedCircle",
          { pilot: name(actor), target: place(order.target) })));
      }
      history.append(entries);
    } else {
      history.append(element("p", text("emptyHistory")));
    }
    details.append(history);
  }

  function select(unit) {
    presentation.selected = unit.id;
    for (const marker of root.querySelectorAll("button[data-aircraft]")) {
      marker.setAttribute("aria-pressed", String(marker.dataset.aircraft === unit.id));
    }
    if (selection) {
      selection.replaceChildren(selection.firstChild, element("strong", name(unit.id), "selected-pilot"),
        element("p", text("visited", { visited: unit.visited, total: game.route.length })),
        element("p", unit.next ? text("next", { place: place(unit.next) }) : text("routeComplete")));
    }
    if (!orders) return;
    orders.replaceChildren(orders.firstChild);
    const options = unit.actions.filter(choice => choice.enabled && game.capabilities.actions.includes(choice.order.action));
    if (unit.id !== seat || unit.id !== game.active || !options.length) {
      const key = unit.id === seat && unit.id !== game.active ? "waiting" : "noOrders";
      orders.append(element("p", text(key)));
      return;
    }
    const actions = element("div", "", "orders-buttons");
    for (const { order } of options) {
      const action = button(text(order.action, { target: place(order.target) }), () => {
        if (action.isConnected) submit(order);
      },
        order.action === "advance" ? "primary" : "");
      action.dataset.focus = order.action;
      actions.append(action);
    }
    orders.append(actions);
  }

  if (has("map")) {
    const map = panel("map");
    const viewport = element("div", "", "viewport");
    const zoom = button(text("zoom"), () => {
      presentation.enlarged = !presentation.enlarged;
      updateZoom();
      if (!presentation.enlarged) viewport.scrollLeft = presentation.scroll = 0;
    }, "zoom");
    function updateZoom() {
      viewport.classList.toggle("enlarged", presentation.enlarged);
      zoom.setAttribute("aria-pressed", String(presentation.enlarged));
      viewport.tabIndex = presentation.enlarged ? 0 : -1;
    }
    updateZoom();
    zoom.dataset.focus = "zoom";
    viewport.dataset.focus = "map";
    viewport.setAttribute("role", "region");
    viewport.setAttribute("aria-label", text("map"));
    const route = element("ol", "", "route");
    route.setAttribute("role", "list");
    const interactive = selection || orders;
    for (const id of [null, ...game.route]) {
      const station = element("li", "", "station");
      const markers = element("div", "", "markers");
      game.aircraft.forEach((unit, index) => {
        if (unit.position !== id) return;
        const pilot = name(unit.id);
        const marker = interactive ? button(pilot, () => select(unit)) : element("span", pilot);
        marker.className = "marker pilot-" + index;
        marker.dataset.aircraft = unit.id;
        if (interactive) {
          marker.dataset.focus = unit.id;
          marker.setAttribute("aria-label", text("token", { pilot, place: place(id) }));
        }
        markers.append(marker);
      });
      station.append(element("span", place(id), "station-name"), element("span", "", "beacon"), markers);
      route.append(station);
    }
    viewport.append(route);
    map.append(zoom, viewport, element("p", text("mapPoints", { points: game.pointsPerBeacon }) +
      (interactive ? " " + text("routeHelp") : ""), "map-hint"));
    root.append(map);
  }
  if (details.children.length) root.append(details);
  select(game.aircraft.find(unit => unit.id === presentation.selected) ?? game.aircraft.find(unit => unit.id === seat));
  return { focus: result ?? turnHeading, announcement: result?.textContent ?? turnHeading.textContent };
}
