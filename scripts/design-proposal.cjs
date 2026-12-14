"use strict";

const { isDeepStrictEqual } = require("node:util");

const midway = "midway-1942";
const air = "battle-of-britain-1940";
const identifier = /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/;
const counterLabel = /^[^\s\p{C}](?:[^\p{C}]{0,22}[^\s\p{C}])?$/u;

function fields(object, names, label) {
  if (!object || typeof object !== "object" || Array.isArray(object) ||
      Object.keys(object).length !== names.length || !names.every(name => Object.hasOwn(object, name))) {
    throw new Error("Expected exactly these " + label + " fields: " + names.join(", "));
  }
}

function positive(value, name) {
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(name + " must be a positive safe integer");
}

function parseProposal(text) {
  let members = 0;
  const proposal = JSON.parse(text, (key, value, { source }) => {
    if (value && typeof value === "object" && !Array.isArray(value)) members += Object.keys(value).length;
    // A JSON fraction can round to an integer before Number.isSafeInteger
    // sees it. Check the original digits, including any exponent.
    if (typeof value === "number") {
      const [mantissa, exponent = 0] = source.split(/[Ee]/);
      const [whole, fraction = ""] = mantissa.split(".");
      const point = Math.max(0, whole.length + Number(exponent));
      if (/[1-9]/.test((whole + fraction).slice(point))) throw new Error(key + " must be a positive safe integer");
    }
    return value;
  });
  // JSON.parse keeps the last occurrence. Count member names in the valid
  // JSON too, including escaped spellings and members of objects in lists.
  for (const match of text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)) {
    if (match[1]) members--;
  }
  if (members) throw new Error("Duplicate proposal field");

  const { schemaVersion, scenarioId, baseDefinitionSha256 } = proposal ?? {};
  if (schemaVersion !== 1 && schemaVersion !== 2) throw new Error("Expected schemaVersion 1 or 2");
  if (![midway, air].includes(scenarioId)) throw new Error("Unsupported scenarioId");
  if (typeof baseDefinitionSha256 !== "string" || !/^[a-f0-9]{64}$/.test(baseDefinitionSha256)) {
    throw new Error("Invalid baseDefinitionSha256");
  }
  const allowed = scenarioId === midway ? ["objectives", "groups"] : ["objectives", "balance", "aircraft"];
  const sections = schemaVersion === 1 ? ["objectives"] : allowed.filter(key => Object.hasOwn(proposal, key));
  fields(proposal, ["schemaVersion", "scenarioId", "baseDefinitionSha256", ...sections], "proposal");
  if (!sections.length) throw new Error("Expected at least one changed section");
  return proposal;
}

function changeNumbers(original, changes, keys, label) {
  fields(changes, keys, label);
  for (const key of keys) positive(changes[key], key);
  if (keys.every(key => changes[key] === original[key])) throw new Error("Proposal must change " + label);
  return { ...original, ...changes };
}

function roster(entries, label) {
  if (!Array.isArray(entries) || !entries.length) throw new Error("Expected a nonempty " + label + " list");
  const seen = new Set();
  for (const entry of entries) {
    if (typeof entry?.id !== "string" || !identifier.test(entry.id)) throw new Error("Invalid " + label + " ID");
    if (seen.has(entry.id)) throw new Error("Duplicate " + label + " ID: " + entry.id);
    seen.add(entry.id);
  }
}

function midwayGroups(original, changes) {
  roster(changes, "groups");
  const groups = original.slice();
  const index = new Map(original.map(({ id }, i) => [id, i]));
  let last = -1;
  for (const change of changes) {
    const position = index.get(change.id);
    if (position === undefined) throw new Error("Unknown Midway group: " + change.id);
    if (position <= last) throw new Error("Expected groups in source order");
    last = position;
    const group = original[position];
    const keys = Object.hasOwn(group, "demoCount") ? ["count", "demoCount"] : ["count"];
    const { id, ...counts } = change;
    groups[position] = changeNumbers(group, counts, keys, "counts for " + id);
  }
  return groups;
}

// Resolve from the original list even when the template itself is removed.
// Predict the complete loaded definition, including each new counter and
// the subset of catalog types and shapes that will still be in use.
function airRoster(current, changes) {
  roster(changes, "aircraft");
  const original = current.deployment.aircraft;
  const index = new Map(original.map(({ id }, i) => [id, i]));
  const bases = new Map(current.map.bases.map(({ id, side }) => [id, side]));
  const elements = new Map();
  const counters = new Map();
  let last = -1;
  const aircraft = changes.map(change => {
    const { id, base, from, designation } = change;
    const position = index.get(id);
    let group, template;
    if (position !== undefined) {
      fields(change, ["id", "base"], "existing aircraft");
      if (position <= last) throw new Error("Keep existing aircraft in source order before additions");
      last = position;
      template = original[position];
      group = { ...template, base };
    } else {
      fields(change, ["id", "from", "base", "designation"], "new aircraft");
      last = original.length;
      template = original[index.get(from)];
      if (!template) throw new Error("Unknown source aircraft template for " + id);
      if (typeof designation !== "string" || !counterLabel.test(designation)) {
        throw new Error("Invalid aircraft designation for " + id);
      }
      const { affiliation, profileId } = template.historical;
      const historical = { affiliation, designation };
      if (profileId !== undefined) historical.profileId = profileId;
      group = { id, typeId: template.typeId, side: template.side, base, historical };
    }
    if (bases.get(base) !== template.side) throw new Error("Expected a same-side base for " + id);
    elements.set(air + ".instance." + id, template.typeId);
    counters.set(id, { ...current.counters.get(template.id), origin: base, designation: group.historical.designation });
    return group;
  });
  if (!["raf", "lw"].every(side => aircraft.some(group => group.side === side))) {
    throw new Error("Keep at least one aircraft group per side");
  }
  if (isDeepStrictEqual(aircraft, original)) throw new Error("Proposal must change aircraft");
  const types = new Set(elements.values());
  const used = data => Object.fromEntries([...types].map(id => [id, data[id]]));
  return { deployment: { ...current.deployment, aircraft }, elements, counters,
    units: used(current.units), artwork: used(current.artwork) };
}

function revise(current, proposal) {
  const revised = { ...current };
  const naval = proposal.scenarioId === midway;
  if (Object.hasOwn(proposal, "objectives")) {
    revised.objectives = changeNumbers(current.objectives, proposal.objectives,
      naval ? ["fullMinutes", "demoMinutes"] : ["rounds"], "objectives");
  }
  if (naval) {
    if (revised.objectives.demoMinutes > revised.objectives.fullMinutes) {
      throw new Error("demoMinutes must not exceed fullMinutes");
    }
    if (Object.hasOwn(proposal, "groups")) {
      const groups = midwayGroups(current.deployment.groups, proposal.groups);
      revised.deployment = { ...current.deployment, groups };
    }
    // The Midway adapter checks integer counts but allows unsafe magnitudes.
    if (proposal.schemaVersion === 2) {
      for (const group of revised.deployment.groups) {
        positive(group.count, group.id + " count");
        if (Object.hasOwn(group, "demoCount")) positive(group.demoCount, group.id + " demoCount");
      }
    }
  } else {
    if (Object.hasOwn(proposal, "balance")) {
      revised.balance = changeNumbers(current.balance, proposal.balance, ["pointsPerRound"], "balance");
    }
    if (revised.objectives.rounds > 100) throw new Error("rounds must be between 1 and 100");
    if (!Number.isSafeInteger(revised.objectives.rounds * revised.balance.pointsPerRound)) {
      throw new Error("Maximum score must be a safe integer");
    }
    if (Object.hasOwn(proposal, "aircraft")) Object.assign(revised, airRoster(current, proposal.aircraft));
  }
  return revised;
}

module.exports = { midway, air, parseProposal, revise };
