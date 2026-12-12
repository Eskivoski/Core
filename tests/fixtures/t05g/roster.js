export function render(root, { game }, { language, element, button, submit }) {
  const text = language === "en" ? {
    roster: "Your units", groups: "Flight groups", bases: "Bases", unit: "Base",
    phase: { setup: "Preparation", play: "In play", end: "Finished" },
    ready: "Mark ready", cancel: "Withdraw readiness", waiting: "Ready. Waiting for the other seat.",
    hint: "Both seats must be ready to begin.", refresh: "Refresh to check for changes.", time: "Elapsed time"
  } : {
    roster: "Tus unidades", groups: "Grupos aéreos", bases: "Bases", unit: "Base",
    phase: { setup: "Preparación", play: "En curso", end: "Finalizada" },
    ready: "Estoy listo", cancel: "Retirar confirmación", waiting: "Listo. Esperando al otro asiento.",
    hint: "Ambos asientos deben estar listos para empezar.", refresh: "Actualiza para consultar los cambios.", time: "Tiempo transcurrido"
  };
  const columns = element("div", "", "columns");
  const controls = element("section", "", "panel readiness");
  const phase = element("h2", text.phase[game.phase]);
  controls.append(phase);
  if (game.phase === "setup") {
    controls.append(element("p", game.ready ? text.waiting : text.hint),
      button(game.ready ? text.cancel : text.ready, () => submit({ kind: "ready" }), game.ready ? "" : "primary"));
  } else {
    controls.append(element("p", text.time), element("strong", game.time.toLocaleString(language) + " min"));
  }
  if (game.phase !== "end") controls.append(element("p", text.refresh));

  const roster = element("section", "", "panel roster");
  const table = element("table");
  const header = table.createTHead().insertRow();
  header.append(element("th", text.unit), element("th", text.groups));
  const body = table.createTBody();
  for (const base of game.bases) {
    const row = body.insertRow();
    const name = element("th", base.counter?.designation ?? base.id);
    name.scope = "row";
    if (base.counter?.formation) name.append(element("span", base.counter.formation));
    const groups = game.flights.filter(group => group.base === base.id).length;
    row.append(name, element("td", groups.toLocaleString(language)));
  }
  roster.append(element("h2", text.roster), element("p",
    text.bases + " · " + game.bases.length + "   /   " + text.groups + " · " + game.flights.length), table);
  columns.append(controls, roster);
  root.append(columns);
}
