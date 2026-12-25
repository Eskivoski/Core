# Attack Group

[Master 5.6.6 (working copy)](README.md) · Design review · 25 December 2026

**Approved direction.** The player assigns functions to participating air groups. Core distributes available escorts automatically when interceptions occur. The player does not have to pair fighters with individual bombers.

**Label confirmed.** Use **Attack Group** for both the entry button and the planning panel. The layout, validation messages, unified route and allocation policy remain proposals. None of the following screens are in the [installed release](BASELINE.md). They use scenario roster counts, illustrative times and a schematic chart. The target report is fictional. Its percentage shows freshness.

## What the player would do

### 1. Select the groups

Use the existing multi-select control in play. With two or more eligible friendly groups, offer **Attack Group** in the same command area as **Create TF** for ships. Open a private draft. Keep previous orders in force until confirmation. A single air group keeps its normal commands. A mixed ship and air selection must never silently discard units.

![Desktop selection of two Zero groups, a Val group and a Kate group with Attack Group in the command area.](images/waves/selection.png)

**Name.** The [Yorktown action report](https://www.history.navy.mil/research/archives/digital-exhibits-highlights/action-reports/wwii-battle-of-midway/uss-yorktown-action-report.html) uses *attack group* for aircraft launched on a strike. Keep the existing O·1 badge and internal wave identifiers. The badge identifies an order independently of the circular proximity count. Keep navigation-only commands available.

### 2. Choose the target and review each role

The right panel shows the aircraft, parent base, section where applicable, available strength and a function selector. Seed valid functions from the effective scenario data. A fighter can escort. A Val can dive bomb. A grounded strike Kate prepares a torpedo for a naval target or bombs for Midway. Show incompatible choices with a reason before submitting. Excluding a row removes it from the draft only. A change to the target must display any revised proposed loads before confirmation.

![Desktop roles for 52 aircraft from two carriers. The 26 fighters cover 26 strike aircraft.](images/waves/roles.png)

On a phone, keep the map above the order sheet. Allow the sheet to collapse for plotting, preserve the draft and keep confirmation accessible. The mockups show the expanded sheet. Keep 46 px panel counters and the existing icon and stack rules on the chart.

| Japan, demo · attack Midway | US, two players · attack a reported carrier |
| --- | --- |
| ![Akagi groups in demo. Twelve Zeros escort twelve Vals and fourteen Kates carrying bombs.](images/waves/demo.png) | ![Yorktown groups. Thirteen Wildcats escort twelve Dauntlesses and twelve Devastators.](images/waves/us.png) |

### 3. Review the route and confirm once

For the proposed coordinated strike, plot a rendezvous, optional approach turns and an eligible objective. Keep the existing quick attack and navigation commands available. Mark the meeting as fixed on confirmation and later times as estimates. Show the planned load and warn about a negative return margin. Allow the player to proceed with a risky return. Block a physically impossible or unauthorized order.

![Two departure points converge at point 1. The solid approach passes point 2 and the dashed return splits at R.](images/waves/route.png)

With explicit withdrawal points, separate at the last one. Otherwise return together to the original meeting point, then recover at the respective bases. The mobile example below has no explicit withdrawal point. This is the intended combined order. The current direct and plotted strikes do not acquire a scheduled meeting automatically.

| Full game against AI · roles | Same draft · default withdrawal |
| --- | --- |
| ![Expanded mobile sheet for four Akagi and Kaga groups.](images/waves/mobile.png) | ![Mobile route review with the rendezvous as the default withdrawal point.](images/waves/mobile-route.png) |

Back and cancel must leave existing orders and numbering untouched. On confirmation, validate the entire draft again on the server. If a member becomes unavailable or the report expires, keep the draft and identify what changed. Do not send a smaller wave without consent. Allocate the side's wave number once on acceptance. Do not pause a two-player game just because one player opened the panel.

### Exceptions the player needs to see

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

## Automatic escort allocation

**Current behavior.** A fighter intercepts a specific flight element. The [combat resolver](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L1745-L1787) takes the first eligible escort it finds. It checks assignment, availability, ammunition, altitude and a distance of at most 8 nautical miles from the target in this build. An engaged or returning escort is unavailable. The defender, escort and interceptor can all take losses. A map stack contributes no combat strength.

**Proposed policy for review.** Keep engagements already in progress. For simultaneous new threats, consider eligible pairs together. Cover as many distinct threatened elements as possible, then prefer shorter distances and stable element IDs for ties. Keep one escort element per interception and one active interception per escort element. Retain the existing combat and ammunition calculations. No automatic subdivision, teleportation, disclosure of unseen attackers or change to anti-aircraft fire.

| Example at the same instant | Expected assignment under this proposal |
| --- | --- |
| Val and Kate threatened. Akagi's fighters can reach either. Kaga's fighters can reach only the Val. | Kaga covers the Val. Akagi covers the Kate. Iteration order must not leave the Kate exposed. |
| The Kaga escort is already engaged and Akagi is nearer the Val | Akagi covers the Val. The Kate remains exposed. The rest of the wave continues. |
| Both escorts are out of range, out of ammunition or at the wrong altitude | No intervention. Being in the same wave gives no automatic protection. |

The coverage and tie rules still need design approval. The approved decision concerns automatic distribution. Reuse an escort only once it becomes eligible again. Keep information for both seats and the replay subject to the existing visibility rules.

## Multiple attacks and defensive penetration

**Audit of the deployed rules.** A group can face several interceptions against different flight elements. Each individual element can participate in only one active engagement at a time. A later engagement remains possible if the units are eligible. The [simulation loop](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L2680-L2697) advances flights sequentially.

| Stage | What the engine currently does |
| --- | --- |
| Reach the target | [Intercept geometry](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L2057-L2091) uses position, target motion and interceptor speed. A group can pass before the patrol closes. Fuel, altitude and ammunition constrain participation. |
| Resolve the interception | [Air combat](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L1628-L1698) uses numbers, combat ratings, defense, available cover, elapsed combat time and a random roll. The 82% cap limits the reduction in expected defender losses. It is not a breakthrough probability. Relative speed does not directly multiply this loss roll. |
| Pass anti-aircraft fire | [Cruiser fire](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L2534-L2551) can reduce approaching US strike strength. [Terminal fire and hits](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L1820-L1848) resolve per element, with separate target and nearby cruiser terms. Survivors then roll for hits. There is no shared saturation budget for simultaneous attacks and no direct speed term in those rolls. |

**Reproduced ordering issue.** In an isolated full-roster test, put the Val and Kate elements 8 nautical miles apart at the same level. Place Akagi's Zero escort between them and Kaga's 4 miles beyond the Val, away from the Kate. Assign one Wildcat group to each attacker. With Akagi first in the flight collection, only the Val received cover. Reversing the two escort entries with identical starting positions and orders covered both. Sending both Wildcat groups against the same element started one engagement. Repeat with mirrored sides before accepting a fix. Preserve this case as a regression test when implementing escort allocation.

**Analysis before tuning.** Compare simultaneous and staggered arrivals, one or several bearings, altitude, speed and closing angle, equal and unequal fighter strength, fuel, ammunition and escorts in or out of position. Hold aircraft counts and loadouts constant. Repeat across fixed seeds, reorder the inputs and compare both sides. Test the island and ship targets separately. Check that splitting an identical force does not create an unintended advantage from per-element rolls.

**Proposed measure for review.** For each attack pass, count committed strike aircraft once at the start of the approach. Divide those that release weapons by that count. Exclude escorts and count aborted or diverted attackers separately in the breakdown. For a combined result, sum aircraft counts across passes before dividing. Show no rate when the denominator is zero. Keep hit rate and return rate separate. First measure the effect already produced by interception geometry. Do not assign another speed bonus or a fixed probability without evidence. Neither the metric nor a new combat rule has been approved.

## Audit and implementation boundaries

| Existing behavior at Core 8ae41e0b4 | Work to schedule after review |
| --- | --- |
| [TF selection](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/interface/web/game.js#L326-L345) distinguishes creation, joining and commands. | Reuse the selection, plotting, review and cancellation pattern. Preserve the separate naval command contract. |
| [Air orders](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/engine/modules/aeronaval/midway-engine.js#L982-L1078) can accept a subset. A collective navigation route creates a meeting. Its fighters have navigation orders. A strike associates fighters through an escort reference. | Validate participants and functions atomically. Preserve distinct strike and escort references. A common route alone must not grant escort protection. |
| [Attack via waypoints](AIR-OPERATIONS.md#which-waypoint-does-what) starts at an approach turn. Existing strikes can have no approach points. | Store the rendezvous separately from the approach and withdrawal. Never reinterpret the first turn in an old save. |
| [Operational groups](../../tests/g01-operational-groups.test.cjs) can track strike membership separately from escorts. | Show attached fighters in the plan without counting them twice. Preserve the existing map hover, click, replay and private view contracts. |

**Scope by scenario.** Only Midway is served in the lab. Demo and full rosters differ. The US demo can form an air wave from Yorktown despite having only one eligible carrier. Land-based aircraft can participate when qualified. Do not require two departure bases. Use [Library roles](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/units/roles.json), [Midway overrides](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/roles.json), load, target and actual command capabilities together. The reconnaissance Kate shares an aircraft name with the strike Kate. Its primary role alone cannot establish attack eligibility.

The [British pilot](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/battle-of-britain-1940/README.md) has one counter per side. The other British drafts and desert chart assets lack a playable scenario manifest in this Library revision. Keep them out of scope. Future scenarios must explicitly support collective air orders and supply relevant functions. A scenario without aircraft should expose no air command.

**Evidence.** In an isolated checkout with Library c0cb02653, 48 existing checks passed without skips across the six suites below. Another 42 local engine order probes covered both sides in demo, AI and PvP. For each combination, try navigation, direct and plotted strikes, a missing naval report, fighters alone and an unescorted strike. Add an attack on Midway for Japan or an island-based US strike. These checks cover existing orders only. The examples above are design studies. Human acceptance remains open.

- [TF controls](../../tests/midway-task-force-waypoints.test.cjs), [air stacks](../../tests/midway-air-map-groups.test.cjs) and [operational groups](../../tests/g01-operational-groups.test.cjs)
- [Meetings](../../tests/midway-air-rendezvous.test.cjs), [combat and loads](../../tests/midway-v17-missions.test.cjs) and [waypoint controls](../../tests/midway-waypoint-chart.test.cjs)

## Later work in order

1. **WAVE-CONTRACT.** Define the scenario capability, eligible function list, private draft, atomic submission and compatible save and replay fields. Verify both sides and stale state. Keep legacy orders unchanged.
2. **WAVE-UI and WAVE-ESCORT.** After the contract, the responsive panel and deterministic combat allocation can proceed in parallel. Cover keyboard, touch, translated labels, exclusion, simultaneous threats and input-order independence. Keep the combat pairing policy behind design approval.
3. **WAVE-CHECK.** Test the combined changes in all six mode and side combinations. Include one or two bases, airborne and grounded groups, scout variants, split members, target expiry, combat, delayed launches, withdrawal, re-entry and replay. Verify no information leaks between players. Preserve the current quick orders and naval TF behavior.

Keep rule 7.39, pilot management, manual interception pairing and changes to the computer's strategy outside this first pass. Do not start implementation from this design record alone.
