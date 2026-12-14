"use strict";

const byId = id => document.getElementById(id);
const scenarioId = byId("scenario").textContent;
const baseDefinitionSha256 = byId("digest").textContent;
const air = scenarioId === "battle-of-britain-1940";
const points = air ? Number(byId("points").textContent) : null;
const fields = air ? [byId("rounds")] : [byId("fullMinutes"), byId("demoMinutes")];
const form = document.querySelector("form");
const download = form.querySelector("[type=submit]");
const changes = byId("changes");

function parse(input) {
  return /^[0-9]+$/.test(input.value) ? Number(input.value) : NaN;
}

function row(label, text) {
  const name = document.createElement("dt");
  const value = document.createElement("dd");
  name.textContent = label;
  value.textContent = text;
  const line = document.createElement("div");
  line.className = "line";
  line.append(name, value);
  changes.append(line);
}

function review() {
  const objectives = {};
  const errors = {};
  for (const input of fields) {
    const value = parse(input);
    objectives[input.id] = value;
    if (!Number.isSafeInteger(value) || value < 1 || (air && value > 100)) {
      errors[input.id] = air ? "Enter 1 to 100 rounds using digits only."
        : "Enter 1 to 9,007,199,254,740,991 minutes using digits only.";
    }
  }
  if (!Object.keys(errors).length) {
    if (air && !Number.isSafeInteger(points * objectives.rounds)) {
      const limit = Math.floor(Number.MAX_SAFE_INTEGER / points);
      errors.rounds = "The maximum score is too high. Use at most " + limit +
        (limit === 1 ? " round" : " rounds") + " for this scoring rate.";
    } else if (!air && objectives.demoMinutes > objectives.fullMinutes) {
      errors.demoMinutes = "Shorten the demo to " + objectives.fullMinutes + " min or increase the full game.";
    }
  }

  changes.replaceChildren();
  if (air) byId("rounds").nextElementSibling.textContent = objectives.rounds === 1 ? "round" : "rounds";
  let changed = 0;
  for (const input of fields) {
    const message = errors[input.id] || "";
    input.setAttribute("aria-invalid", String(Boolean(message)));
    const error = byId(input.id + "-error");
    if (error.textContent !== message) error.textContent = message;
    if (message) {
      row(input.labels[0].textContent, "Check value");
    } else {
      const value = objectives[input.id];
      const original = Number(input.defaultValue);
      if (value !== original) changed++;
      const summary = original === value ? value + " (unchanged)" : original + " → " + value;
      row(input.labels[0].textContent + (air ? "" : " (min)"), summary);
    }
  }
  if (air && !errors.rounds) row("Maximum score", String(points * objectives.rounds));

  const invalid = Object.keys(errors).length > 0;
  download.disabled = invalid || !changed;
  byId("status").textContent = invalid ? "Correct the highlighted fields to continue."
    : !changed ? "Change at least one value to download."
    : changed === 1 ? "1 change to review" : changed + " changes to review";
  return download.disabled ? null : objectives;
}

for (const input of fields) {
  const buttons = input.parentElement.querySelectorAll("button");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const value = parse(input);
      const next = Number.isSafeInteger(value) ? value + Number(button.dataset.step) : Number(input.defaultValue);
      input.value = String(Math.max(1, Math.min(air ? 100 : Number.MAX_SAFE_INTEGER, next)));
      review();
    });
  }
}
form.addEventListener("input", review);
form.addEventListener("reset", event => {
  event.preventDefault();
  for (const input of fields) input.value = input.defaultValue;
  review();
  fields[0].focus();
});
form.addEventListener("submit", event => {
  event.preventDefault();
  const objectives = review();
  if (!objectives) return;
  const proposal = { schemaVersion: 1, scenarioId, baseDefinitionSha256, objectives };
  const blob = new Blob([JSON.stringify(proposal) + "\n"], { type: "application/json;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = scenarioId + "-duration.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  byId("status").textContent = "Download requested. Check your browser’s downloads.";
});
review();
