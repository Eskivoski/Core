# Midway 1942 · Edition 2 preparation

See the [phase 10 paired installer and service checks](INSTALLED.md) for the installed-service candidate. The earlier external catalog remains laboratory-only.

Phase 1 preserved the Edition 1 reference. The development candidate now contains Edition 2 rules. Use the [phase 9 package and rollback record](LAB.md) for a reproducible dual-edition rehearsal. The earlier single-checkout instructions below describe the initial pilot. No production deployment or data migration has taken place.

## Source recovery

[Release record](baseline.json) captures the [documented installation](../master/BASELINE.md), including the definition, archive and runtime manifest digests. The SHA values below are authoritative if a branch moves. Use fresh checkouts at those commits for source recovery.

| Repository | Archived Edition 1 source | Edition 2 work |
| --- | --- | --- |
| Core | [a24709122](https://github.com/Eskivoski/Core/tree/a247091225a0a91a981eae2221b6936add09048a) | [edition/m42-e02](https://github.com/Eskivoski/Core/tree/edition/m42-e02) |
| Library | [c0cb02653](https://github.com/Eskivoski/Library/tree/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | [edition/m42-e02](https://github.com/Eskivoski/Library/tree/edition/m42-e02) |
| Website | [e1cbfe687](https://github.com/Eskivoski/Website/tree/e1cbfe687b015c8551eced4cfb84e36603c8b890) | [edition/m42-e02](https://github.com/Eskivoski/Website/tree/edition/m42-e02) |

All three archive branches are named `archive/m42-e01-5.6.4`. Keep them stationary. Core development includes the later documentation handover #159. Source references do not contain the deployed zip or private state. Before rollout, the operator must confirm the retained package against the recorded digest, inventory the active definitions and rehearse a private restore following [installation guidance](../l06-midway-install.md). Never commit accounts, room files, invitation databases or credentials.

## Isolated pilot

Use separate sibling checkouts of Core, Library and Website at the development branches. Keep a second Library checkout named Library-E01 at the archived SHA. Use a clean PowerShell session with Node 24, from the development Core root. The following creates local pilot identities and a fresh private save directory. Keep this directory for restart checks. Run only on a development machine.

```powershell
$pilot = Join-Path $env:TEMP ('m42-e02-' + [guid]::NewGuid().ToString('N'))
node scripts/create-pilot-access.cjs $pilot
if ($LASTEXITCODE -ne 0) { throw 'Pilot setup failed' }
$env:MIDWAY_ACCESS_FILE = Join-Path $pilot 'access.json'
$env:DATA_DIR = Join-Path $pilot 'saves'
$env:MIDWAY_PILOT_LOGIN = '1'
$env:MIDWAY_PILOT_ORGANIZATION = '1'
$env:MIDWAY_PILOT_GROUPING = '1'
$env:HOST = '127.0.0.1'
$env:PORT = '18082'
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node server/server.cjs
```

Use [local pilot accounts](../../server/README.md) in separate profiles. Do not reuse laboratory access files. Before changing rules, create synthetic standard and organized rooms in separate pilot runs with organization disabled and enabled respectively. Retain the matching settings for each recovery run. Record seat, clock, orders, task forces, split groups and replay outcome before and after restart.

## Compatibility gate

The [catalog](../../server/scenario-catalog.cjs) rejects duplicate fingerprints. Both branches currently have the same definition. Start with one Library only. Once the new definition is distinct, use the following in the same pilot session after stopping the local process. The catalog paths are absolute and private.

```powershell
$env:SCENARIO_CATALOG_FILE = Join-Path $pilot 'catalog.json'
$entry = @{ id = 'midway-1942'; launchBase = './'; libraryDir = $env:LIBRARY_DIR; previousLibraries = @((Resolve-Path ../Library-E01).Path) }
ConvertTo-Json -InputObject @($entry) -Depth 4 | Set-Content -LiteralPath $env:SCENARIO_CATALOG_FILE -Encoding utf8NoBOM
node server/server.cjs
```

Use PowerShell 7 for the catalog example. Preserve other required historical definitions in any real installation. In the pilot, verify old rooms keep scenario 4 and rules 3 while new rooms use the proposed 5/4 pair. Reverse the roots and reopen both editions before accepting rollback. Verify reconnection, private views, mutual pause, fixed PvP speed and replay continuity.

**Release blocker:** [the packaged service](../../server/midway-service.cjs) rejects SCENARIO_CATALOG_FILE and pilot flags. Identify the actual launch path and implement a supported versioned package or a separate legacy service with correct room routing before switching new games. A working development catalog does not establish production compatibility.

## Human acceptance remains open

Keep the installed E01 build fixed for the [five human runs](../master/PLAYTEST.md). The [mode matrix](../master/MODES.md) controls expected behavior. Track evidence below using aliases only.

| Run | Status | Evidence needed |
| --- | --- | --- |
| Demo US | Pending | Yorktown navigation, fighter split, end and replay |
| Demo Japan | Pending | Akagi and Kaga task force, fighter split, end and replay |
| Full AI US | Pending | Task force, 13 to 9 + 4 split, recovery and replay |
| Full AI Japan | Pending | Task force, 12 to 8 + 4 split, recovery and replay |
| PvP on separate networks | Pending | Two human seats, invitation, chat, mutual pause and resume, reconnect, consistent final result |

Record build, side, device, viewport, time zone, game minute, expected and actual behavior, recovery and reviewer decision. Include physical phone and desktop checks. Automated checks cannot close these rows. Treat the known historical IC 004 discrepancy separately. Resolve loss of control, incorrect seat assignment, leakage, divergent results or failed recovery before feature work.
