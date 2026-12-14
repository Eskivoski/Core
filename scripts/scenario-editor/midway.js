(function () {
  "use strict";
  window.EskivoskiEditorPanels = window.EskivoskiEditorPanels || {};
  window.EskivoskiEditorPanels.midway = function ({ root, model, onChange }) {
    const groups = model.groups;
    const bases = new Map(model.bases.map(base => [base.id, base]));
    const values = groups.map(group => ({ count: String(group.count),
      ...(Object.hasOwn(group, "demoCount") ? { demoCount: String(group.demoCount) } : {}) }));
    const element = (tag, text, className) => {
      const node = document.createElement(tag);
      if (text !== undefined) node.textContent = text;
      if (className) node.className = className;
      return node;
    };
    const heading = element("h2", "Midway groups");
    const intro = element("p", "Edit aircraft quantities for each deployed group. Demo includes only groups with a demo quantity.");
    const filterLabel = element("label", "Find a group ");
    const filter = element("input");
    filter.type = "search";
    filter.placeholder = "Name, designation, side, base or ID";
    filterLabel.append(filter);
    const result = element("p", "", "midway-results");
    result.setAttribute("aria-live", "polite");
    const totals = element("section", undefined, "midway-totals");
    totals.setAttribute("aria-label", "Totals by base and side");
    const list = element("div", undefined, "midway-list");
    root.replaceChildren(heading, intro, filterLabel, result, totals, list);
    const cards = [];
    const validNumber = text => /^[1-9][0-9]*$/.test(text) && Number.isSafeInteger(Number(text));
    const parsed = text => validNumber(text) ? Number(text) : null;

    function update() {
      const errors = [], changes = [], summary = [];
      const totalsByBase = new Map();
      const totalsBySide = new Map();
      function add(map, key, full, demo) {
        const total = map.get(key) || { full: 0n, demo: 0n, fullValid: true, demoValid: true };
        if (full === null) total.fullValid = false; else total.full += BigInt(full);
        if (demo === null) total.demoValid = false; else total.demo += BigInt(demo);
        map.set(key, total);
      }
      groups.forEach((group, i) => {
        const state = values[i], hasDemo = Object.hasOwn(state, "demoCount");
        const count = parsed(state.count), demo = hasDemo ? parsed(state.demoCount) : 0;
        for (const [key, number] of [["count", count], ...(hasDemo ? [["demoCount", demo]] : [])]) {
          const invalid = number === null;
          cards[i].inputs[key].setAttribute("aria-invalid", String(invalid));
          cards[i].errors[key].textContent = invalid ? "Enter a positive safe integer using digits only." : "";
          if (invalid) errors.push(`${group.id}: ${key === "count" ? "Full" : "Demo"} quantity must be a positive safe integer.`);
        }
        add(totalsByBase, group.base, count, demo);
        add(totalsBySide, group.side, count, demo);
        if (count !== null && demo !== null && (count !== group.count || (hasDemo && demo !== group.demoCount))) {
          changes.push({ id: group.id, count, ...(hasDemo ? { demoCount: demo } : {}) });
          summary.push(`${group.id}: full ${group.count} → ${count}${hasDemo ? `; demo ${group.demoCount} → ${demo}` : ""}`);
        }
      });
      totals.replaceChildren(element("h3", "Totals"));
      const explain = element("p", "Current quantities across all groups, including filtered groups. Invalid quantities are unavailable.");
      totals.append(explain);
      function totalLine(label, value) {
        const full = value.fullValid ? value.full.toString() : "unavailable";
        const demo = value.demoValid ? value.demo.toString() : "unavailable";
        return element("li", `${label}: full ${full}; demo ${demo}`);
      }
      const sideList = element("ul"), baseList = element("ul");
      for (const [side, value] of totalsBySide) sideList.append(totalLine(`Side ${side}`, value));
      for (const [id, value] of totalsByBase) {
        const base = bases.get(id);
        baseList.append(totalLine(`Base ${base ? base.label : id} (${id})`, value));
      }
      totals.append(element("h4", "By side"), sideList, element("h4", "By base"), baseList);
      onChange({ valid: errors.length === 0, changes: errors.length || !changes.length ? {} : { groups: changes }, errors, summary: errors.length ? [] : summary });
    }

    groups.forEach((group, i) => {
      const base = bases.get(group.base);
      const card = element("article", undefined, "midway-group");
      card.dataset.groupId = group.id;
      const title = element("h3", group.label);
      const counter = element("div", undefined, "midway-counter");
      counter.setAttribute("aria-label", `Counter: ${group.designation}, ${group.affiliation}`);
      counter.style.backgroundColor = group.face;
      counter.style.color = group.ink;
      const image = element("img");
      image.src = group.silhouette;
      image.alt = "";
      counter.append(element("span", group.designation), image, element("span", group.affiliation));
      const details = element("div", undefined, "midway-details");
      details.append(title,
        element("p", `Historical reference: ${group.designation}; ${group.affiliation}`),
        element("p", `Catalog: ${group.label} (${group.typeId})`),
        element("p", `Deployed group: ${group.id} · Side: ${group.side} · Base: ${base ? base.label : group.base} (${group.base})`));
      const fields = element("div", undefined, "midway-fields"), inputs = {}, fieldErrors = {};
      for (const [key, label] of [["count", "Full"], ...(Object.hasOwn(group, "demoCount") ? [["demoCount", "Demo"]] : [])]) {
        const field = element("div");
        const fieldLabel = element("label", `${label} quantity (original ${group[key]}) `);
        const input = element("input");
        input.type = "text"; input.inputMode = "numeric"; input.value = values[i][key];
        const error = element("span", "", "midway-error");
        error.id = `midway-error-${i}-${key}`;
        input.setAttribute("aria-describedby", error.id);
        input.addEventListener("input", () => { values[i][key] = input.value; update(); });
        fieldLabel.append(input); field.append(fieldLabel, error); fields.append(field);
        inputs[key] = input; fieldErrors[key] = error;
      }
      if (!Object.hasOwn(group, "demoCount")) fields.append(element("p", "Not deployed in demo."));
      const reset = element("button", "Reset group");
      reset.type = "button";
      reset.setAttribute("aria-label", `Reset group ${group.id}`);
      reset.addEventListener("click", () => {
        for (const key of Object.keys(inputs)) { values[i][key] = String(group[key]); inputs[key].value = values[i][key]; }
        update();
      });
      details.append(fields, reset); card.append(counter, details); list.append(card);
      cards.push({ card, inputs, errors: fieldErrors, search: [group.id, group.typeId, group.label, group.designation, group.affiliation, group.side, group.base, base && base.label].join(" ").toLocaleLowerCase() });
    });
    filter.addEventListener("input", () => {
      const query = filter.value.trim().toLocaleLowerCase();
      let shown = 0;
      cards.forEach(item => { item.card.hidden = !item.search.includes(query); if (!item.card.hidden) shown++; });
      result.textContent = `${shown} of ${cards.length} groups shown.`;
    });
    result.textContent = `${cards.length} of ${cards.length} groups shown.`;
    update();
    return { reset() {
      groups.forEach((group, i) => {
        for (const key of Object.keys(cards[i].inputs)) { values[i][key] = String(group[key]); cards[i].inputs[key].value = values[i][key]; }
      });
      update();
    } };
  };
}());
