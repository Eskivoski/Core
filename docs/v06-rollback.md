# V06 · Local pilot rollback and recovery

**Decision for these releases** — Once a Battle of Britain room exists,
block a full return to wave 6. Core can start and show a plausible My Games
list while both air players lose access. Keep wave 7 available. A restricted
return can serve Midway and the circuit on a separate copy while air play
is suspended. It requires a verified path back to all three rooms.

This is an isolated rehearsal with disposable data. The checks run in the
test controller. They do not add a deployment guard to the server.

## Reproduce

Use Node 24 and two independently verified source exports. Each needs
`manifest.json` (schema 1, `repositories.<name>.commit`) alongside `Core/`,
`Website/` and `Library/`. Use the V05 export and verification commands
from the reviewed V05 checkout in `docs/v05-pilot-release.md`. Retain the
trusted manifest digests separately and verify both directories before and
after the run. The test executes code from both exports.

| Repository | Wave 6, previous | Wave 7, candidate |
| --- | --- | --- |
| Core | `7b11a51d0d1d8b005d289b8fa7fd3721c43ef9a9` | `1e32482190e807b40f20a97e59e6e9efd043c59e` |
| Website | `4abb15cff5705537bfc53bd14e5bd922f83cec33` | `efa1728231949df006fd959ad082a982ca4023a8` |
| Library | `86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88` | `6ab9810c555171619bfdcbc914edb0526456d0c6` |

Run from the V06 Core checkout. Set `$previous` and `$candidate` to the two
export roots and `$scratch` to an existing private temporary directory
outside repositories and exports. The explicit test is outside the ordinary
`tests/*.test.cjs` suite. Missing inputs fail the command.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
$env:V06_PREVIOUS = (Resolve-Path $previous).Path
$env:V06_CANDIDATE = (Resolve-Path $candidate).Path
node --test --test-concurrency=1 tests/v06-rollback.cjs
if ($LASTEXITCODE) { throw "Rollback rehearsal failed" }
```

V06 checks the six commits and the actual source bytes against expectations
derived from the reviewed Git blobs. For each repository the SHA-256 input
is the concatenation of sorted relative file names (forward slashes), each
followed by NUL, the lowercase hex SHA-256 of its bytes and LF. The same
calculation identifies each private stopped inventory. Only aggregate
digests appear in diagnostics. Runtime hashes vary with random identities,
keys, room IDs and timestamps. The controller discards its temporary files
after the run. Recalculate expectations from independently reviewed Git
objects for a different release pair and repeat the audit.

## Stop and preserve

1. Stop admissions and new orders. Record every room, its family, authorized
   seats, current access restrictions, revisions and last confirmed progress.
   Include files absent from My Games. Keep the two releases, the exact
   catalogs, prior definitions, rosters and runtime switches available.
2. Quiesce the clock and drain completed requests. Stop the sole writer and
   wait for process exit. Treat any unacknowledged command as unsettled.
   Establish its outcome from the recovered revision and history before
   resubmitting anything. After an interruption, preserve all files before
   attempting repair or reopening a store.
3. Inventory the entire stopped data directory, including root Midway
   binaries, `circuit/`, `historical-air/` and
   `profiles-and-invitations.sqlite`. Preserve the private access store,
   both rosters, session key used for seat binding, and sandbox settings
   with the same checkpoint. Keep this material separate from source,
   staged web assets and public logs. Retain any SQLite sidecars or
   temporary files for investigation. This fixture requires a clean closed
   store and blocks unexpected files.
4. Save relative names and per-file hashes independently. Copy into a new
   private directory with no shared files. Recheck completeness and every
   hash against the stopped inventory. Keep the originals and a verified
   full backup offline. Start readers only on additional copies. Startup
   alone can change data, including Midway retention.

## Decide on a copy

| Check | Rehearsal result and decision |
| --- | --- |
| Forward path | Wave 6 created a sponsored PvP Midway room with a split and an active circuit. Wave 7 reopened both, added a second split and turn, then created the historical air room. |
| Interruption | Core stopped with the last byte of a RAF request withheld. Three confirmed orders survived, including a private Luftwaffe choice. Only one resolved round was public. |
| Incomplete copy | A missing room, truncation, missing invitation database, missing key, stale but valid save and stray temporary file each blocked startup of the trial copy. Rebuild from a verified checkpoint. |
| Full return | On a disposable complete copy, wave 6 omitted the air room and returned 404 on reads and writes for both seats. Its bytes survived. Reject a full switch. |
| Missing revisions | Changing the circuit route and air scoring in scratch definitions retained version numbers but hid both rooms. Reads and writes returned 404 without replacing either binary. Adding the exact originals to `previousLibraries` restored both. |
| Runtime capability | Standard Midway metadata describes format 1. This room requires save and history format 2. Without `MIDWAY_PILOT_ORGANIZATION=1` both participants got `409 incompatible_room` and the bytes survived. Restore the feature before returning. |
| Restricted return | Wave 6 with organization reopened the two compatible rooms from the latest checkpoint. The host became ready, Luna won the circuit and Sol lost the circuit grant. |
| Forward recovery | Wave 7 retained the new readiness, circuit history and revocation. A stale RAF command returned 409 without a write. A fresh command resolved the preserved choice. Eight orders produced four rounds and a 3–1 RAF win, verified again after restart. |

Approve a full switch only if every required room reopens with its exact
definition, rules, save and history format. Compare each participant's
listing and projected state, private choices, revisions, history, invitation
usage and denied operations. Require fresh command epochs. Midway peer
presence may change on reconnect. Compare protected saves byte for byte.
A graceful shutdown may reserialize a compatible Midway room, in which
case require the entire decoded record to match. If any check fails, stop
the trial and keep the last known compatible version available.

## Restore service and recover forward

1. Prefer the verified candidate if any room needs it. If temporary loss of
   air access is explicitly accepted, record the affected rooms and the
   return plan. Build a fresh restricted copy from the latest stopped wave 7
   checkpoint, excluding only the held air files. Retain the complete
   checkpoint. Prove the subset on wave 6 before allowing any progress.
2. Keep a single writer. Stop wave 6 again and verify a new full inventory.
   Start the forward copy with this latest data, including current grants,
   sponsorship records and new progress. Add only the held air binaries
   from the verified wave 7 checkpoint. Reject ID collisions, missing rooms,
   changed bindings or conflicting histories. Never overwrite newer files
   with the pre-upgrade backup.
3. Reopen with wave 7 on a trial copy, reauthenticate, verify each authorized
   and denied view, then obtain fresh revisions and epochs. Confirm pending
   choices remain private and resolve once. Stop and repeat on a cold copy
   before accepting recovery. Preserve checkpoints until the audit closes.

The [T07](t07-family-pilot.md) and [H06](h06-historical-pilot.md) local
fixtures supply the access model. Core serves the staged Website settings
over loopback on dynamic ports. Wave 7 enables the circuit API alongside
the historical pilot for this check. V06 exercises HTTP and persistence.
It does not drive the browser, advance the Midway clock beyond setup,
simulate disk failure during a rename, or validate live infrastructure.
