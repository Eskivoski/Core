"use strict";

const byId = id => document.getElementById(id);
const seatKey = location.hash.slice(1);
const form = document.querySelector("form");
const action = byId("action"), target = byId("target"), frame = byId("frame");
let view, units, selected, timer;
const idOf = unit => unit.ref.instanceId;
const nameOf = ({ counter: c }) => c.designation + (c.part ? "  " + c.part.index + "/" + c.part.total : "");
const baseName = id => view.bases.find(b => b.id === id).name;
const numberOf = id => id.split(".").at(-1);
const checked = () => [...form.querySelectorAll("input:checked")].map(input => input.value);
const label = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });

async function request(path, data) {
  const response = await fetch(path, {
    method: data ? "POST" : "GET",
    headers: { Authorization: "Bearer " + seatKey, "Content-Type": "application/json" },
    body: JSON.stringify(data)
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function fail(error) {
  byId("error").hidden = false;
  byId("error").textContent = error.message === "403" ? "Open a private link from the local exercise." :
    "Could not verify the order or room. Reload this page to recover the saved view.";
}

function updateHint() {
  const n = checked().length, count = selected.elements.length;
  const choose = !byId("members").hidden;
  byId("send").disabled = !action.value || (choose && (!n || n >= count));
  byId("hint").textContent = choose ? n + " of " + count + " selected. Leave at least one element here." :
    action.value === "merge" ? "All elements will move. The destination keeps its identity." :
    "The current base stays visible until the simulator confirms the request.";
}

function edit() {
  const kind = action.value;
  byId("members").hidden = !["split", "reorganize"].includes(kind);
  byId("destination").hidden = kind === "split";
  const { entryId, assignmentId } = selected.counter;
  if (kind === "reassign") {
    byId("target-label").textContent = "Requested base";
    target.replaceChildren(...view.bases.filter(b => b.id !== assignmentId).map(b => new Option(b.name, b.id)));
  } else {
    byId("target-label").textContent = "Destination part";
    target.replaceChildren(...compatible().map(u => new Option(nameOf(u) + " · " + u.elements.length, idOf(u))));
  }
  byId("choices").replaceChildren(...selected.elements.map(element => {
    const item = document.createElement("label");
    const box = Object.assign(document.createElement("input"), { type: "checkbox", value: element });
    box.setAttribute("aria-label", "Element " + numberOf(element) + " of " + entryId);
    item.append(box, label("span", numberOf(element)));
    return item;
  }));
  byId("send").textContent = action.selectedOptions[0].textContent;
  updateHint();
}

// Hints for a participant. T06A checks the actual order independently.
function compatible() {
  return units.filter(u => u !== selected && u.counter.entryId === selected.counter.entryId &&
    u.counter.assignmentId === selected.counter.assignmentId);
}

function draw() {
  labChart.show(units, view.bases, view.side, idOf(selected));
}

function select(unit) {
  selected = unit;
  draw();
  for (const button of byId("roster").children) {
    button.setAttribute("aria-pressed", String(button.dataset.id === idOf(unit)));
  }
  const { counter, ref, elements, parentId } = selected;
  byId("entry").textContent = counter.entryId;
  byId("unit").textContent = nameOf(unit) + " · " + elements.length;
  byId("origin").textContent = baseName(counter.originId);
  byId("assignment").textContent = baseName(counter.assignmentId);
  byId("identity").replaceChildren(...Object.entries({
    Room: ref.roomId, Scenario: ref.scenarioId, Type: ref.typeId, Instance: idOf(unit),
    Parent: parentId ?? "—", Elements: elements.map(numberOf).join(", ")
  }).map(([key, value]) => {
    const row = document.createElement("div");
    row.append(label("dt", key), label("dd", value));
    return row;
  }));

  const actions = [];
  if (elements.length > 1) actions.push(new Option("Split unit", "split"));
  if (view.bases.length > 1) actions.push(new Option("Request reassignment", "reassign"));
  if (compatible().length) {
    if (elements.length > 1) actions.push(new Option("Reorganize parts", "reorganize"));
    actions.push(new Option("Reunite parts", "merge"));
  }
  form.hidden = Boolean(frame.value || view.pending || !actions.length);
  if (!form.hidden) {
    action.replaceChildren(...actions);
    edit();
  }
}

function show(message = "") {
  const replay = frame.value !== "";
  units = replay ? view.frames[Number(frame.value)].units : view.units;
  const entryIds = view.frames[0].units.map(u => u.counter.entryId);
  byId("total").textContent = units.reduce((sum, u) => sum + u.elements.length, 0) + " elements";
  const choice = selected?.ref.instanceId ?? view.pending?.order.from.instanceId;
  const current = units.find(u => idOf(u) === choice) ??
    units.find(u => u.counter.entryId === selected?.counter.entryId) ?? units[0];
  select(current);
  byId("roster").replaceChildren(...units.map(unit => {
    const button = document.createElement("button");
    button.dataset.id = idOf(unit);
    button.setAttribute("aria-pressed", String(unit === selected));
    button.innerHTML = labChart.markup(unit);
    const info = label("span", unit.elements.length + (unit.elements.length === 1 ? " element" : " elements"));
    info.append(label("small", "Entry " + (entryIds.indexOf(unit.counter.entryId) + 1)));
    button.append(info);
    button.onclick = () => select(unit);
    return button;
  }));
  const status = byId("status");
  status.classList.toggle("wait", !replay && Boolean(view.pending));
  if (replay) status.textContent = "Saved frame " + (Number(frame.value) + 1) + " · Read only";
  else if (view.pending) {
    const { from, assignmentId } = view.pending.order;
    const source = units.find(u => idOf(u) === from.instanceId);
    status.textContent = nameOf(source) + " · " + baseName(assignmentId) + " requested. Awaiting confirmation.";
  } else status.textContent = message;
}

function apply(next, message = "") {
  const previous = frame.value;
  view = next;
  byId("seat").textContent = view.player + " · " + view.side;
  frame.replaceChildren(new Option("Live · " + view.frames.length + " saved", ""),
    ...view.frames.map((_, i) => new Option("Frame " + (i + 1) + " of " + view.frames.length, String(i))));
  frame.value = previous;
  document.querySelector("main").hidden = false;
  show(message);
  clearTimeout(timer);
  if (view.pending) timer = setTimeout(poll, 650);
}

async function poll() {
  try {
    const next = await request("/view");
    if (next.pending?.requestId === view.pending.requestId) timer = setTimeout(poll, 650);
    else apply(next, "Assignment confirmed and saved.");
  } catch (error) { fail(error); }
}

form.onsubmit = async event => {
  event.preventDefault();
  if (form.hidden || byId("send").disabled) return;
  const order = { kind: action.value, from: selected.ref };
  if (order.kind === "reassign") order.assignmentId = target.value;
  if (["merge", "reorganize"].includes(order.kind)) order.to = units.find(u => idOf(u) === target.value).ref;
  if (["split", "reorganize"].includes(order.kind)) order.elements = checked();
  document.querySelector("main").inert = true;
  try {
    const { view: next } = await request("/orders", { requestId: crypto.randomUUID(), revision: view.revision, order });
    if (order.kind === "split") selected = next.units.find(u => !units.some(old => idOf(old) === idOf(u)));
    if (order.to) selected = next.units.find(u => idOf(u) === order.to.instanceId);
    apply(next, "Order saved.");
  } catch (error) {
    if (["409", "422"].includes(error.message)) {
      await request("/view").then(next => apply(next, "Order refused. Current units restored.")).catch(fail);
    } else fail(error);
  } finally {
    document.querySelector("main").inert = false;
    byId("roster").querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
};

byId("choices").onchange = updateHint;
action.onchange = edit;
frame.onchange = () => show();
byId("map").onclick = event => {
  const id = labChart.pick(event);
  const unit = units.find(u => idOf(u) === id);
  if (unit) select(unit);
};
byId("out").onclick = () => labChart.zoom(1 / 1.5);
byId("in").onclick = () => labChart.zoom(1.5);
window.addEventListener("resize", () => { if (selected) draw(); });
window.addEventListener("hashchange", () => location.reload());
request("/view").then(next => apply(next)).catch(fail);
