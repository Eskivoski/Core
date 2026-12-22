# Next work and short briefs

**Human acceptance is open.** Use the [installed revision](BASELINE.md) for all five runs. Keep it fixed while two people are playing. Record blockers before adding features.

## Local work in parallel

These three assignments start at Core `20d72450c`. They are outside the installed build. Keep worktrees, tests and commits separate. Review the combined changes locally before publishing or deploying anything.

- **REUNIÓN · High effort.** Complete [rule 1](AIR-OPERATIONS.md#which-waypoint-does-what) in navigation waves. Store the confirmed time separately from the estimate. A later delay must leave punctual members on schedule. Use the known mission and present capabilities. Check an escort-only arrival, fuel-limited waiting, abort, changed orders, pause, recovery and replay. A route without a target does not imply a bombing mission. Preserve radio silence and mutual pause consent.
- **DESPLIEGUE · Medium effort.** Apply rule 7.16 to historical starts in AI and demo. Remove unintended random relocation. Allow restoration of the acting side's own starts during editable setup. Check zones, privacy, both votes, re-entry and blocked edits after the start.
- **AIRE · Medium effort.** Extend the 45% visual grouping radius to visible aircraft. Reuse density priority and exclusive membership. Distinguish the circular count from the O·3 wave badge. Keep aircraft above ships. Check selection, both sides, all nine levels, mobile and replay. Visual grouping must leave orders intact.

## Copy one brief

- **SOLO.** Complete all four human-versus-computer runs in [the mode matrix](MODES.md). Keep demo and AI results separate for each side. Verify opponent decisions, return, result and replay. Do not change the lab.
- **PARTIDA.** Guide [the human test](PLAYTEST.md). Check the baseline and record both perspectives. Do not change versions or infer human results from a script.
- **ACCESIBLE.** Check actual mobile and screen-reader access to selection, waypoints, cancellation, focus, recovery and replay. Distinguish physical checks from emulation.
- **CIERRE.** Review the records for each mode and both perspectives against the tested build. Deliver a decision, reproduction steps and the smallest regression check for each blocker.
- **CARTA.** Keep the operational grid. Add the approved optional historical inset, initially closed and configurable by scenario. Document provenance, permitted use, orientation and calibration first. Check 50 nautical miles on desktop and mobile. Do not implement a map constructor in Core.
- **TIEMPO.** Identify an authoritative mission deadline before changing the display. Keep the lower right empty without one. Check mm:ss against game time through pause, speed change, new orders, re-entry and replay. Availability, service, launch, estimated arrival and session expiry cannot stand in for mission completion.
- **MAPA.** Test the optional aircraft counter mode with the naval surface finish and each aircraft's own palette. Verify layers, contrast and selection. Keep the current air icons in Midway and the separate panel design.
- **PARTES.** Compare current base-only eligibility with rules 4.1 through 4.3.2 before proposing airborne redistribution. Include aircraft identity, coordination and persistent part numbering. Start with analysis only.

## Later work and open decisions

Once meeting times are stable, address coordinated departures and attack timing under 7.37–7.38. Handle withdrawal departures separately under 7.45–7.46. Avoid imposing automatic pauses, a fixed five-minute wait or a two-base minimum.

Three choices still need a decision. Should a landed aircraft reset to cruise? Should a carrier count physical aircraft separately from organization slots and simultaneous preparation? Would a Japanese reserve improve play? A Yorktown test retained 65 aircraft while two splits took occupancy from six to eight groups. In 20 opening seeds the current AI sent 149 aircraft against Midway and the prototype sent 72. These observations do not establish which balance is better.

## Dependencies and holds

The six partially covered historical cards include AGRUPAR and MANDOS, which share one AIRE task. DESPLIEGUE comes from rule 7.16. CARTA source research can proceed separately. Integrate changes to the common map together and test the combined tree.

Wait for the first real constructor export before fixing an interchange contract. Request the original layers, export version, area, settings and expected play effects. Email resend and Battle of Britain remain paused. Do not expand Midway into a carrier-management simulation. Submarines, extra ships and the 385-mile variant are outside this run. Local load samples are insufficient for a commercial concurrency claim.

[Return to the master](README.md) · M42-E01 · Master 5.5 · 22 December 2026
