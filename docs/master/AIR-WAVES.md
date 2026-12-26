# AG · Attack Group

[Master 5.6.7 (working copy)](README.md) · Design review · 25 December 2026

**Approved simplification.** Reuse the game's current multi-select. Add one contextual **Attack Group** button to Orders. It opens one private draft with the selected groups already present. The player can review their functions, target, route and withdrawal together and confirm once. There is no second selection screen.

**Scope.** AG creates and manages the order. [COMBAT](COMBAT.md) handles interception, automatic escort distribution and defensive penetration. AG can proceed with the installed combat rules while those decisions are reviewed. Assigning a fighter to escort duty does not guarantee protection.

**Design studies only.** The [installed game](BASELINE.md) still creates waves through route and attack orders. These mockups show the proposed layout with Library roster counts and an illustrative route already plotted. The times and target report are examples. The percentage beside the carrier is report freshness.

## Entry from existing orders

Use the current map, roster or stack picker and multi-select control. Desktop players may also use Shift. With at least two compatible friendly air groups, offer **Attack Group** where ship selections offer **Create TF**. Keep the existing individual, quick attack and navigation commands. A single group retains its usual actions. Never silently omit a selected group.

[See the contextual button in Orders](images/waves/selection.png). This detail shows the existing selection entering the draft. It is not a new step or a replacement for the complete Orders menu.

| Selection | Contextual behavior |
| --- | --- |
| One independent air group | Retain individual orders. |
| Two or more compatible air groups | **Attack Group** opens the populated draft directly. |
| A confirmed AG | Manage its existing order and membership without creating a duplicate. |
| An AG and another eligible group | Preview a revised collective plan. Recalculate the meeting only on confirmation. |
| Ships only | Retain the current TF commands. |

Zoom and proximity never create an AG. Keep existing stack clicks, member selection and mouse previews intact.

**Name.** The [Yorktown action report](https://www.history.navy.mil/research/archives/digital-exhibits-highlights/action-reports/wwii-battle-of-midway/uss-yorktown-action-report.html) uses *attack group* for aircraft launched on a strike. The existing mockups retain the O·1 wave badge. Keep internal wave identifiers and navigation-only commands intact. A formation label and a circular proximity count convey different information.

**[Open AG decisions](DECISIONS.md#orders-and-membership).** Review AG.3–AG.10 before treating the examples below as settled rules.

## Formation lifetime

**Approved design · Option C.** Each scenario specifies whether it allows temporary AGs (A), standing AGs (B) or both. It sets a default from the allowed modes. Offer the player a choice only when both are available. Midway defaults to **A, temporary**. This decision does not enable standing AGs in Midway.

**Temporary AG.** The group exists for one mission, from confirmation through joint withdrawal. It dissolves automatically at the final withdrawal waypoint or, if none was plotted, at the original rendezvous. Survivors recover independently. Keep the history for reports and replay.

**Standing AG.** Where enabled, the formation retains its identity after recovery and can receive another mission. Membership changes, replacements and loadouts between sorties remain outside the first Midway release.

**Proposed interactions for the Midway default.** The examples below use a temporary AG.

| Player action or event | Proposed result |
| --- | --- |
| Select several groups or click a stack | Change selection only. A quick attack or a shared navigation order retains its existing behavior, including any internal wave reference. Neither creates a player-declared AG. |
| Choose **Attack Group** | Open the private plan with the selection already filled in. Require at least two eligible groups at confirmation and at least one group able to attack the chosen target. Two groups from the same base qualify. Escorts are optional. |
| Cancel, lose a member or lose the target report before confirmation | Cancel restores selection. A failed submission preserves the draft and explains the conflict. In either case keep every previous order, assignment and number. |
| Confirm a valid plan | Allocate one stable AG identity for that side. Replace the included orders together. Membership starts now. Aircraft still occupy their actual positions until they meet. An aircraft may serve only one active AG at a time. |
| Receive a separate order in flight | Preview the detachment. On confirmation, release only the affected member and recalculate speed. A temporary absence at the meeting preserves the AG. Rule 7.14 dissolves a player formation with only one permanent survivor. [AG.9](DECISIONS.md#orders-and-membership) asks which individual order survives. |
| Add another group or combine formations | Preview the revised mission. Apply [rules 4.6.1–4.6.3](RULES.md#meetings-command-and-reorganization) for joining and identity. A new meeting replaces the old one only when the player confirms a revised meeting plan. |
| Recall the AG or finish the strike | Keep the group together during withdrawal. Release members at the last withdrawal point, or at the original meeting if none was plotted. Each then recovers independently. Retire the AG when all members have left or been lost. Keep the record for replay. |

## AG.2 · Names and numbering

**Approved.** Apply the [common rule for all families](RULES.md#formation-names-and-numbers). AG is the planning shorthand in this document. The scenario supplies each side's designation. Localize the action, for example *Grupo de ataque* in Spanish. Use the side's short form and stable number in the square badge. Keep the circular stack count separate. A legacy wave number alone cannot prove the player created an AG.

| Midway side | Historical wording | Illustrative game badge |
| --- | --- | --- |
| United States | [Attack Group](https://www.history.navy.mil/research/archives/digital-exhibits-highlights/action-reports/wwii-battle-of-midway/uss-yorktown-action-report.html) | AG 1 |
| Japan | [攻撃隊 (Kōgekitai)](https://www.jacar.go.jp/exhibition/modernjapan/p15.html) | KT 1 |

These sources support the wording. AG and KT are illustrative game abbreviations pending historical verification. Changing the interface language preserves the side's designation and number.

**Yorktown example.** Select Wildcats, Dauntlesses and Devastators. A quick strike can already attach the fighters as escorts. Choosing **Attack Group** instead lets the player review those functions, set meeting M, turn P, a reported carrier and withdrawal R. Confirm once. A late Devastator group cannot move M's appointment. The Dauntlesses can continue with the Wildcats. The returning groups separate at R. Without R they separate at M. This case also works with a single carrier in the US demo.

**First release boundary.** Use the existing [air orders](AIR-OPERATIONS.md#which-waypoint-does-what) and the [approved rules](RULES.md#collective-missions-and-recovery). A fixed meeting time does not guarantee simultaneous weapon release. Keep precise strike synchronization, persistent formations across sorties and new combat probabilities outside the proposed first release. Do not copy the prototype's forced pause or two-base minimum.

## One planning panel

**Desktop.** Keep the chart visible. In the right panel, show the selected groups with their 46 px counters, base, section, strength and suggested function. The player can change eligible functions or exclude a group from the draft. The target, escort and strike totals, meeting, approach and withdrawal stay in the same panel. There is one **Confirm plan** action.

![Attack Group opens with four groups from two carriers, the objective, functions and route in one panel.](images/waves/roles.png)

**Mobile.** Use the same draft in a bottom sheet. **Expand map** collapses the sheet to the group summary. **Show panel** restores every change. Neither action submits orders. Keep the action row reachable on short screens, allow long rosters to scroll and preserve keyboard focus when reopening.

| Expanded sheet with default return | Chart expanded after adding withdrawal point R |
| --- | --- |
| ![Four Japanese air groups and the common route in a single sheet.](images/waves/mobile.png) | ![The map expands while the group name and draft count stay accessible.](images/waves/mobile-route.png) |

**Functions.** Suggest roles using the active scenario, the actual aircraft and the target. An eligible fighter receives escort duty. A Val can dive bomb. A grounded strike Kate prepares a torpedo for a naval target or bombs for Midway. If the objective changes, show revised proposed loads before confirmation. Never rearm a flying aircraft through a UI change.

| Japan, demo · attack Midway | US, two players · attack a reported carrier |
| --- | --- |
| ![Twelve Zeros escort twelve Vals and fourteen Kates carrying bombs.](images/waves/demo.png) | ![Thirteen Wildcats escort twelve Dauntlesses and twelve Devastators.](images/waves/us.png) |

**Route.** Plot the rendezvous and any approach turns on the chart. Confirmation fixes the meeting time. Later times are estimates. Groups that depart together cruise at the slowest participating speed. The draft must warn about a risky return while retaining the option to proceed. Preserve physical limits and permissions.

**Withdrawal.** Without a withdrawal point, return together to the meeting, then separate for recovery at each base. With an explicit route, separate at the final withdrawal point. [See the same desktop draft with point R](images/waves/route.png). Preserve the different meaning of the first turn in older plotted strikes.

**Cancel or confirm.** Cancel returns to the original selection and leaves orders and numbering untouched. On confirmation, validate the entire draft again on the server. If a member becomes unavailable or the report expires, keep the draft and identify what changed. Never submit a smaller wave without consent. Allocate the next number for that side and formation type only on successful creation. Opening the panel cannot pause a two-player game.

## Exceptions the player needs to see

| Situation | Proposed behavior |
| --- | --- |
| Two fighter groups alone | [Block a strike](images/waves/blocked.png). Keep eligible navigation, patrol and escort orders available. |
| Strike groups without fighters | [Warn and permit](images/waves/unescorted.png). No escort is guaranteed. |
| Wrong load for the target | [Explain the conflict](images/waves/load.png). A grounded Kate can revise its plan. A flying Kate keeps its load. |
| One late bomber, other attackers present | Keep the confirmed time. Depart with the capable groups present. |
| Only escorts at the meeting | If attackers are required, wait within fuel limits, then return. |
| An individual receives a different order | Show the detachment before committing. Recompute the remaining formation, including speed. A new collective order creates a new meeting plan. |
| Scout, split section or aircraft already fighting | Resolve the specific instance and current state. Preserve its identity. Explain ineligibility without silently substituting a similar aircraft or splitting one automatically. |
| No known mission deadline | Leave the timer blank. The rendezvous time is a different field. |

## Audit and implementation boundaries

| Existing behavior at Core 8ae41e0b4 | Work to schedule after review |
| --- | --- |
| [TF selection](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/interface/web/game.js#L326-L345) distinguishes creation, joining and commands. | Reuse selection, plotting and cancellation. Keep review in the same draft. Preserve the separate naval command contract. |
| [Air orders](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L982-L1078) can accept a subset. A collective navigation route creates a meeting. Its fighters have navigation orders. A strike associates fighters through an escort reference. | Validate participants and functions atomically. Preserve distinct strike and escort references. A common route alone must not grant escort protection. |
| [Attack via waypoints](AIR-OPERATIONS.md#which-waypoint-does-what) starts at an approach turn. Existing strikes can have no approach points. | Store the rendezvous separately from the approach and withdrawal. Never reinterpret the first turn in an old save. |
| [Operational groups](../../tests/g01-operational-groups.test.cjs) can track strike membership separately from escorts. | Show attached fighters in the plan without counting them twice. Preserve the existing map hover, click, replay and private view contracts. |

**Scope by scenario.** Only Midway is served in the lab. Demo and full rosters differ. The US demo can form an air wave from Yorktown despite having only one eligible carrier. Land-based aircraft can participate when qualified. Do not require two departure bases. Use [Library roles](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/units/roles.json), [Midway overrides](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/roles.json), load, target and actual command capabilities together. The reconnaissance Kate shares an aircraft name with the strike Kate. Its primary role alone cannot establish attack eligibility.

The [British pilot](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/battle-of-britain-1940/README.md) has one counter per side. The other British drafts and desert chart assets lack a playable scenario manifest in this Library revision. Keep them out of scope. Future scenarios must explicitly support collective air orders and supply relevant functions. A scenario without aircraft should expose no air command.

**Evidence from the existing game.** In an isolated checkout with Library c0cb02653, 48 existing checks passed without skips across the six suites below. Another 42 local engine order probes covered both sides in demo, AI and PvP. For each combination, try navigation, direct and plotted strikes, a missing naval report, fighters alone and an unescorted strike. Add an attack on Midway for Japan or an island-based US strike. These checks cover existing orders only. The examples above are design studies. Human acceptance remains open.

- [TF controls](../../tests/midway-task-force-waypoints.test.cjs), [air stacks](../../tests/midway-air-map-groups.test.cjs) and [operational groups](../../tests/g01-operational-groups.test.cjs)
- [Meetings](../../tests/midway-air-rendezvous.test.cjs), [combat and loads](../../tests/midway-v17-missions.test.cjs) and [waypoint controls](../../tests/midway-waypoint-chart.test.cjs)

## AG work plan

1. Bind the contextual command to the [existing selection](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/interface/web/game.js#L3261-L3289) and the [Orders panel](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/interface/web/game.js#L1196-L1217). Define the scenario capability, private draft, eligible functions and atomic confirmation.
2. Reuse meeting, route, target, escort assignment, withdrawal and existing combat behavior. Preserve current quick orders, naval TF commands, identifiers and replay. Keep the selected wave distinct from a proximity stack.
3. Test both sides in demo, AI and PvP. Include single and multiple bases, airborne and grounded groups, scouts, split members, delayed takeoff, contact expiry, detachment, regrouping, cancellation, recovery and replay. Verify touch, keyboard and visibility for both seats. A failed submission cannot modify any group.
4. Accept AG against the current resolver. Run a joint integration check when [COMBAT](COMBAT.md) is available. Do not block AG on a new allocation formula.

Keep role minimums under rule 7.39, pilot management and changes to computer strategy outside this pass. [Task briefs](NEXT.md#ag-and-combat) are for later authorization.
