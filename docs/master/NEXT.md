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

Read the [decision register](DECISIONS.md) before assigning work. The proposed defaults remain open unless explicitly approved. The [other pending choices](DECISIONS.md#other-open-items-in-the-master) have separate scopes.

The two tasks have separate acceptance criteria. AG can use the current combat engine. COMBAT can reproduce its reference cases with existing orders. Review the two together after both are available. These briefs are for later use.

**Proposed sequence, on hold.** [Formation lifetime](AIR-WAVES.md#formation-lifetime) and [AG.2 names and numbering](RULES.md#formation-names-and-numbers) are approved. AG.2 is a shared design decision. AG2 below is the panel task. Use the briefs only after authorization. Start AG1 and the COMBAT audit independently. AG2 and AG3 can proceed in parallel once AG1 defines the shared order. Run AG4 on their combined result. All tasks are local, with no deployment.

**AG.2 checks across tasks.** AG1 defines the Library catalog, scenario and side overrides, and persistent sequences per formation type. AG2 renders localized actions and the selected historical designations. AG4 verifies both sides, naval TFs, a missing translation or designation, a language switch, rejected creation, merger, dissolution and save recovery. Creating groups 1–3, dissolving 2 and reloading must yield 4 next.

- **AG1 · Order contract.** Read [formation lifetime](AIR-WAVES.md#formation-lifetime) and [current orders](AIR-OPERATIONS.md#which-waypoint-does-what). Read allowed lifetimes and the default from the scenario. Test Midway's temporary default. Define one validated command for eligible members, functions, objective, meeting, approach and withdrawal. Reuse existing wave references. Test a valid Yorktown plan, a stale report, a double submission and an unavailable member. A rejection must change nothing. Preserve quick orders and old saves.
- **AG2 · Orders panel.** Use the AG1 contract and [desktop and mobile studies](AIR-WAVES.md#one-planning-panel). Reuse multi-select. Add one localized Attack Group action and one private draft. Verify role suggestions, cancellation, errors, keyboard, touch and formation labels. Keep TF, stack clicks and enemy intelligence unchanged.
- **AG3 · Mission execution.** Use the AG1 contract and [meeting rules](RULES.md#meetings-command-and-reorganization). Connect existing rendezvous, attack, escort and withdrawal behavior. Test late attackers, escorts alone, fuel, detachment, joining, recall and release with and without R. Preserve individual aircraft state and existing combat calculations.
- **AG4 · Combined acceptance.** Replay the [Yorktown example](AIR-WAVES.md#formation-lifetime) and its Japanese equivalent on the combined revision. Cover both sides in demo, AI and PvP, one and several bases, old saves, reconnect, replay and privacy. Compare quick orders, declared AGs, stacks and naval TFs. Report automated and human results separately. Record the tested revisions and any blockers.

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
