# V06 and V12 · Local pilot rollback and recovery

**Decision for these releases** — Once a Battle of Britain room exists,
block a full return to wave 6. Core can start and show a plausible My Games
list while both air players lose access. Keep the compatible candidate
(wave 7 or 8) available. A restricted return can serve Midway and the
circuit on a separate copy while air play is suspended. It requires a
verified path back to all three rooms.

This is an isolated rehearsal with disposable data. The checks run in the
test controller. They do not add a deployment guard to the server.

## V06 · Fixed wave 6 and wave 7 references

Use Node 24 and two independently verified source exports. Each needs
`manifest.json` (schema 1, `repositories.<name>.commit`) alongside `Core/`,
`Website/` and `Library/`. Use the V05 export and verification commands
from the reviewed V05 checkout in `docs/v05-pilot-release.md`. Retain the
trusted manifest digests separately and verify both directories before and
after the run. The test executes code from both exports. For other reviewed
candidates, use the [V12 command](#v12--verified-v05-exports) below.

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
after the run. The V06 command always checks its original pins, even with
V12 environment variables set.

## V12 · Verified V05 exports

Use the [V05 instructions](v05-pilot-release.md) to prepare two exports
from reviewed commits. Run the tests from a separate trusted Core checkout
with Node 24. Keep the exports under exclusive control throughout the run.
Use the manifest SHA-256 values recorded independently at export time.
Deriving an expected hash from the input directory defeats the check.

The following references reproduce wave 6 → wave 8 → restricted wave 6 →
wave 8. Set `$six` and `$eight` to the corresponding export directories
and `$scratch` to an existing private directory outside the checkouts
and both exports.

| Repository | Wave 8 candidate |
| --- | --- |
| Core | `9543c5325e5b9f5be7bb8084eff0e3f276a82ed9` |
| Website | `a8cf93c2a0af694f6a4507671ac0dce89b4655bb` |
| Library | `6ab9810c555171619bfdcbc914edb0526456d0c6` |

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
$env:V12_PREVIOUS = (Resolve-Path $six).Path
$env:V12_PREVIOUS_SHA256 = "cd6c175b7095b0ea0b9a21337ab46b2441b195135eb30ce152a3fbefccf28df5"
$env:V12_CANDIDATE = (Resolve-Path $eight).Path
$env:V12_CANDIDATE_SHA256 = "d6fbd54fbb902801c00c359961dc680c2425906d22295c405f951b3ebbb5df66"
node --test --test-concurrency=1 tests/v12-inputs.cjs tests/v12-rollback.cjs
if ($LASTEXITCODE) { throw "Verified rollback rehearsal failed" }
```

For another candidate, change only `V12_CANDIDATE` and
`V12_CANDIDATE_SHA256`. For example, wave 7 uses the three commits above
in the V06 table and digest
`51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0`.
The rehearsal expects the same scenarios, definitions, APIs and rules.
The previous export must support Midway and the circuit without historical
air. The candidate must add Battle of Britain. Review changes in these
contracts before interpreting a failure.

The controller runs its own `scripts/pilot-release.cjs verify` for both
directories and checks their roles before staging either Website or
starting either server. It reports the commits and manifest hashes, then
repeats both checks after the rehearsal, including on failure. Verification
identifies source bytes. It neither signs them nor prevents concurrent
edits. The test executes the reviewed exports with local disposable data.

`v12-inputs.cjs` runs the commands with missing or wrong hashes, reversed
inputs (with and without their matching hashes), a repeated input, missing
or altered staging code and a temporary directory inside an export. It
also checks that V06 still rejects the wrong commit and modified bytes.
Only private copies are damaged.

V12 starts the sponsored Midway game in wave 6. Both seats agree to pause
after a real replay sample at the next simulated minute. The candidate
adds the second split in play. Restricted wave 6 resumes the clock and
records a later sample. The recovered candidate must retain the new time,
pause, both perspectives and replay history through a cold restart. V06
keeps its original setup and readiness checks. Both paths test a one-bit
change in the held air save and reject it before combining checkpoints.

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
| Forward path | Wave 6 created a sponsored PvP Midway room with a split and an active circuit. The candidate reopened both, added a second split and turn, then created the historical air room. |
| Interruption | Core stopped with the last byte of a RAF request withheld. Three confirmed orders survived, including a private Luftwaffe choice. Only one resolved round was public. |
| Incomplete copy | A missing room, truncation, missing invitation database, missing key, stale but valid save and stray temporary file each blocked startup of the trial copy. Rebuild from a verified checkpoint. |
| Full return | On a disposable complete copy, wave 6 omitted the air room and returned 404 on reads and writes for both seats. Its bytes survived. Reject a full switch. |
| Missing revisions | Changing the circuit route and air scoring in scratch definitions retained version numbers but hid both rooms. Reads and writes returned 404 without replacing either binary. Adding the exact originals to `previousLibraries` restored both. |
| Runtime capability | Standard Midway metadata describes format 1. This room requires save and history format 2. Without `MIDWAY_PILOT_ORGANIZATION=1` both participants got `409 incompatible_room` and the bytes survived. Restore the feature before returning. |
| Restricted return | Wave 6 with organization reopened the two compatible rooms from the latest checkpoint. In V06 the host became ready. In V12 both players resumed and paused Midway. Luna won the circuit and Sol lost the circuit grant. |
| Forward recovery | The candidate retained Midway progress, circuit history and revocation. A stale RAF command returned 409 without a write. A fresh command resolved the preserved choice. Eight orders produced four rounds and a 3–1 RAF win, verified again after restart. |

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
   return plan. Build a fresh restricted copy from the latest stopped candidate
   checkpoint, excluding only the held air files. Retain the complete
   checkpoint. Prove the subset on wave 6 before allowing any progress.
2. Keep a single writer. Stop wave 6 again and verify a new full inventory.
   Start the forward copy with this latest data, including current grants,
   sponsorship records and new progress. Add only the held air binaries
   from the verified candidate checkpoint. Reject ID collisions, missing rooms,
   changed bindings or conflicting histories. Never overwrite newer files
   with the pre-upgrade backup.
3. Reopen with the candidate on a trial copy, reauthenticate, verify each authorized
   and denied view, then obtain fresh revisions and epochs. Confirm pending
   choices remain private and resolve once. Stop and repeat on a cold copy
   before accepting recovery. Preserve checkpoints until the audit closes.

The [T07](t07-family-pilot.md) and [H06](h06-historical-pilot.md) local
fixtures supply the access model. Core serves the staged Website settings
over loopback on dynamic ports. The candidate enables the circuit API
alongside the historical pilot for this check. Both commands exercise
HTTP and persistence. Neither drives the browser, simulates disk failure
during a rename, or validates live infrastructure.
