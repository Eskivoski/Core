"use strict";

const descriptions = {
  routes: ["Flight paths and return", "Groups can follow routes and return to base. Some routes require a contact."],
  patrol: ["Patrol and interception", "Fighters can patrol. Interception requires an air contact."],
  escort: ["Escort", "Fighters need a friendly group or strike wave to escort."],
  search: ["Search and tracking", "Scouts can search. Following a ship requires an airborne scout and live contact."],
  navalStrike: ["Naval strikes", "Strike aircraft need a qualifying naval contact. Armed groups can attack together in waves."],
  airfieldStrike: ["Airfield strikes", "These attackers can strike the airfield until it is destroyed."],
  fleet: ["Ship movement", "Ships with positive speed can change course while afloat.", "ship"],
  decks: ["Carrier decks", "Recovery requires a compatible aircraft, space and a working deck.", "ship"],
  cruisers: ["Cruiser support", "Cruisers support air defense. Shadowing depends on side and visual contact.", "ship"],
  floatplanes: ["Floatplane recovery", "Floatplanes can recover on friendly cruisers or carriers. Transfers require flight."],
  initialTransfer: ["Base transfers", "These groups have a compatible destination in range at the starting positions. Range and facilities can change during play."],
  organization: ["Fighter organization", "Requires a local room with the pilot enabled. Candidates start with at least two carrier fighters and no scouting or opening restrictions. Splitting, redistribution, merging and reassignment depend on readiness, related parts and space."],
  commit: ["Commit to a sector", "Each side needs a group that can commit. Only the active side can choose a group and sector. The first order stays private until both sides commit and the round scores."]
};

// Insert source values only as escaped text. All element names and attributes
// come from the shell or the reader's fixed feature keys.
const text = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function capabilitiesSection({ ruleset, rulesVersion, variants }, model) {
  const { groups, bases, baseDefinitionSha256, objectives, balance } = model;
  const locations = new Map(bases.map(base => [base.id, base]));
  const byId = new Map(groups.map(unit => [unit.id, unit]));

  function variant({ kind, modes, features, experimental }) {
    const local = kind === "local";
    const demo = kind === "demo";
    const title = local ? "Local air pilot" : demo ? "Demo · vs AI" :
      "Full game · " + modes.map(mode => mode === "ai" ? "AI" : "PvP").join(" / ");
    const quantity = (n, noun) => n + " " + noun + (n === 1 ? "" : "s");
    const duration = local ? quantity(objectives.rounds, "round") + " · " + quantity(balance.pointsPerRound, "point") + " per round"
      : (demo ? objectives.demoMinutes : objectives.fullMinutes) + " min";
    const roster = local ? features.commit : features.routes;
    const count = unit => demo ? unit.demoCount : unit.count;
    const total = local ? "" : " · " + roster.reduce((sum, id) => sum + BigInt(count(byId.get(id))), 0n) + " aircraft";

    function support([key, ids]) {
      const [name, condition, noun = "group"] = descriptions[key];
      const units = ids.map(id => {
        const unit = byId.get(id) || locations.get(id);
        // Unassigned surface instances have no E11 roster entry.
        if (!unit) return `<li><code>${text(id)}</code></li>`;
        const assignment = unit.base ? " · " + text(unit.designation) + " · " + text(locations.get(unit.base).label) : "";
        const strength = count(unit) === undefined ? "" : " × " + count(unit);
        return `<li><strong>${text(unit.side.toUpperCase())} · ${text(unit.label)}${strength}</strong>${assignment}
          <code>${text(id)}</code></li>`;
      }).join("");
      return `<details data-feature="${key}"${local ? " open" : ""}>
        <summary>${name} <span>${quantity(ids.length, noun)}</span></summary>
        <p>${condition}</p><ul>${units}</ul>
      </details>`;
    }

    const pilot = Object.entries(experimental);
    return `<details class="editor-mode" data-mode="${kind}"${local ? " open" : ""}>
      <summary><strong>${title}</strong> · ${duration}
        <span>${roster.length} air groups${total}</span></summary>
      ${Object.entries(features).map(support).join("")}
      ${pilot.length ? '<h3>Experimental · Local pilot only</h3>' + pilot.map(support).join("") : ""}
    </details>`;
  }

  return `<section id="editor-capabilities" aria-labelledby="editor-capability-title" tabindex="-1">
    <div class="editor-capability-heading">
      <h2 id="editor-capability-title">Scenario capabilities</h2>
      <span>${text(ruleset)} v${rulesVersion} · <a href="#editor-digest">Source SHA-256 <code>${baseDefinitionSha256.slice(0, 12)}…</code></a></span>
    </div>
    <p>Read-only source revision. Regenerate from a verified copy to see changes. Each room determines access and available orders.</p>
    <div class="editor-modes">${variants.map(variant).join("")}</div>
  </section>`;
}

module.exports = { capabilitiesSection };
