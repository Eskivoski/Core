# Next work and short briefs

**Recommended sequence.** Run SOLO, PARTIDA and ACCESIBLE in parallel without changing the game. Use CIERRE after the run. Prioritize a reproducible blocker over new functionality. The remaining items are proposals for assignment. They do not authorize a deployment.

## Copy one brief

- **SOLO.** Complete all four human-versus-computer runs in [the mode matrix](MODES.md). Keep demo and AI results separate for each side. Verify opponent decisions, return, result and replay. Do not change the lab.
- **PARITY.** [Delivered after 5.4.1](AIR-OPERATIONS.md#which-version-am-i-testing). Exercise eligible solo controls during SOLO and record the single-ship US demo case.
- **Air rendezvous.** Complete [rule 1 within existing wave navigation](AIR-OPERATIONS.md#which-waypoint-does-what). Preserve the confirmed appointment through delays. Test a capable partial wave, escorts alone, fuel-limited waiting, abort, pause, re-entry and replay. Keep withdrawal timing separate.
- **PARTIDA.** Guide [the human test](PLAYTEST.md). Check the baseline and record both perspectives. Do not change versions or infer human results from a script.
- **ACCESIBLE.** Check actual mobile and screen-reader access to selection, waypoints, cancellation, focus, recovery and replay. Distinguish physical checks from emulation.
- **CIERRE.** Review the records for each mode and both perspectives against the tested build. Deliver a decision, reproduction steps and the smallest regression check for each blocker.
- **AIRE.** Reuse the existing visual grouping algorithm in `interface/web/interface.js` and remove the naval-only limitation only where appropriate in `game.js`. Distinguish a circular count from an O·3 wave badge. Keep density, visibility, exclusive membership and the 45% default. Test all nine levels, crossings, selection, both seats, mobile and replay. Do not change orders or operational membership.
- **DESPLIEGUE.** Check rule 7.16 and restore only the acting side's starting positions from the scenario while deployment is editable. Preserve the rival's privacy and readiness. Check cancellation, both votes, reconnect and blocked edits after the start. Do not add a historical-mode selector.
- **CARTA.** Keep the operational grid. Add the approved optional historical inset, initially closed and configurable by scenario. Document provenance, permitted use, orientation and calibration first. Check 50 nautical miles on desktop and mobile. Do not implement a map constructor in Core.
- **TIEMPO.** Identify an authoritative mission deadline before changing the display. Keep the lower right empty without one. Check mm:ss against game time through pause, speed change, new orders, re-entry and replay. Availability, service, launch, estimated arrival and session expiry cannot stand in for mission completion.
- **MAPA.** Test the optional aircraft counter mode with the naval surface finish and each aircraft's own palette. Verify layers, contrast and selection. Keep the current air icons in Midway and the separate panel design.
- **PARTES.** Compare current base-only eligibility with rules 4.1 through 4.3.2 before proposing airborne redistribution. Include aircraft identity, coordination and persistent part numbering. Start with analysis only.

## Dependencies and holds

The six partially covered historical cards include AGRUPAR and MANDOS, which share one AIRE task. DESPLIEGUE comes from rule 7.16. CARTA source research can proceed separately. Integrate changes to the common map together and test the combined tree.

Wait for the first real constructor export before fixing an interchange contract. Request the original layers, export version, area, settings and expected play effects. Email resend and Battle of Britain remain paused. Do not expand Midway into a carrier-management simulation. Submarines, extra ships and the 385-mile variant are outside this run. Local load samples are insufficient for a commercial concurrency claim.

[Return to the master](README.md) · M42-E01 · Master 5.4.1 · 22 December 2026
