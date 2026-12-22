# V13 · Midway recovery across waves 11 and 12

**Block a full rollback to wave 11 when operational grouping is required.**
It can reopen the tested organization rooms and keep earlier wave maps
through a write. It cannot validate those maps, show the groups or record
new membership. Returning to wave 12 leaves gaps in the replay. Both
versions need organization enabled to restore a 2/2 room.

## Recovery matrix

The two numbers are the save and history versions. Every valid sample uses
`midway-1942` version 1 and `aeronaval.midway` rules version 1. Grouping
(G01) is optional within 2/2. Neither version number identifies its presence.

| Stopped copy | Target | What the rehearsal recovered | Decision |
| --- | --- | --- | --- |
| 1/1 from either wave | Other wave with pilots off, then original. Finished copies also tested with pilots on. | Both seats, vote, fresh orders and all 421 frames. No organization or grouping appeared. | Ordinary play can resume after the checks below. |
| 2/2 without group evidence | 11 or 12 with organization | Both private views and the complete split, transfer and reunion history. Enabling G01 can show a current group. Earlier frames stay ungrouped. | Accept for organization. Preserve the historical gap. |
| 2/2 with valid group evidence | 12 with both switches on | Own live groups only. Finished replay projects both sides from the evidence in each frame. | Use for full recovery of recorded groups. |
| Same | 12 with organization on and G01 off | Existing evidence survives and is still validated. Groups disappear from the responses. New decisions lack wave maps. | Block if grouping matters, especially before allowing writes. |
| Same | 11 with organization on | Play and allocation history survive. The finished JSON contains `activeWaves: {}` for mapped frames because the old server serializes the unknown Map. No membership is projected. Existing maps survive new orders. New frames lack them. | Block for full fidelity. Only consider reduced play after independent validation on 12 and explicit acceptance of the gap. |
| 2/2 with or without maps | Either wave with organization off | Both seats lose the listing and get 409 on direct access, including finished rooms. G01 alone cannot restore them. | Block. Restore the organization reader. |
| Incomplete map in one 2/2 frame | 12 with G01 on or off, versus 11 with organization | Both 12 configurations reject it. Wave 11 admits both seats despite the defect. | Block on both. Recover an intact checkpoint and validate on 12. |
| 1/1 with an unknown definition hash or unsupported history marker | 11 and 12 | Both detect the incompatibility. No fallback to a matching scenario name. | Block until the exact content and reader are available. |

For a rejected copy, the real reader fails and the server omits the room
from My Games. Each authorized seat receives `409 incompatible_room` on
entry, state, replay and order requests. An unrelated account gets 404 on
state and replay. The binary survives byte for byte, including after stop.
Those bytes alone give neither player a usable room.

## What changes during the same minute

The three 2/2 runs use the same commands and a Japanese group that remains
together throughout the four samples at minute 7. Read by frame index.
The columns below show whether each writer recorded the group's membership.

| Index | US decision and effective assignment | 11, then 12 without G01, then 11 | 12 with G01 off, on, off | 12 with G01, then 11, then 12 with G01 |
| --- | --- | --- | --- | --- |
| 8 | Regular sample, 13 at Yorktown | No | No | Yes |
| 9 | Split into 7 and 6 at Yorktown | No | No | Yes |
| 10 | Redistribute to 6 and 7 at Yorktown | No | Yes | No |
| 11 | Request Hornet for the child, both still at Yorktown | No | No | Yes |

The server restarts between decisions. The first two samples use the
first writer. The middle writer handles redistribution. The last writer
handles the transfer request. A retry of the original split has no second
effect. On return to 12, frame 10 in the last column still lacks the group
even though both adjacent frames show it. Never fill gaps from coordinates,
live views or another sample at the same time.

In the observed runs the child reached Hornet at minute 21. The parent
stayed at Yorktown through a restart. Only then did the player transfer
the parent. After service the other writer merged it into the child at
minute 60. The surviving ID retained 13 aircraft, Yorktown origin and
Hornet assignment without a part number. The second VF-3 deployment
remained independent. Each run ended at minute 420 with 427 frames.

## Run locally

Use Node 24, Playwright and Chrome. Use a private writable scratch directory
outside all source trees. These tests execute code from a **trusted** old
Core export. Verify both complete source inventories independently first.
The test checks the old server entry hash with LF endings and pins the
resolved definition in both processes.

| Input | Tested source |
| --- | --- |
| Previous Core | `125dc5ac01ee017995cba18ae0ee7663130bd7ec` |
| Wave 12 Core with V13 tests | `d5da1e710911717f15e159202684b5a21d317597` adds only the V13 tests and guide to `7e8e7d288d0dc42138759fc2e53e11df6ae74244` |
| Shared Library | `00ed36102d7815570edfbf25724b50d47bd74ef4`, reviewed Midway-only subset with the units catalog |
| Definition SHA-256 | `b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de` |

Run these commands from the **wave 12 checkout with V13 tests** listed above.
This historical comparison checks the exact My Games response from those
two releases. Later versions include additional seat and pause information.
Use [T06H](t06h-midway-organization.md) for current organization recovery.
Adjust the example paths and set `NODE_PATH` if Playwright is installed
outside Node's module search path.

```powershell
$env:TMP = $env:TEMP = $env:TMPDIR = (Resolve-Path ../scratch).Path
$env:V13_PREVIOUS_CORE = (Resolve-Path ../wave11/Core).Path
$env:LIBRARY_DIR = $env:M04_LIBRARY_DIR = (Resolve-Path ../midway-only/Library).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
node --test --test-concurrency=1 tests/v13-midway.cjs
if ($LASTEXITCODE) { throw "Midway recovery rehearsal failed" }
```

Expect seven passing tests. The [suite](../tests/v13-midway.cjs) uses
[disposable rooms](../tests/v13-rooms.cjs) on dynamic loopback ports,
local email verification and the developer fixture with no payment
connections. Each boot uses a fresh binary copy and a copy of the closed
SQLite database from the only invitation. The private test identities and
session key stay fixed. The host signs in again. The test checks the
sponsored guest, unchanged database and one invitation used.

The writer stops before advancing time with its own engine, sampling and
atomic save functions. This skips wall-clock scheduling. Orders go through
HTTP. Reentry compares both seat views, including revisions and intelligence.
Presence may change, epochs must change and the suite checks grouping
separately. Old epochs cannot authorize new orders. Replay is denied until
completion. Then both accounts can retrieve the full history. The tests
compare all frames, reports, audit entries and projected counters, checking
the optional group fields separately. The [Chrome check](../tests/v13-perspectives.cjs)
uses the US seat on 11 and the Japanese seat on 12. It switches perspectives
in both clients at eight indices around the decisions, landing and reunion.

## Before accepting a rollback

1. Stop the sole writer and inventory every room independently of the
   listing. Preserve the exact source revisions, settings, bindings,
   grants, key and closed invitation database together. Keep the latest
   complete checkpoint offline.
2. On separate copies, check the actual destination reader and the
   wave 12 reader. Confirm reentry, privacy, quota, new commands and the
   required replay detail. Stop on any mismatch or unexplained omission.
3. For a return forward, preserve the latest accepted progress. Test a new
   stopped copy with the full reader before resuming. Never overwrite newer
   rooms with the older checkpoint or merge independent histories.

This is a local Midway regression and a decision guide. It installs no
rollback guard. It does not validate Website, production storage, concurrent
writers or a deployment. [V02](v02-compatibility.md) covers earlier formats,
[T06H](t06h-midway-organization.md) covers command validation,
[G01](g01-operational-groups.md) defines membership,
[V11](v11-pilot-saves.md) covers offline inspection and
[V12](v06-rollback.md) covers the separate release rehearsal.
