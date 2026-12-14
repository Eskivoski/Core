(() => {
  "use strict";

  function freeze(value) {
    if (value && typeof value === "object") {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  }

  const byId = id => document.getElementById("editor-" + id);
  const model = freeze(JSON.parse(byId("model").textContent));
  const { family, scenarioId, baseDefinitionSha256 } = model;
  const panels = [
    { key: family, root: byId("roster"), label: "Composition" },
    { key: "objectives", root: byId("goals"), label: "Objectives" }
  ];
  const status = byId("status");
  const download = byId("download");
  const reset = byId("reset");
  byId("source").textContent = scenarioId;
  byId("digest").textContent = baseDefinitionSha256;

  // Allow only proposal fields owned by the emitting panel. The writer must
  // independently validate the downloaded file against its actual source.
  const record = value => value && typeof value === "object" && !Array.isArray(value);
  const exact = (value, ...keys) => record(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
  const positive = n => Number.isSafeInteger(n) && n > 0;
  const texts = values => Array.isArray(values) && values.every(value => typeof value === "string");
  const original = new Map(model.groups.map((group, index) => [group.id, { group, index }]));
  const baseSides = new Map(model.bases.map(base => [base.id, base.side]));

  function changedCounts(row, { count, demoCount }) {
    if (!positive(row.count)) return false;
    if (demoCount === undefined) return exact(row, "id", "count") && count !== row.count;
    return exact(row, "id", "count", "demoCount") && positive(row.demoCount) &&
      (count !== row.count || demoCount !== row.demoCount);
  }

  function trial(row) {
    return exact(row, "id", "from", "base", "designation") &&
      typeof row.id === "string" && /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(row.id) &&
      typeof row.designation === "string" && /^[^\s\p{C}](?:[^\p{C}]{0,22}[^\s\p{C}])?$/u.test(row.designation);
  }

  function composition(rows) {
    if (!Array.isArray(rows) || !rows.length) return false;
    let last = -1;
    const ids = new Set();
    const sides = new Set();
    for (const row of rows) {
      if (!record(row) || ids.has(row.id)) return false;
      ids.add(row.id);
      const source = original.get(row.id);
      if (source && source.index <= last) return false;
      last = source ? source.index : model.groups.length;
      if (family === "midway") {
        if (!source || !changedCounts(row, source.group)) return false;
      } else {
        if (source ? !exact(row, "id", "base") : !trial(row)) return false;
        const template = source || original.get(row.from);
        if (!template || baseSides.get(row.base) !== template.group.side) return false;
        sides.add(template.group.side);
      }
    }
    return family === "midway" || (sides.size === 2 && (rows.length !== model.groups.length ||
      rows.some(({ id, base }, i) => id !== model.groups[i].id || base !== model.groups[i].base)));
  }

  function compatible(key, changes) {
    if (!record(changes)) return false;
    const keys = Object.keys(changes);
    if (!keys.length) return true;
    if (key === family) {
      const field = family === "air" ? "aircraft" : "groups";
      return exact(changes, field) && composition(changes[field]);
    }
    const { objectives, balance } = changes;
    if (family === "midway") {
      if (!exact(changes, "objectives") || !exact(objectives, "fullMinutes", "demoMinutes")) return false;
      const { fullMinutes, demoMinutes } = objectives;
      return positive(fullMinutes) && positive(demoMinutes) && demoMinutes <= fullMinutes &&
        (fullMinutes !== model.objectives.fullMinutes || demoMinutes !== model.objectives.demoMinutes);
    }
    if (keys.some(section => section !== "objectives" && section !== "balance")) return false;
    if (keys.includes("objectives") && (!exact(objectives, "rounds") ||
        objectives.rounds === model.objectives.rounds)) return false;
    if (keys.includes("balance") && (!exact(balance, "pointsPerRound") ||
        balance.pointsPerRound === model.balance.pointsPerRound)) return false;
    const { rounds } = objectives || model.objectives;
    const { pointsPerRound } = balance || model.balance;
    return positive(rounds) && rounds <= 100 && positive(pointsPerRound) && Number.isSafeInteger(rounds * pointsPerRound);
  }

  function list(id, lines) {
    const target = byId(id);
    target.replaceChildren();
    target.hidden = !lines.length;
    for (const line of lines) {
      const item = document.createElement("li");
      item.textContent = line;
      target.append(item);
    }
  }

  function review() {
    const errors = [];
    const summary = [];
    const changes = {};
    for (const panel of panels) {
      const { valid, changes: update, errors: issues, summary: lines } = panel.state;
      if (!valid) {
        for (const message of issues) errors.push(panel.label + " · " + message);
      } else {
        Object.assign(changes, update);
        summary.push(...lines);
      }
    }
    list("errors", errors);
    list("changes", summary);
    status.toggleAttribute("data-error", errors.length > 0);
    download.disabled = errors.length > 0 || !Object.keys(changes).length;
    status.textContent = errors.length ? "Resolve the errors before downloading."
      : download.disabled ? "Make a change to download a proposal." : "Review your changes before downloading.";
    return download.disabled ? null : { schemaVersion: 2, scenarioId, baseDefinitionSha256, ...changes };
  }

  let updating = false;
  function failure(message) {
    return { valid: false, changes: {}, errors: [message], summary: [] };
  }

  function receive(panel, update) {
    if (panel.failed) return;
    let state;
    try {
      state = structuredClone(update);
    } catch {
      state = null;
    }
    const accepted = record(state) && typeof state.valid === "boolean" && texts(state.errors) &&
      texts(state.summary) && state.valid === !state.errors.length && compatible(panel.key, state.changes) &&
      (state.valid || !Object.keys(state.changes).length);
    panel.state = accepted ? state : failure("Invalid panel response. Check the editor files.");
    if (!updating) review();
  }

  function synchronize(mount) {
    updating = true;
    download.disabled = true;
    for (const panel of panels) {
      if (panel.failed) continue;
      panel.state = null;
      try {
        if (mount) {
          panel.controls = window.EskivoskiEditorPanels[panel.key]({
            root: panel.root, model, onChange: update => receive(panel, update)
          });
        } else {
          panel.controls.reset();
        }
        if (!panel.state || typeof panel.controls?.reset !== "function") throw new Error();
      } catch {
        panel.failed = true;
        panel.state = failure("Could not initialize or reset this panel. Regenerate the editor.");
      }
    }
    updating = false;
    reset.disabled = panels.some(panel => panel.failed);
    review();
  }

  reset.addEventListener("click", () => {
    synchronize(false);
    if (!reset.disabled) reset.focus();
  });
  download.addEventListener("click", () => {
    const proposal = review();
    if (!proposal) return;
    const blob = new Blob([JSON.stringify(proposal) + "\n"], { type: "application/json;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = scenarioId + "-proposal.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    status.textContent = "Download requested. Check your browser’s downloads.";
  });
  synchronize(true);
})();
