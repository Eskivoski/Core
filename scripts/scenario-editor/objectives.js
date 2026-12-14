"use strict";

(() => {
  const maxInteger = Number.MAX_SAFE_INTEGER;
  const maxRounds = 100;
  const format = new Intl.NumberFormat("en-US").format;
  let nextPanel = 0;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function field(prefix, key, label, original, limit) {
    const group = element("div", "objectives-field");
    const id = prefix + key;
    const caption = element("label", "", label);
    caption.htmlFor = id;
    const input = element("input");
    input.id = id;
    input.type = "text";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = String(original);
    const reference = element("p", "objectives-reference", "Original " + format(original) + ".");
    reference.id = id + "-original";
    const delta = element("span", "objectives-delta");
    const error = element("p", "objectives-error");
    error.id = id + "-error";
    error.setAttribute("aria-live", "polite");
    error.setAttribute("aria-atomic", "true");
    input.setAttribute("aria-describedby", prefix + "hint " + reference.id + " " + error.id);
    group.append(caption, input, reference, delta, error);
    return { key, label, original, limit, group, input, delta, error };
  }

  function valueOf(input) {
    return /^[1-9][0-9]*$/.test(input.value) ? Number(input.value) : NaN;
  }

  function difference(original, value) {
    const delta = value - original;
    return delta === 0 ? "" : "Change " + (delta < 0 ? "−" : "+") + format(Math.abs(delta)) + ".";
  }

  function summaryLine(label, original, value) {
    return label + " changed from " + format(original) + " to " + format(value) + ".";
  }

  function renderVictory(container, target) {
    const title = element("h3", "", "Victory conditions");
    const conditions = element("dl", "objectives-victory");
    const airfield = target === "midway" ? "Midway Airfield" : target;
    conditions.append(
      element("dt", "", "United States"),
      element("dd", "", "Sink all Japanese carriers."),
      element("dt", "", "Japan"),
      element("dd", "", "Sink all United States carriers and destroy " + airfield + ".")
    );
    container.append(title, conditions,
      element("p", "objectives-reference", "If both meet their objectives together, the result is a draw. At the time limit, the game uses its scoring rules if neither side has met its objective."));
  }

  function mount({ root, model, onChange }) {
    const prefix = "scenario-objectives-" + ++nextPanel + "-";
    const isAir = model.family === "air";
    const { fullMinutes, demoMinutes, rounds, airfieldVictoryTarget } = model.objectives;
    const pointsPerRound = isAir ? model.balance.pointsPerRound : null;
    const fields = isAir
      ? [
          field(prefix, "rounds", "Rounds", rounds, maxRounds),
          field(prefix, "pointsPerRound", "Points per round", pointsPerRound, maxInteger)
        ]
      : [
          field(prefix, "fullMinutes", "Full game (minutes)", fullMinutes, maxInteger),
          field(prefix, "demoMinutes", "Demo (minutes)", demoMinutes, maxInteger)
        ];

    const header = element("div", "objectives-header");
    const resetButton = element("button", "objectives-reset", "Reset objectives");
    resetButton.type = "button";
    header.append(element("h2", "", "Objectives"), resetButton);
    const layout = element("div", "objectives-layout");
    const controls = element("div", "objectives-controls");
    const hint = element("p", "objectives-reference", isAir
      ? "Use digits only, without leading zeros. Enter 1 to 100 rounds."
      : "Use digits only, without leading zeros. The demo can run up to the full-game duration.");
    hint.id = prefix + "hint";
    controls.append(hint, ...fields.map(entry => entry.group));
    const review = element("div", "objectives-review");
    const originalMaximum = isAir ? rounds * pointsPerRound : null;
    const maximumValue = element("span", "objectives-maximum");
    const maximumDelta = element("span", "objectives-delta");
    if (isAir) {
      const label = element("h3", "", "Maximum points");
      label.id = prefix + "maximum";
      const maximum = element("output");
      maximum.setAttribute("aria-labelledby", label.id);
      maximum.setAttribute("aria-atomic", "true");
      maximum.append(maximumValue, maximumDelta);
      review.append(label, maximum,
        element("p", "objectives-reference", "Original " + format(originalMaximum) + "."));
    } else {
      renderVictory(review, airfieldVictoryTarget);
    }
    layout.append(controls, review);
    root.replaceChildren(header, layout);

    function update() {
      const values = {};
      const issues = {};
      for (const { key, label, input, limit } of fields) {
        const value = valueOf(input);
        values[key] = value;
        if (!Number.isSafeInteger(value) || value < 1 || value > limit) {
          issues[key] = label + " must be a whole number from 1 to " + format(limit) + " written in digits without leading zeros.";
        }
      }

      const proposedMaximum = isAir ? values.rounds * values.pointsPerRound : null;
      if (Object.keys(issues).length === 0) {
        if (isAir && !Number.isSafeInteger(proposedMaximum)) {
          const limit = Math.floor(maxInteger / values.rounds);
          issues.pointsPerRound = "Use at most " + format(limit) + " points per round or reduce the number of rounds.";
        } else if (!isAir && values.demoMinutes > values.fullMinutes) {
          issues.demoMinutes = "Demo minutes must be at most " + format(values.fullMinutes) + ", the full-game duration.";
        }
      }

      const errors = [];
      const summary = [];
      const changes = {};
      for (const { key, label, original, input, delta, error } of fields) {
        const message = issues[key] || "";
        input.setAttribute("aria-invalid", String(Boolean(message)));
        if (message !== error.textContent) error.textContent = message;
        if (message) errors.push(message);
        delta.textContent = message ? "" : difference(original, values[key]);
        if (!message && original !== values[key]) summary.push(summaryLine(label, original, values[key]));
      }

      const valid = errors.length === 0;
      if (isAir) {
        const result = valid ? format(proposedMaximum) : "Unavailable";
        const delta = valid ? difference(originalMaximum, proposedMaximum) : "";
        if (maximumValue.textContent !== result) maximumValue.textContent = result;
        if (maximumDelta.textContent !== delta) maximumDelta.textContent = delta;
      }
      if (!valid) {
        onChange({ valid, changes, errors, summary: [] });
        return;
      }

      if (isAir) {
        if (values.rounds !== rounds) changes.objectives = { rounds: values.rounds };
        if (values.pointsPerRound !== pointsPerRound) changes.balance = { pointsPerRound: values.pointsPerRound };
        if (proposedMaximum !== originalMaximum) summary.push(summaryLine("Maximum points", originalMaximum, proposedMaximum));
      } else if (values.fullMinutes !== fullMinutes || values.demoMinutes !== demoMinutes) {
        changes.objectives = { fullMinutes: values.fullMinutes, demoMinutes: values.demoMinutes };
      }
      onChange({ valid, changes, errors, summary });
    }

    function reset() {
      for (const { input, original } of fields) input.value = String(original);
      update();
    }

    for (const { input } of fields) {
      input.addEventListener("input", update);
      input.addEventListener("paste", event => {
        const text = event.clipboardData?.getData("text/plain");
        if (!text || !/[\r\n]/.test(text)) return;
        // Text inputs strip line breaks. Retain the separation so validation can reject the pasted value.
        event.preventDefault();
        input.setRangeText(text.replace(/[\r\n]+/g, " "), input.selectionStart, input.selectionEnd, "end");
        update();
      });
    }
    resetButton.addEventListener("click", () => {
      reset();
      fields[0].input.focus();
    });
    update();
    return { reset };
  }

  (window.EskivoskiEditorPanels ||= {}).objectives = mount;
})();
