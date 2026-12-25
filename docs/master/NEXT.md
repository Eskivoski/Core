# Next work and short briefs

**Human acceptance is open.** Use the [installed revision](BASELINE.md) for all five runs. Keep it fixed while two people are playing. Record blockers before adding features.

## Next human checks

**Playtesters.** Check [group centers, mouse previews, headers and aircraft counters](PLAYTEST.md#interface-checks) on desktop. On a physical phone, check touch selection and readability. Record the side, device and viewport width if the clock wraps, a control is hard to reach or a counter is difficult to read. Continue with the four solo runs and the two-person run on separate networks.

## Completed in the lab

[Core #163](GAME.md#group-centers-and-mouse-previews) centers visual stacks and plotted route origins. Mouse previews distinguish group membership from sightings. See [deployment checks](BASELINE.md#last-deployed-checks).

[Core #156](GAME.md#compact-headers) and [Core #158](GAME.md#off-map-counters) introduced the compact controls and smooth aircraft faces together.

[Core #155](GAME.md#off-map-counters) sets panel, picker and dialog counters to 46 px across the shared interfaces. Midway is the only scenario served in the lab.

[Core #153 and Library #36](BASELINE.md#deployed-contact-changes) passed the deployment checks. Check the [contact examples](GAME.md#enemy-contacts) in the next human games. Track the historical IC 004 discrepancy independently.

Core #152 fixed ship counters at 46 px and aircraft icons at 20 px.

REUNIÓN fixed navigation appointments. DESPLIEGUE restored historical starts. [Core #150](GAME.md#naval-deployment-and-stacks) permits overlapping ships until play begins. AIRE added aircraft clusters and separate wave badges. CARTA supplied the inset. [Core #148](GAME.md#hidden-map-controls) hides its button and nine others. Right-drag measurement remains available. MAPA added the optional map counter finish. PARTES fixed numbering after reunions at base. See [the release history](HISTORY.md).

M06 and P02 were test corrections. The historical scenario and the current definition have distinct map hashes and flight timelines. No new combat or fuel rules were introduced.

## Copy one brief

- **SOLO.** Complete all four human-versus-computer runs in [the mode matrix](MODES.md). Keep demo and AI results separate for each side. Verify opponent decisions, return, result and replay. Do not change the lab.
- **PARTIDA.** Guide [the human test](PLAYTEST.md). Check the baseline and record both perspectives. Do not change versions or infer human results from a script.
- **ACCESIBLE.** Check actual mobile and screen-reader access to selection, waypoints, cancellation, focus, recovery and replay. Record barriers when ship placement requires dragging or distance measurement requires a mouse.
- **CIERRE.** Review the records for each mode and both perspectives against the tested build. Deliver a decision, reproduction steps and the smallest regression check for each blocker.
## AG and COMBAT

The two tasks have separate acceptance criteria. AG can use the current combat engine. COMBAT can reproduce its reference cases with existing orders. Review the two together after both are available. These briefs are for later use.

**AG.** Read [Attack Group](AIR-WAVES.md), [current orders](AIR-OPERATIONS.md#which-waypoint-does-what) and the [baseline](BASELINE.md). Reuse multi-select and add one contextual Attack Group button. Open a single populated panel for functions, target, common route and withdrawal. Confirm atomically. Preserve previous orders on cancel or failure. Test the six mode and side combinations, old saves and replay. Leave combat resolution unchanged. Work locally without deployment.

**COMBAT.** Read [the combat audit](COMBAT.md) and [baseline](BASELINE.md). Reproduce the two simultaneous interception cases with mirrored inputs. Compare timing, angles, altitude, speed, escort availability, anti-aircraft fire and saturation. Report the evidence and proposed rules before any balance changes. Keep AG controls unchanged. Work locally without deployment.

## Decisions before further development

- **TIEMPO.** Which orders have a binding mission end, and what happens when it expires? Keep the slot empty until the engine supplies that time. Readiness, fuel, a meeting, estimated arrival and session expiry cannot stand in for mission completion.
- **PARTES.** Before allowing changes in flight, settle per-aircraft identity, rendezvous constraints, radio coordination and compatibility. Test the existing at-base numbering as part of acceptance.

## Later work and open decisions

After human feedback, consider coordinated attack timing under 7.37–7.38 and withdrawal departures under 7.45–7.46. Avoid imposing automatic pauses, a fixed five-minute wait or a two-base minimum.

Three choices still need a decision. Should a landed aircraft reset to cruise? Should a carrier count physical aircraft separately from organization slots and simultaneous preparation? Would a Japanese reserve improve play? A Yorktown test retained 65 aircraft while two splits took occupancy from six to eight groups. In 20 opening seeds the earlier baseline AI sent 149 aircraft against Midway and the prototype sent 72. These observations do not establish which balance is better.

## Dependencies and holds

The hidden inset is a schematic. A replacement chart needs documented provenance, rights and calibration. Keep the operational grid independent of any illustration.

Wait for the first real constructor export before fixing an interchange contract. Request the original layers, export version, area, settings and expected play effects. Email resend and Battle of Britain remain paused. Do not expand Midway into a carrier-management simulation. Submarines, extra ships and the 385-mile variant are outside this run. Local load samples are insufficient for a commercial concurrency claim.

[Return to the master](README.md) · M42-E01 · Master 5.6.7 (working copy) · 25 December 2026
