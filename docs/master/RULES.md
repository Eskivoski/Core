# Design decisions through 7.51

This digest preserves the decision numbers. It describes intended behavior. To determine what shipped, check [the game guide](GAME.md), [coverage register](INVENTORY.md) and source. Later specific decisions take precedence over earlier general options. Rule 7.16 supersedes the Midway start-mode choice in 7.1. Rule 7.52 was not approved. The lab applies rule 1 to navigation waves, 4.3.2 to eligible reunions at base and 7.16 to historical starts. Airborne redistribution remains outside the installed scope.

## Formation names and numbers

**AG.2 · Approved design for all families, including naval task forces.** Library holds reusable military terms by nation, period, family and formation type. A scenario selects or overrides those terms for each side. Core applies the same formation rules regardless of the visible name. The interface translates commands and explanations into the player's language while retaining the historical name and documented short form. Use a localized generic name when historical evidence is missing. Identify any invented short form as a game convention.

**Numbering.** Each game has an independent sequence per side and formation type. Start at 1 and assign the next number only when creation succeeds. Reserve historical designations supplied by the scenario to avoid collisions. Drafts, rejected orders, visual stacks and changes of language consume no numbers. Dissolution, losses and mergers never free a number or renumber surviving groups. Apply rule 4.6.3 to determine which identity survives a merger. Preserve the sequence and identities across saves, reconnections and replay.

**Example.** A side creates three attack groups and dissolves the second. Its next attack group receives 4. The other side and both naval sequences are unaffected. A designation is independent of the internal ID. Show enemy designations only to the extent supported by intelligence.

## Meetings, command and reorganization

- **1. Air rendezvous.** Confirm the meeting time at the first waypoint. A later delay, including a change of weapons, cannot silently retime other flights. Under radio silence, act on the known plan. Depart on time if those present can perform the mission. Otherwise wait within fuel limits or abort. Escorts alone cannot substitute for bombers.
- **2. Naval rendezvous.** Depart with capable ships present. Cruise at the slowest effective member's speed. A late ship estimates whether it can catch the formation. If unable, proceed alone only if the mission remains feasible. Otherwise abort under the withdrawal plan.
- **3. Initial groups.** Distinguish historical affiliations, player-created formations and transient map clusters. The scenario defines the initial hierarchy and permitted changes.
- **4.1 and 4.2.** Splitting and redistribution require player action. In-flight changes require a viable meeting and communication. Preserve aircraft identities, load, fuel, damage, service and crew state. Separate vehicle and crew entities where needed. Fatigue is scenario-configurable and initially off in Midway.
- **4.3.1 and 4.3.2.** Require compatible parties, a physical rendezvous and coordination before reunification. Keep the lowest participating part number on a partial merge. Never renumber unrelated parts. Use an Arabic numeral aligned at the top right.
- **4.4.1 and 4.4.2.** Change the assignment only after a physical transfer. An emergency landing is temporary. Reusable facilities may have different supply and repair capabilities. Midway initially adds no reassignment penalty beyond actual operations.
- **4.5 and 4.6.** Distinguish creation, approach and operational formation. Visual signals within range can coordinate ships without a radio penalty. Detached units may need radio. Visibility and communication methods come from the scenario.
- **4.6.1 and 4.6.2.** Choose the resulting mission and coordinate via available channels. Incorporation may intercept the moving formation or set a new first waypoint. Show estimates and eligibility before confirmation.
- **4.6.3.** Two player formations retain the lower number. Historical identity takes precedence over a player number. For two historical formations the player chooses which identity and command survive.
- **5 and 6.** Display estimated positions after loss of contact. Use scheduled calls or a deliberate transmission with detection risk to regain contact. Strict autonomy follows instructions, limited autonomy permits bounded deviations and broad autonomy allows replanning. The scenario controls player discretion.

## Orders and resources

- **4.1.1.** Support sequential and overlapping weapons handling. Track removal, loading and return to storage. Ordnance exposed in the hangar can increase secondary damage.
- **4.1.2 and 4.1.3.** Prefer shortest preparation time, allow manual selection and preserve each aircraft's state. The scenario defines which operations are interruptible.
- **4.1.4 to 4.1.6.** Allow minimum strength and maximum waiting time. Distinguish expired from executed orders. Support absolute time, time since receipt and event plus offset.
- **4.1.7 and 4.7.** Disengagement is a separate operation with duration, risk and success criteria. Extra reorganization costs default to off in Midway.
- **7.1 and 7.2.** The proposed US hierarchy starts Enterprise and Hornet in TF 16 and Yorktown in TF 17. Nagumo's force groups CarDiv 1 (Akagi, Kaga), CarDiv 2 (Soryu, Hiryu) and CruDiv 8 (Tone, Chikuma). Hierarchy is scenario-defined across families. Current historical labels do not establish this operational structure.
- **7.3 to 7.5.** Keep administrative parent, operational membership and current mission independent. Provide a recipient selector and post-mission instructions, including follow-on missions. Apply contingency choices within granted autonomy.
- **7.6.1 and 7.6.2.** Observation time and independent corroboration can improve reports. Repeating one source need not do so. Define success criteria per mission and scenario. An uncertain result is distinct from success and failure.
- **7.7 to 7.9.** Preserve individual positions, tactical dispositions and a separate formation reference. Physical arrival can precede effective tactical organization. Adding historical ships should not require special-case UI.

## Continuity of command

- **7.10, 7.11.1 and 7.11.2.** Midway favors mission continuity. Assistance to damaged units follows autonomy and available orders. Select the highest eligible transmitting member by Library category. Use abstract communications initially, with detection risk. Representation, command and transmission are different roles.
- **7.12 and 7.13.** Keep commander and command platform distinct. Follow the scenario succession chain or the highest capable category. Midway starts with confirmed incapacity. Silence alone does not remove command. A provisional successor is optional.
- **7.14 and 7.15.** A historical TF may retain one ship. A player TF or wave with one permanent survivor dissolves. Temporary detachments preserve administrative identity. Retain the incumbent until a legitimate cause for replacement.
- **7.16 to 7.18.** Start Midway from a single editable historical setup. No random displacement or mode picker. Respect the current scenario zones and allow restoration of one's own starts. Deploy privately and simultaneously. Revoke readiness until both confirm.
- **7.19 to 7.21.** Planning and execution are separate. Give predictive warnings. Block only physical or rules impossibilities. Insufficient fuel for a guaranteed return alone must not forbid a one-way mission.
- **7.22 and 7.23.** Separate vehicle loss from crew survival, search, rescue and recovery. Missing-person confirmation remains reference only.
- **7.24 and 7.25.** Initial movement, condition, readiness and partially completed operations can be configured per instance.

## Intelligence and communications

- **7.26 and 7.27.** Separate prior intelligence by side from live detection. Allow orders against estimates and uncertainty areas. Update plans only on received information.
- **7.28 and 7.29.** Suggest possible matches without exposing hidden truth. Let the player reverse a link. Contacts progress through observed, estimated, stale and archived states by family and scenario.
- **7.30 to 7.32.** Separate observation, transmission and receipt times. Reconstruct chronology, rate each characteristic independently, show conflicts and use negative reports without assuming an area stays clear.
- **7.33 to 7.35.** Deferred features include survivor intelligence, tolerance windows for missed communications and acknowledgements. Possible acknowledgement modes are none, immediate, when possible and next communication. The last is the proposed Midway default if enabled.
- **7.36.** Midway initially accepts valid orders immediately. Simulated transmission delays or failures remain future options.

## Collective missions and recovery

See the [open decisions](DECISIONS.md) for proposed applications of these rules. Only confirmed decisions belong in this digest.

- **[AG lifetime](AIR-WAVES.md#formation-lifetime) · Approved.** The scenario defines the allowed modes and default. Midway defaults to temporary AGs that dissolve at the final withdrawal waypoint or, without one, at the original rendezvous. A standing AG can retain its identity across missions where the scenario permits it.
- **7.37 to 7.39.** Assign individual functions in a collective mission. Enable simultaneous, independent, staggered or conditional coordination by scenario. Midway favors simultaneous action. Required, optional, alternative and minimum-strength functions are deferred.
- **Escort allocation under 7.37.** In [AG](AIR-WAVES.md), the player assigns functions in one draft opened from multi-select. COMBAT will distribute eligible escorts automatically across interceptions. See [the design review](COMBAT.md#automatic-escort-allocation) for the proposed tie rules and the current first-eligible behavior.
- **7.40 to 7.42.** Allow concentrated, distributed, category-based, manual and autonomous targeting. Midway defaults to category. Support contact, side, category and individual identification thresholds. Require enemy identification and the ordered class when applicable. Use an ordered fallback list, initially restricted to the original category.
- **7.43 and 7.44.** Break equal priority by higher identification confidence, then shorter estimated distance, then replayable seeded selection. Reassess targets only when permitted by commitment and execution phase.
- **7.45 and 7.46.** Options include waiting, regrouping, independent withdrawal, another assigned function or the next mission. Midway favors regrouping for joint withdrawal. Present members leave at the planned time. Earlier departure is possible when all expected members are confirmed. Respect any additional wait limit and fuel constraints.
- **7.47 and 7.48.** Permit ordered alternate bases with automatic recovery by default. Assess landing priority per aircraft while allowing player intervention.
- **7.49 to 7.51.** Use simplified facility capacity. Automate deck operations and prioritize landings by default. Manual priority applies only to selected units and returns to automatic management. Do not require individual elevator, hangar or staff management.

[Return to the master](README.md) · M42-E01 · Master 5.6.7 (working copy) · 25 December 2026
