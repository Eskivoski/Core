import { operationsChart } from "./chart.js";

export const sides = { raf: "RAF", lw: "Luftwaffe" };
const isSide = side => Object.hasOwn(sides, side);
const point = item => Number.isFinite(item.lat) && Number.isFinite(item.lon) &&
  Math.abs(item.lat) <= 90 && Math.abs(item.lon) <= 180 && typeof item.label === "string";
const color = value => /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(value);

export function validate(game, seat) {
  const { phase, winner, active, units, bases, sectors, history, actions, round, rounds } = game;
  const finished = phase === "finished";
  const sector = id => sectors.some(item => item.id === id);
  const own = id => units.some(item => item.id === id);
  const resolved = entry => isSide(entry.winner) && ["raf", "lw"].every(side =>
    typeof entry[side]?.unitId === "string" && sector(entry[side].sectorId)) && own(entry[seat].unitId);
  if (!(finished ? active === null && round === rounds && (winner === "draw" || isSide(winner))
    : phase === "play" && isSide(active) && winner === null) ||
    !Object.keys(sides).every(side => Number.isSafeInteger(game.scores[side]) && game.scores[side] >= 0) ||
    !Number.isInteger(round) || round < 1 || round > rounds || !Number.isInteger(rounds) ||
    !sectors.length || !sectors.every(point) || !bases.every(base => base.side === seat && point(base)) ||
    !units.length || !units.every(unit => unit.side === seat && bases.some(base => unit.base === base.id) &&
      color(unit.face) && color(unit.ink) && /^data:image\/svg\+xml[;,]/i.test(unit.silhouette)) ||
    !actions.every(order => seat === active && Object.keys(order).length === 3 &&
      order.action === "commit" && own(order.unitId) && sector(order.sectorId)) ||
    history.length !== (finished ? rounds : round - 1) ||
    !history.every((entry, index) => entry.round === index + 1 && resolved(entry))) {
    throw new Error("Invalid seat projection");
  }
}

function aircraft(unit, element, assignment) {
  const face = element("span", "", "counter");
  face.style.backgroundColor = unit.face;
  face.style.color = unit.ink;
  const image = element("img");
  image.alt = "";
  image.src = unit.silhouette;
  if (assignment) {
    face.append(element("span", unit.designation, "designation"), image, element("span", assignment, "base"));
  } else face.append(image, element("span", unit.label));
  return face;
}

export function render(root, { game, seat }, tools) {
  const { text, element, button, presentation, submit } = tools;
  const { units, bases, sectors, active, winner, history, scores, actions } = game;
  const ownTurn = active === seat;
  const unitName = id => units.find(unit => unit.id === id)?.designation || text("unknownGroup");
  const sectorName = id => sectors.find(item => item.id === id).label;
  const band = element("section", "", "band");
  const turn = element("div");
  const round = text("round", game);
  const heading = winner ? text(winner === "draw" ? "draw" : "win", { side: sides[winner] })
    : text(ownTurn ? "yourTurn" : "turn", { side: sides[active] });
  const focus = element("h2", heading);
  focus.tabIndex = -1;
  focus.dataset.focus = "turn";
  if (winner) focus.dataset.historicalResult = winner;
  turn.append(element("p", round + "  ·  " + text("seat", { side: sides[seat] }), "eyebrow"), focus);
  const score = element("dl", "", "score");
  for (const side of ["lw", "raf"]) {
    const pair = element("div");
    pair.append(element("dt", sides[side]), element("dd", scores[side]));
    score.append(pair);
  }
  band.append(turn, score);
  const board = element("div", "", "board");
  const orders = element("section", "", "panel orders");
  const groupList = element("div", "", "choices");
  const sectorList = element("div", "", "choices");
  orders.append(element("h2", text("groups")), groupList, element("h2", text("sectors")), sectorList);
  const summary = element("p", "", "summary");
  summary.setAttribute("role", "status");
  const confirm = button(text("confirm"), () => {
    const order = choice();
    if (confirm.isConnected && order) submit(order);
  }, "primary");
  confirm.dataset.historicalConfirm = "";
  confirm.dataset.focus = "confirm";
  if (ownTurn) orders.append(summary, confirm);
  else if (!winner) orders.append(element("p", text("waiting"), "summary"));

  function choice() {
    return actions.find(order => order.unitId === presentation.unit && order.sectorId === presentation.sector);
  }

  const controls = [];
  const pins = [];
  function select(kind, id) {
    if (presentation[kind] === id) return;
    presentation[kind] = id;
    if (kind === "unit" && !choice()) presentation.sector = null;
    sync();
  }

  function sync() {
    for (const { control, kind, id } of controls) {
      control.setAttribute("aria-pressed", String(presentation[kind] === id));
      control.disabled = !actions.some(order => kind === "unit" ? order.unitId === id :
        order.unitId === presentation.unit && order.sectorId === id);
    }
    confirm.disabled = !choice();
    summary.textContent = choice() ? unitName(presentation.unit) + " → " + sectorName(presentation.sector)
      : presentation.unit ? text("pickSector") : text("pickUnit");
  }

  // Both representations share one selection. Only the list carries the public test selectors.
  function control(kind, id, map, name) {
    if (!ownTurn) return element("div");
    const node = button("", () => select(kind, id));
    node.dataset.focus = (map ? "pin-" : "") + kind + "-" + id;
    if (!map) node.dataset[kind + "Id"] = id;
    node.setAttribute("aria-label", map ? name : name + " · " + text(kind === "unit" ? "groups" : "sectors"));
    controls.push({ control: node, kind, id });
    return node;
  }

  for (const unit of units) {
    const base = bases.find(item => item.id === unit.base);
    const name = [unit.designation, unit.label, base.label].join(" · ");
    const row = control("unit", unit.id, false, name);
    const detail = element("span");
    detail.append(element("strong", unit.designation), element("span", base.label));
    row.append(aircraft(unit, element), detail);
    groupList.append(row);
    const marker = control("unit", unit.id, true, name);
    marker.append(aircraft(unit, element, base.label));
    if (!ownTurn) {
      marker.setAttribute("role", "img");
      marker.setAttribute("aria-label", name);
    }
    pins.push({ node: marker, point: base, kind: "group" });
  }
  sectors.forEach((sector, i) => {
    const number = String(i + 1).padStart(2, "0");
    const name = number + " · " + sector.label;
    const row = control("sector", sector.id, false, name);
    row.append(element("span", number, "number"), element("strong", sector.label));
    sectorList.append(row);
    const marker = control("sector", sector.id, true, name);
    marker.append(element("span", number, "number"), element("span", sector.label, "place"));
    pins.push({ node: marker, point: sector, kind: "sector" });
  });
  sync();
  const chart = operationsChart(pins, tools);
  board.append(chart.panel, orders);
  const log = element("section", "", "panel history");
  log.append(element("h2", text("history")));
  if (!history.length) log.append(element("p", text("emptyHistory")));
  for (const entry of history.toReversed()) {
    const row = element("div", "", "entry");
    row.append(element("strong", text("round", { ...game, round: entry.round })));
    for (const side of ["lw", "raf"]) {
      const { unitId, sectorId, designation } = entry[side];
      const label = typeof designation === "string" && designation.trim()
        ? designation : side === seat ? unitName(unitId) : text("unknownGroup");
      row.append(element("span", sides[side] + " · " + label + " → " + sectorName(sectorId)));
    }
    row.append(element("strong", text("win", { side: sides[entry.winner] })));
    log.append(row);
  }
  root.append(band, board, log);
  return { focus, chart, announcement: [round, heading, "Luftwaffe " + scores.lw, "RAF " + scores.raf].join(". ") };
}
