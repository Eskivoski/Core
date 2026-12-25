# M42-E02 phase 8 — local acceptance record

**Release status: pending.** No production rooms, account data, active catalog or release package changed.

## Inputs

- Core phase 7 74f3006a649678f8ee14d94ffa13f7dff027a33b plus this change.
- E01 Library c0cb026538b1a98df7b2f97f14c5c42c451cce0c, scenario 4/3, definition e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279.
- E02 Library f3cd04536f70993f6fdbce2bf36b532dbc0d6a0d, scenario 5/4, definition 05b47d1c5059c42a3fa93cc8c4bf6150ed12390839a848dab39a89937f9d6dbd.
- Website ad18665b485df9b73fead972cb418866eb82bb37 plus the phase 8 saved-label check.
- Windows, Node 26.13.1, Playwright 1.66.1, local Chrome. All saves and HTTP seats were generated in isolation.

## Reproduction

Run in Core with adjacent E01, Library and Website checkouts. Set CHROME_BIN to a local Chrome executable and make Playwright available to Node. The separate E01 template prevents unrelated synthetic scenario IDs from inheriting rules 4.

```powershell
$env:MIDWAY_E01_DIR = (Resolve-Path ../E01).Path
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node --test --test-isolation=none tests/midway-edition.test.cjs tests/v02-midway-recovery.test.cjs tests/midway-contact-memory.test.cjs tests/midway-chart.test.cjs tests/midway-map-zoom.test.cjs tests/midway-e02.test.cjs
$env:LIBRARY_DIR = $env:MIDWAY_E01_DIR
node --test --test-isolation=none tests/midway-edition.test.cjs tests/v02-midway-recovery.test.cjs tests/midway-contact-memory.test.cjs tests/midway-chart.test.cjs tests/midway-map-zoom.test.cjs tests/midway-v17-flight.test.cjs tests/midway-v17-missions.test.cjs
node --test --test-isolation=none ../Website/tests/scenario-routes.test.mjs
node scripts/midway-edition-sample.cjs ../E01 ../Library
node scripts/measure-midway-latency.cjs --library ../E01 --profile smoke
node scripts/measure-midway-latency.cjs --library ../Library --profile smoke
```

## Results

The E02 selection passed 28/28, E01 passed 40/40 and Website passed 10/10 with no skips. Some cases run under both definitions. These are selected suites, not a full repository run.

- Standard and organized generated rooms resumed under both catalog directions. Their next 80 steps matched uninterrupted state. A scheduled wave survived recovery with one resolution. A separate two-seat HTTP exercise checked invitation, readiness, private views, retry and restart.
- Tested proceed, wait, cancel, timeout, lost target and a route without enough return fuel. The forecast rejects the unsafe route. Incomplete waves used a closed Kaga deck.
- Tested five translated labels and planner strings, radar and contact expiry, zoom and replay at widths 320, 390 and 1440. Fixed an overlap by reserving the full anchored naval contact face before placing movable counters. Adjusted test positions for the larger chart and western PBY coverage.
- 24 simulated games completed with a passive opposing seat. No sampled carrier exceeded its aircraft limit. See Library's Midway README for paired results. The full Japanese AI lost all three E02 runs against the passive seat. Investigate before promotion.

### Local latency sample

One smoke run per definition, seed 1642, one background room. Combined save and replay window, times in milliseconds. There were five order observations per edition and nine E01 versus ten E02 state observations.

| Metric | E01 | E02 |
|---|---:|---:|
| Order median / p95 | 5.28 / 137.61 | 10.76 / 113.72 |
| State median / p95 | 4.15 / 153.02 | 5.37 / 136.28 |
| Mean state bytes | 30371 | 30418 |

Higher median order latency warrants repeated, alternating standard runs on an idle host. The five-point p95 is the maximum. No throughput or capacity conclusion follows from this sample.

## Remaining release gates

- Recover archived E01 fixtures through final results and rehearse packaged activation and rollback with both editions. Current checks switch local catalog order only.
- Conduct four human solo games across both modes and sides. Run real PvP on separate networks with a physical phone and computer, then exchange host and side. Check chat, session renewal, pause consent, reconnect before and after confirmation, and identical end results.
- Check audible detection, keyboard and touch workflows in all languages on devices. Inspect repeated load measurements and isolate the balance changes with active opposition. Keep release blocked on lost saves, duplicate commands, hidden information exposure, unilateral pause, mismatched results or changed rules.
