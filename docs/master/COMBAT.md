# COMBAT · Interception and defensive penetration

[Master 5.6.7 (working copy)](README.md) · Design and audit · 25 December 2026

**Scope.** COMBAT resolves threats after aircraft receive their orders. [AG](AIR-WAVES.md) supplies eligible participants and their assigned functions. COMBAT decides which available escorts respond, how simultaneous engagements share defensive resources and how losses and penetration are measured. Keep these decisions out of the order panel.

**Decision.** Automatic distribution is approved. The pairing algorithm, saturation rules, speed effects and any player-facing percentage still need review. The [lab](BASELINE.md) retains its existing resolver. This document changes no combat behavior.

**[Open COMBAT decisions](DECISIONS.md#interception-and-defensive-penetration).** Review the six choices and examples separately from the AG panel.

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

## Independent work plan

1. Reproduce the ordering case above with existing attacks and fixed inputs, including the opposite side. Compare one target with two and vary arrival times. No AG interface is needed.
2. Agree on engagement capacity, tie rules and the penetration denominator before changing the resolver. Keep allocation deterministic under input reordering, save recovery and replay.
3. Compare the approved rules with the current baseline. Record aircraft committed, intercepted, lost to fighters, lost to anti-aircraft fire, diverted, releasing weapons, hitting and returning. Separate observed results from information a player may see.
4. Once both blocks are ready, replay the same encounters using orders from AG. Check visibility for each seat, single-use escort commitments, old saves and deterministic results. Keep aircraft identity intact.

**Acceptance boundary.** COMBAT can use existing orders for analysis and tests. AG can ship independently under existing combat rules. Neither block authorizes the other. See [the separate task briefs](NEXT.md#ag-and-combat).
