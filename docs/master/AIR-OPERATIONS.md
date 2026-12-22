# Midway air operations and map scale

Working supplement to [Master 5.4.1](README.md) · Edition 1 · scenario 4, rules 3

## Which version am I testing?

The [5.4.1 release](https://github.com/Eskivoski/Core/tree/master-v5.4.1/docs/master) records the earlier lab package. [WAYPOINTS #133](https://github.com/Eskivoski/Core/pull/133) was already part of it. [PARITY #135](https://github.com/Eskivoski/Core/pull/135) subsequently enabled organization for human seats in full AI and signed-in demo games with the remote switches enabled. Eligibility still applies. US demo has one eligible ship. It cannot form a two-ship TF. Human acceptance remains open across modes.

The subsequent lab check identified [Core afe73e2dd](https://github.com/Eskivoski/Core/commit/afe73e2dd2ce29d02e10bc57201417ea18aa1bda), [Website 735d05606](https://github.com/Eskivoski/Website/commit/735d0560640770e65344f2485d6ce1457d789a31) and [Library 099726daf](https://github.com/Eskivoski/Library/commit/099726daf432ab2711349ad88e0a7505c13dc81d). The active process and release manifest identified the package. Public assets alone cannot distinguish the two server revisions.

| Identifier | SHA-256 |
| --- | --- |
| PARITY release manifest | `97726865d7eb011922eabedaae801ae7bccf069be1c47abd55cc4cf24f25fc81` |
| Midway definition | `e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279` |

The changes below are candidates for a later package. A branch, merged PR or unchanged definition checksum alone cannot establish that the laboratory runs them.

## Which waypoint does what?

| Order | First point | What happens next |
| --- | --- | --- |
| Navigation wave, already available | Rendezvous | Groups approach together, can wait while consuming fuel and fly at the slowest member's speed. The forecast may change. |
| Direct strike, already available | No plotted point | The group heads toward Midway or an eligible naval report. Fighters can escort the wave. |
| Attack via waypoints, candidate | First turn on the approach | Each attacker follows its remaining legs and then pursues the designated objective. The turns impose no scheduled wait or common impact time. |
| Withdrawal, already available | First withdrawal leg if supplied | Eligible groups and escorts can withdraw together. A navigation wave can fall back to its original meeting point. |

**The outstanding part of [rule 1](RULES.md#meetings-command-and-reorganization) belongs to rendezvous.** Once confirmed, keep the appointment separate from the latest ETA. A late rearm must leave the agreed time intact. At that time, evaluate what the present groups can do using only their known plan. Depart if capable. If only escorts arrive, wait within fuel limits or abort. A revised order may change the plan. A pause, reconnection or changed estimate must preserve the appointment. Track the withdrawal departure separately under 7.45–7.46.

The [v05 prototype](https://github.com/Eskivoski/Library/blob/099726daf432ab2711349ad88e0a7505c13dc81d/scenarios/midway-1942/Midway-Escala-385mn-y-Operaciones-Aeronavales-v05.html#L2783-L2970) combines departure slots, readiness, transit and fuel forecasts. Reuse those inputs for 7.37–7.38. Its automatic role assignment, two-base minimum, fixed wait increment and forced decision pause are prototype choices. A negative return margin calls for a warning under 7.19–7.21. Enforce physical limits during execution. Preserve mutual pause consent in PvP.

## Candidate player controls

- **Attack via waypoints.** Select the attacking groups and any escorts, choose the order, select an eligible target, plot 1–32 points and confirm. Use Undo or Back before submitting. Read the estimate for the approach and final leg. A torpedo group starts its low attack run after the last turn. Retargeting the wave replaces the approach with a direct order. An explicit withdrawal replaces the outgoing legs. Existing contact and fuel rules still apply.
- **Kate load.** Once ordinary carrier routes unlock, plot a route without a target for a grounded strike Kate. Choose the bombs or torpedo confirmation. Bombs permit a later strike on Midway. Torpedoes permit a compatible naval attack. The choice belongs to the Kate alone in a mixed selection. In flight, a new course preserves the load. A targeted launch still chooses weapons for its objective. Older orders without a choice retain the torpedo default for untargeted routes. This implements one part of weapons planning. Handling times, stock returns and deck hazards remain separate.
- **Urgent reports.** Locate an owned sunk ship, a destroyed friendly airfield or the recorded departure position for a canceled launch. The time and position refer to the report. Live airborne alerts can still locate a current friendly flight. Private reports, orders and loads stay on the owning side during play.

For automated checks see [mission cases](../../tests/midway-v17-missions.test.cjs) and [browser and server cases](../../tests/midway-waypoint-chart.test.cjs). Test the same actions from each eligible mode, with an opponent present where applicable. Verify pending orders and partially flown routes after re-entry. Compare the completed replay with the actual orders. Do not mix builds during a live game. Keep new-order saves with a runtime that understands the fields.

## What changes at 385 by 280 nautical miles?

**Retain 275 by 200 for Edition 1.** Increasing both dimensions by 40% adds 96% more area. At an equal map fit, each nautical mile occupies about 29% less screen space before margins. The operational effect depends on what moves. The following controlled trials used isolated copies of the [map](https://github.com/Eskivoski/Library/blob/099726daf432ab2711349ad88e0a7505c13dc81d/scenarios/midway-1942/map.json) and deployment with the PARITY engine, identical aircraft performance and no live saves.

| Trial | Midway coordinates | Akagi Val 1 ETA in minutes | Return fuel margin in equivalent minutes | Japanese Val and Kate groups with negative margin |
| --- | --- | ---: | ---: | ---: |
| Edition 1 | 137.5, 100 | 68.00 | +38.10 | 0 of 13 |
| Change dimensions only | 137.5, 100 | 68.00 | +38.10 | 0 of 13 |
| Also center the anchor and fixed airfield | 192.5, 140 | 68.00 | +38.10 | 0 of 13 |
| Also multiply radial setup distances by 1.4 | 192.5, 140 | 92.80 | −16.46 | 12 of 13 |

For each row, start the full Japanese side without a computer opponent. Run `flightEstimate` for direct attacks on Midway from the initial positions. For the last row change zone radii from 65–115 to 91–161, scale ship start and demo ranges and the opening search range. These are forecasts with the current fuel reserve. They do not measure losses or victory odds.

Repeat computer deployment with seeds 1–20 for each side in full and demo play. Only the last trial placed computer ships outside the sectors, affecting every demo placement (60 Japanese and 20 US). Full-game placements stayed inside in these samples. [Computer deployment](../../engine/modules/aeronaval/midway-engine.js) uses fixed radii. Updating the scenario alone leaves the computer on its old distances. Compare that separately with the historical start requirement in 7.16.

Even the first dimension edit changed the definition hash. A larger board warrants a separate version with old-definition recovery, calibration of chart and search overlays, zoom and touch checks, and tests of AI, reserves, returns and replay. First compare a centered extension at unchanged ranges. Then vary separation alone. Keep the v05 changes to 16 aircraft profiles, fuel units, eight additional SBDs, carrier occupancy and Japanese reserves out of that comparison. Group slots, aircraft carried and simultaneous preparations measure different things. Automatic reversion to cruise after landing also remains a separate choice.

[Return to the master](README.md)
