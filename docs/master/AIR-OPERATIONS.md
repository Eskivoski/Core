# Midway air operations and map scale

[Master 5.6.6 (working copy)](README.md) · Edition 1 · scenario 4, rules 3

See [Attack Group](AIR-WAVES.md) for the proposed coordinated strike, per-group functions and future escort allocation. The table below describes the installed commands.

## Which version am I testing?

The [current baseline](BASELINE.md) includes [solo organization](https://github.com/Eskivoski/Core/pull/135), [air orders](https://github.com/Eskivoski/Core/pull/136) and [fixed meetings](https://github.com/Eskivoski/Core/pull/139). Verify the runtime tag before comparing two games.

## Which waypoint does what?

| Order | First point | What happens next |
| --- | --- | --- |
| Navigation wave | Rendezvous | The first waypoint sets a fixed appointment. Estimates can change. Groups that depart together cruise at the slowest participating speed. |
| Direct strike | No plotted point | The group heads toward Midway or an eligible naval report. Fighters can escort the wave. |
| Attack via waypoints | First turn on the approach | Each attacker follows its remaining legs and then pursues the designated objective. The turns impose no scheduled wait or common impact time. |
| Withdrawal | First withdrawal leg if supplied | Eligible groups and escorts can withdraw together. A navigation wave can fall back to its original meeting point. |

**Rule 1 in navigation waves.** Confirmation fixes the meeting time. A delayed departure or closed deck can change an estimate. The original appointment survives pause, recovery and replay. A revised order can create a new appointment. A route alone does not require bombers.

At the appointment, the groups present use their known task. A capable group can leave on time. Escorts that need an attacker can wait while fuel allows, then return. See the [regression cases](../../tests/midway-air-rendezvous.test.cjs). A meeting time is separate from mission completion, attack timing and withdrawal.

The [v05 prototype](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/Midway-Escala-385mn-y-Operaciones-Aeronavales-v05.html#L2783-L2970) combines departure slots, readiness, transit and fuel forecasts. Reuse those inputs for 7.37–7.38. Its automatic role assignment, two-base minimum, fixed wait increment and forced decision pause are prototype choices. A negative return margin calls for a warning under 7.19–7.21. Enforce physical limits during execution. Preserve mutual pause consent in PvP.

## Player controls in this release

- **Attack via waypoints.** Select the attacking groups and any escorts, choose the order, select an eligible target, plot 1–32 points and confirm. Use Undo or Back before submitting. Read the estimate for the approach and final leg. A torpedo group starts its low attack run after the last turn. Retargeting the wave replaces the approach with a direct order. An explicit withdrawal replaces the outgoing legs. Existing contact and fuel rules still apply.
- **Kate load.** Once ordinary carrier routes unlock, plot a route without a target for a grounded strike Kate. Choose the bombs or torpedo confirmation. Bombs permit a later strike on Midway. Torpedoes permit a compatible naval attack. The choice belongs to the Kate alone in a mixed selection. In flight, a new course preserves the load. A targeted launch still chooses weapons for its objective. Older orders without a choice retain the torpedo default for untargeted routes. This implements one part of weapons planning. Handling times, stock returns and deck hazards remain separate.
- **Urgent reports.** Locate an owned sunk ship, a destroyed friendly airfield or the recorded departure position for a canceled launch. The time and position refer to the report. Live airborne alerts can still locate a current friendly flight. Private reports, orders and loads stay on the owning side during play.

For automated checks see [mission cases](../../tests/midway-v17-missions.test.cjs) and [browser and server cases](../../tests/midway-waypoint-chart.test.cjs). Test the same actions from each eligible mode, with an opponent present where applicable. Verify pending orders and partially flown routes after re-entry. Compare the completed replay with the actual orders. Do not mix builds during a live game. Keep new-order saves with a runtime that understands the fields.

## What changes at 385 by 280 nautical miles?

**Retain 275 by 200 for Edition 1.** Increasing both dimensions by 40% adds 96% more area. At an equal map fit, each nautical mile occupies about 29% less screen space before margins. The operational effect depends on what moves. The following controlled trials used isolated copies of the [map](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/map.json) and deployment with the PARITY engine, identical aircraft performance and no live saves.

| Trial | Midway coordinates | Akagi Val 1 ETA in minutes | Return fuel margin in equivalent minutes | Japanese Val and Kate groups with negative margin |
| --- | --- | ---: | ---: | ---: |
| Edition 1 | 137.5, 100 | 68.00 | +38.10 | 0 of 13 |
| Change dimensions only | 137.5, 100 | 68.00 | +38.10 | 0 of 13 |
| Also center the anchor and fixed airfield | 192.5, 140 | 68.00 | +38.10 | 0 of 13 |
| Also multiply radial setup distances by 1.4 | 192.5, 140 | 92.80 | −16.46 | 12 of 13 |

For each row, start the full Japanese side without a computer opponent. Run `flightEstimate` for direct attacks on Midway from the initial positions. For the last row change zone radii from 65–115 to 91–161, scale ship start and demo ranges and the opening search range. These are forecasts with the current fuel reserve. They do not measure losses or victory odds.

These 385-mile trials used an earlier computer placement algorithm. The largest trial put computer-controlled demo ships outside the sectors. Core #138 now uses historical starts. Repeat the trials against that implementation before considering a larger map.

Even the first dimension edit changed the definition hash. A larger board warrants a separate version with old-definition recovery, calibration of chart and search overlays, zoom and touch checks, and tests of AI, reserves, returns and replay. First compare a centered extension at unchanged ranges. Then vary separation alone. Keep the v05 changes to 16 aircraft profiles, fuel units, eight additional SBDs, carrier occupancy and Japanese reserves out of that comparison. Group slots, aircraft carried and simultaneous preparations measure different things. Automatic reversion to cruise after landing also remains a separate choice.

[Return to the master](README.md)
