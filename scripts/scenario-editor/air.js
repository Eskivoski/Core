(() => {
  "use strict";

  // Match server/scenario-content.cjs, including its Unicode code point limit.
  const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
  const designation = /^[^\s\p{C}](?:[^\p{C}]{0,22}[^\s\p{C}])?$/u;
  const sides = new Map([["raf", "RAF"], ["lw", "Luftwaffe"]]);

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function button(text, context, action) {
    const node = element("button", text);
    node.type = "button";
    node.setAttribute("aria-label", text + " · " + context);
    node.addEventListener("click", action);
    return node;
  }

  function field(parent, control, key, label, context) {
    const caption = element("label", label);
    caption.htmlFor = control.id = key;
    control.setAttribute("aria-label", label + " · " + context);
    const error = element("p", "", "air-error");
    error.id = key + "-error";
    error.setAttribute("aria-live", "polite");
    control.setAttribute("aria-describedby", error.id);
    parent.append(caption, control, error);
    return { control, error };
  }

  function counter(source) {
    const tile = element("div", undefined, "air-counter");
    tile.setAttribute("aria-hidden", "true");
    tile.style.backgroundColor = source.face;
    tile.style.color = source.ink;
    const image = element("img");
    image.alt = "";
    image.src = source.silhouette;
    const top = element("strong");
    const bottom = element("span");
    tile.append(top, image, bottom);
    return { tile, top, bottom };
  }

  function mount({ root, model, onChange }) {
    const bases = new Map(model.bases.map(base => [base.id, base]));
    const reserved = new Set(model.groups.map(group => group.id));
    const columns = new Map();
    const rows = [];

    function createRow(source, trial = false) {
      const index = rows.length;
      const key = "air-group-" + index;
      const number = index - model.groups.length + 1;
      const context = trial ? "Trial " + number + " from " + source.id : source.id;
      const card = element("article", undefined, "air-card");
      const heading = element("h4", source.label);
      heading.id = key;
      card.setAttribute("aria-labelledby", key + " " + key + "-context");
      const info = element("div");
      const tag = element("p", context, "air-tag");
      tag.id = key + "-context";
      const name = element("p", undefined, "air-name");
      const assignment = element("p");
      info.append(tag, heading, name, assignment);
      const identity = element("div", undefined, "air-identity");
      const piece = counter(source);
      identity.append(piece.tile, info);
      const reference = element("details");
      const facts = element("dl");
      function fact(label, text) {
        const value = element("dd", text);
        facts.append(element("dt", label), value);
        return value;
      }
      fact("Catalog type", source.typeId);
      fact("Source instance", model.scenarioId + ".instance." + source.id);
      fact("Source designation", source.designation);
      fact("Source base", bases.get(source.base).label + " · " + source.base);
      fact("Face / ink", source.face + " / " + source.ink);
      const trialId = trial && fact("Trial ID");
      const currentBase = fact("Draft base");
      reference.append(element("summary", "Unit references"), facts);

      const editor = element("div", undefined, "air-editor");
      const row = { source, trial, context, card, piece, name, assignment, editor, trialId, currentBase,
        base: source.base, removed: false };
      if (trial) {
        card.classList.add("air-trial");
        for (const [prop, label] of [["id", "Group ID"], ["designation", "Trial designation"]]) {
          const input = element("input");
          input.type = "text";
          input.autocomplete = "off";
          input.autocapitalize = "none";
          input.spellcheck = false;
          input.required = true;
          row[prop] = field(editor, input, key + "-" + prop, label, context);
          input.addEventListener("input", update);
        }
      }
      const choices = model.bases.filter(base => base.side === source.side);
      if (choices.length > 1) {
        const select = element("select");
        for (const base of choices) {
          select.add(new Option(base.label + " · " + base.id, base.id));
        }
        select.value = source.base;
        row.choice = field(editor, select, key + "-base", "Assigned base", context);
        select.addEventListener("change", () => {
          row.base = select.value;
          update();
        });
      }
      const actions = element("div", undefined, "air-actions");
      row.remove = button("Remove", context, () => {
        if (row.remove.disabled) return;
        row.removed = true;
        update();
        row.restore.focus();
      });
      row.restore = button("Restore", context, () => {
        row.removed = false;
        update();
        row.remove.focus();
      });
      if (!trial) {
        const add = button("Add trial group", context, () => {
          const added = createRow(source, true);
          update();
          added.id.control.focus();
        });
        add.className = "air-add";
        actions.append(add);
      }
      actions.append(row.remove, row.restore);
      row.note = element("p", "", "air-note");
      card.append(identity, element("p", "Affiliation · " + source.affiliation, "air-affiliation"),
        reference, editor, row.note, actions);
      columns.get(source.side).list.append(card);
      rows.push(row);
      return row;
    }

    // Keep source order across sides. Build a fresh, complete snapshot on every edit.
    function update() {
      const errors = [];
      const summary = [];
      const aircraft = [];
      const counts = new Map();
      const ids = new Map();
      for (const row of rows) {
        if (row.removed) continue;
        const side = row.source.side;
        counts.set(side, (counts.get(side) || 0) + 1);
        if (row.trial) {
          const id = row.id.control.value;
          ids.set(id, (ids.get(id) || 0) + 1);
        }
      }
      for (const [side, title] of sides) {
        const count = counts.get(side) || 0;
        columns.get(side).total.textContent = count + (count === 1 ? " group" : " groups");
        if (!count) errors.push("Keep at least one " + title + " group.");
      }
      for (const row of rows) {
        const { source, trial, removed, base, context } = row;
        const id = trial ? row.id.control.value : source.id;
        const title = trial ? row.designation.control.value : source.designation;
        const location = bases.get(base);
        const allowed = location?.side === source.side;
        const label = allowed ? location.label : "Choose a base";
        row.piece.top.textContent = title || "Trial";
        row.piece.bottom.textContent = label;
        row.name.textContent = title || "Unnamed trial";
        row.assignment.textContent = label + (row.choice ? "" : " · Only base");
        row.currentBase.textContent = allowed ? label + " · " + base : label;
        if (trial) {
          row.trialId.textContent = id || "Unassigned";
          row.id.control.disabled = row.designation.control.disabled = removed;
        }
        if (row.choice) row.choice.control.disabled = removed;
        row.editor.hidden = row.remove.hidden = removed;
        row.restore.hidden = !removed;
        row.remove.disabled = counts.get(source.side) <= 1;
        row.card.classList.toggle("air-removed", removed);
        const notes = [];
        if (removed) notes.push("Removed from draft.");
        else {
          if (trial) notes.push("Designer trial from " + source.designation + ".");
          if (allowed && base !== source.base) notes.push("Reassigned from " + bases.get(source.base).label + ".");
          if (row.remove.disabled) notes.push("Keep at least one " + sides.get(source.side) + " group.");
        }
        row.note.textContent = notes.join(" ");
        if (removed) {
          if (!trial) summary.push("Remove " + id + " from " + source.base + ".");
          continue;
        }

        function check(field, message) {
          field.control.setAttribute("aria-invalid", String(Boolean(message)));
          if (field.error.textContent !== message) field.error.textContent = message;
          if (message) errors.push(context + " — " + message);
        }
        if (row.choice) check(row.choice, allowed ? "" : "Choose a base on the same side.");
        if (trial) {
          check(row.id, !identifier.test(id) ? "Use lowercase letters and digits. Separate parts with a single dot or hyphen."
            : reserved.has(id) ? "Source IDs stay reserved even after removal."
            : ids.get(id) > 1 ? "Choose a unique trial ID." : "");
          check(row.designation, designation.test(title) ? "" :
            "Use 1–24 characters without control characters or spaces at either end.");
          aircraft.push({ id, from: source.id, base, designation: title });
          summary.push("Add trial " + id + " from " + source.id + " at " + base + ".");
        } else {
          aircraft.push({ id, base });
          if (source.base !== base) summary.push("Move " + id + " from " + source.base + " to " + base + ".");
        }
      }
      const valid = errors.length === 0;
      onChange({ valid, changes: valid && summary.length ? { aircraft } : {}, errors, summary: valid ? summary : [] });
    }

    function reset() {
      rows.length = 0;
      const layout = element("div", undefined, "air-sides");
      root.replaceChildren(element("h2", "Air groups"),
        element("p", "Use a source group as a template. When more bases are available, choose one on the same side. " +
          "All edits are designer decisions without historical attribution.", "air-intro"), layout);
      for (const [side, title] of sides) {
        const column = element("div");
        const line = element("div", undefined, "air-heading");
        const total = element("span");
        const list = element("div", undefined, "air-list");
        line.append(element("h3", title), total);
        column.append(line, list);
        columns.set(side, { total, list });
        layout.append(column);
      }
      for (const source of model.groups) createRow(source);
      update();
    }

    reset();
    return { reset };
  }

  window.EskivoskiEditorPanels ??= {};
  window.EskivoskiEditorPanels.air = mount;
})();
