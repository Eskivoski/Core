# Attack Group and COMBAT decision register

[Master 5.6.7 · working copy](README.md) · M42-E01 · Review before implementation

**[Review with a partner](DISCUSSION.md).** Use the prompts, play situations and response table to compare independent proposals.

Start with **AG.3**. The eight AG questions concern the player's orders. The six COMBAT questions concern the resolver and evidence. These are decision references, separate from the [AG1–AG4 development briefs](NEXT.md#ag-and-combat). All fourteen are **open**. Recommendations are proposals. Approval of a rule does not schedule implementation.

## Already settled

- [AG.1](AIR-WAVES.md#formation-lifetime) lets the scenario define lifetime. Midway defaults to one mission through joint withdrawal.
- [AG.2](RULES.md#formation-names-and-numbers) sets historical names by side and scenario for all families including TFs. Numbers are never reused in a side's sequence for that formation type. Verify historical abbreviations separately.
- [One planning panel](AIR-WAVES.md#one-planning-panel) starts from existing multi-select. Only the player declares an AG. Keep quick orders, stack selection and naval orders available. A visual stack never constitutes a formation.
- [Meeting and withdrawal](RULES.md#meetings-command-and-reorganization) keep the first confirmed appointment, cruise together at the slowest participating speed and release at the last withdrawal point or the original meeting. Insufficient fuel for a guaranteed return warrants a warning. A confirmed impossibility blocks execution.
- [Automatic escort distribution](COMBAT.md#automatic-escort-allocation) is approved. The current resolver takes the first eligible escort. That difference matters when testing the proposals below.

**Installed baseline.** [Current orders](AIR-OPERATIONS.md#which-waypoint-does-what) already cover navigation meetings and strikes with escorts separately. A plotted strike starts with a turn. An AG plan would bind meeting, approach, target and withdrawal in one order. Existing screenshots illustrate the proposal. [Release evidence](BASELINE.md) tracks deployed behavior.

## Orders and membership

### AG.3 · Which aircraft can form a group together?

- **A.** Only groups ready on the ground or deck.
- **B.** Only groups in the same operating state.
- **C.** Any compatible combination.
- **D.** Let the scenario choose.

**Recommendation.** D, with C for Midway. Account for preparation and transit. Keep each aircraft’s fuel and weapons. Show the prior mission being replaced. A group in combat must disengage before joining. Warn about a risky return.

**Check.** A Zero on patrol can meet a Val on deck and a Kate still rearming. The plan includes the Kate’s preparation time. A later delay cannot move the confirmed appointment.

### AG.4 · What counts as two eligible groups?

- **A.** Require two different parent squadrons.
- **B.** Count independently commanded sections, including two parts of one squadron.
- **C.** Let the scenario choose.

**Recommendation.** C, with B for Midway. Require two distinct available group IDs, at least one capable attacker and no duplicated aircraft. Allow one base. Do not split a squadron automatically. An escort remains optional.

**Check.** Two already separated sections of the same dive-bomber squadron qualify. Selecting the parent and one of its sections cannot count the same aircraft twice.

### AG.5 · How much must the player assign manually?

- **A.** Review every function on every order.
- **B.** Suggest compatible functions and let the player change them.
- **C.** Require explicit choices only when several roles are possible.

**Recommendation.** B. Use Library capabilities, scenario overrides, current load and objective. Explain incompatible selections and let the player correct them in the same draft. Never remove a member silently.

**Check.** A grounded strike Kate may switch from bombs to torpedoes for a ship. A Kate already in flight cannot change its load. A reconnaissance variant needs its own eligibility check.

### AG.6 · What if the report expires while planning?

- **A.** Require a fresh eligible report.
- **B.** Offer an explicit switch to an estimated position if the scenario supports that order.
- **C.** Always continue to the last position.

**Recommendation.** B. Keep every draft change and require confirmation of the new objective. Until the engine supports that order, use A. Keep previous orders intact on failure. Never reveal the actual ship position.

**Check.** A carrier report expires before submission. The player can pick another report or search the last known area if allowed. The game must never silently track the carrier.

### AG.7 · What does simultaneous mean in the first release?

- **A.** Depart together after the meeting and show estimated arrivals.
- **B.** Schedule weapon release against a shared time.
- **C.** Allow both when supported.

**Recommendation.** A initially. Preserve Midway’s preference for simultaneous action under 7.38. Measure arrival spread before adding a second timing control. The first point is the meeting for an AG. Keep the first approach turn intact in old strike orders.

**Check.** Dive-bombers and torpedo aircraft leave together. Different final approaches may separate their releases. Show estimates and avoid promising a common impact time.

### AG.8 · What should a late flight do after the group leaves?

- **A.** Return to base.
- **B.** Attempt to rejoin using the known plan, then follow a fallback.
- **C.** Let the scenario and authorized player choose.

**Recommendation.** C, with B then return in Midway. Use known positions and orders, physical reach and authorized communications. Do not reveal the formation’s live position or authorize an independent strike by default.

**Check.** A delayed Kate can intercept the planned route if feasible. If it cannot, it returns under its instructions. The rest of the formation keeps its appointment.

### AG.9 · What order survives when only one group remains?

- **A.** End its mission when the AG dissolves.
- **B.** Retain the feasible mission as an individual order.
- **C.** Use the mission contingency if supplied and otherwise B.

**Recommendation.** C. Apply 7.14 to a permanent single survivor. Dissolve the player formation and retire its number. A temporary absence at the meeting does not establish a permanent loss. Keep the task only if still possible.

**Check.** If the escort is lost, the surviving bomber group can continue individually. If only fighters remain and bombing is impossible, follow the abort plan. At a meeting they may still wait for delayed attackers.

### AG.10 · How should the return meeting be timed?

- **A.** Calculate a departure time from the plan and display it.
- **B.** Require manual timing.
- **C.** Calculate it and offer an override when the scenario permits.

**Recommendation.** C. Preserve 7.45–7.46. Leave early when all expected members are confirmed, otherwise respect the planned time, wait limits and fuel. Do not impose a universal wait or a forced pause. Keep regrouping separate from the final release point.

**Check.** A damaged group needs to leave early for fuel. The others follow their withdrawal plan. They separate at the final return waypoint, or at the original meeting when there is no return route.

## Interception and defensive penetration

Use the [combat audit](COMBAT.md) for reproduction steps. Compare mirrored sides, reversed input order, fixed seeds and old saves. Run these checks independently of the AG panel. Decisions COMBAT.3–6 need evidence before tuning or publishing a rate.

### COMBAT.1 · Which threats should escorts cover first?

- **A.** Use the first eligible escort found.
- **B.** Select the nearest escort per threat.
- **C.** Cover as many distinct threatened elements as possible, then minimize travel and break ties by stable IDs.

**Recommendation.** C. Honor current engagements and existing range, altitude, ammunition and availability rules. Compare both sides and reverse input order. Automatic assignment is already approved. Its priorities are open.

**Check.** Akagi can protect either the Val or the Kate. Kaga can reach only the Val. Assign Kaga to the Val and Akagi to the Kate. Reordering the list should leave both protected.

### COMBAT.2 · How many engagements can one element sustain?

- **A.** One active fight per element.
- **B.** Allow several engagements against one element.
- **C.** Vary capacity by scenario or strength.

**Recommendation.** A for the first comparison. Keep one escort element per interception and one active interception per escort. Test a new attack after disengagement. Evaluate B or C only if the present limit distorts outcomes.

**Check.** Two Wildcat elements reach one Val element together. The current model opens one fight. Compare that with two separate Val elements and with a second attack arriving later.

### COMBAT.3 · Should defensive fire be shared across attacks?

- **A.** Keep current per-element resolution.
- **B.** Give each defender a shared firing capacity.
- **C.** Vary it by scenario and weapon.

**Recommendation.** Measure A before changing it. Compare the same aircraft approaching together, in sequence, from one bearing and from several. Consider B or C only with evidence of a balance problem.

**Check.** Compare 24 attackers in one formation with two groups of 12. Hold geometry, load and aircraft type constant. Determine whether splitting alone changes losses or weapon releases.

### COMBAT.4 · Should speed change the loss calculation?

- **A.** Keep its effect on reach and interception geometry.
- **B.** Add an exposure-time adjustment.
- **C.** Apply a direct speed bonus.

**Recommendation.** Measure A first. Compare relative speed, closing angle and altitude with matched aircraft and fixed random seeds. Evaluate B only if the current geometry misses a material effect. Avoid counting the same advantage twice.

**Check.** A faster attacker may already pass before the patrol closes. Distinguish fewer interceptions from fewer losses after contact. The current 82% protection cap is unrelated to a chance of penetration.

### COMBAT.5 · What does defensive penetration measure?

- **A.** Aircraft reaching the target.
- **B.** Attackers releasing weapons divided by attackers committed at the start of the approach.
- **C.** Aircraft scoring hits.

**Recommendation.** B as a retrospective measure. Exclude escorts. Count each attacker once per pass. Include aborted or diverted attackers in the original denominator and report them separately. Combine passes by totals. Leave the rate blank with no committed attackers.

**Check.** Of 12 committed bombers, nine release and two hit. Penetration is 75%. Hits and recovery are separate outcomes. No future attack is assigned a 75% success chance.

### COMBAT.6 · Where should the player see the result?

- **A.** Internal test reports only.
- **B.** A post-action report based on what the side knows.
- **C.** A prediction in the order panel.

**Recommendation.** Start with A. Consider B after validating the measure and intelligence limits. Avoid C until there is a tested prediction model. Never disclose hidden enemy strength through a statistic.

**Check.** A player knows that nine aircraft released weapons, but the enemy losses are unconfirmed. Keep the enemy result uncertain. The existing percentage on a naval contact still indicates report freshness.

## Other open items in the master

Keep these [separate decisions](NEXT.md#decisions-before-further-development) outside the AG approval. They do not have to block the order panel.

| Item | Choice still open | Suggested next step |
| --- | --- | --- |
| TIEMPO | Which orders have binding deadlines and what happens on expiry? | Keep the timer empty without a real deadline. Do not substitute the meeting time. |
| PARTES | Which identity, communication and meeting checks permit transfers between sections in flight? | Keep existing sections selectable. Verify conservation of each aircraft before allowing redistribution. |
| Recovery | Reset to cruise after landing or keep the last setting? | Compare two consecutive sorties with identical orders. |
| Carrier capacity | Count aircraft, organization slots and simultaneous preparations separately? | Compare the same physical aircraft before and after splitting. Avoid adding deck micromanagement. |
| Japanese reserve | Change the AI opening reserve or preserve the current policy? | Compare paired openings and human feedback before changing balance. |

**Deferred scope.** Standing formations across sorties, advanced role minimums and new AI strategy remain outside this first AG pass. Consult [dependencies and holds](NEXT.md#dependencies-and-holds) for the chart, new scenario material and unrelated work.

## How to record a decision

Record the reference, chosen option, Midway default if applicable, and exceptions. For example, “AG.3 D, default C in Midway” illustrates the format only. Move the decision into the relevant rule and update the [task brief](NEXT.md#ag-and-combat) when approved. Keep design status separate from deployment evidence.
