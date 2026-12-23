# Next work and short briefs

**Human acceptance is open.** Use the [installed revision](BASELINE.md) for all five runs. Keep it fixed while two people are playing. Record blockers before adding features.

## Completed in the lab

Midway now uses icons for ships and aircraft at every zoom level. The panel and member picker retain cards. Test the distinction between proximity counts and formation badges in [human acceptance](PLAYTEST.md). The [release history](HISTORY.md) covers earlier work on setup, rendezvous, the inset and stable part numbers.

M06 and P02 were test corrections. The historical scenario and the current definition have distinct map hashes and flight timelines. No new combat or fuel rules were introduced.

## Copy one brief

- **SOLO.** Complete all four human-versus-computer runs in [the mode matrix](MODES.md). Keep demo and AI results separate for each side. Verify opponent decisions, return, result and replay. Do not change the lab.
- **PARTIDA.** Guide [the human test](PLAYTEST.md). Check the baseline and record both perspectives. Do not change versions or infer human results from a script.
- **ACCESIBLE.** Check actual mobile and screen-reader access to selection, waypoints, cancellation, focus, recovery and replay. Distinguish physical checks from emulation.
- **CIERRE.** Review the records for each mode and both perspectives against the tested build. Deliver a decision, reproduction steps and the smallest regression check for each blocker.
## Decisions before further development

- **TIEMPO.** Which orders have a binding mission end, and what happens when it expires? Keep the slot empty until the engine supplies that time. Readiness, fuel, a meeting, estimated arrival and session expiry cannot stand in for mission completion.
- **PARTES.** Before allowing changes in flight, settle per-aircraft identity, rendezvous constraints, radio coordination and compatibility. Test the existing at-base numbering as part of acceptance.

## Later work and open decisions

After human feedback, consider coordinated attack timing under 7.37–7.38 and withdrawal departures under 7.45–7.46. Avoid imposing automatic pauses, a fixed five-minute wait or a two-base minimum.

Three choices still need a decision. Should a landed aircraft reset to cruise? Should a carrier count physical aircraft separately from organization slots and simultaneous preparation? Would a Japanese reserve improve play? A Yorktown test retained 65 aircraft while two splits took occupancy from six to eight groups. In 20 opening seeds the earlier baseline AI sent 149 aircraft against Midway and the prototype sent 72. These observations do not establish which balance is better.

## Dependencies and holds

The inset is a schematic. A replacement chart needs documented provenance, rights and calibration. Keep the operational grid independent of any illustration.

Wait for the first real constructor export before fixing an interchange contract. Request the original layers, export version, area, settings and expected play effects. Email resend and Battle of Britain remain paused. Do not expand Midway into a carrier-management simulation. Submarines, extra ships and the 385-mile variant are outside this run. Local load samples are insufficient for a commercial concurrency claim.

[Return to the master](README.md) · M42-E01 · Master 5.7 · 23 December 2026
