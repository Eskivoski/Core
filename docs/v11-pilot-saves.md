# V11 · Check stopped pilot saves before rollback

**Block a full return to wave 6 if any historical air room exists.** In
the rehearsal, that version keeps the file but both seats lose access.
Wave 7 can read the complete wave 8 sample with the same definitions,
organization enabled and both pilots enabled.

Run `scripts/check-pilot-saves.cjs` from a trusted Core checkout using
Node 24. It reads a disposable copy, never starts the service and never
runs a clock, retention, migrations or repairs. The
[standard check](check-scenario-revisions.md) remains separate for standard
Midway and IC 004. V11 requires explicit versioned saves.

## Preserve an independent inventory

1. Follow [V06](v06-rollback.md) to drain requests, stop the sole writer
   and inventory all rooms independently of My Games. Keep the private
   bindings, grants, rosters and closed database at the same checkpoint.
   Use only local sandbox fixtures. Keep the full checkpoint offline.
2. Record the V06 SHA-256 separately **before copying**. The input is the
   concatenation of the sorted relative file names with forward slashes,
   each followed by NUL, the lowercase hex SHA-256 of that file and LF.
   Use the trusted V06 controller's `digest(inventory(root))`. For example,
   in a private PowerShell session with `$checkpoint` pointing to the
   complete stopped source, from this Core checkout run

   ```powershell
   $receipt = node -e "const c=require('./tests/v06-copies.cjs'); console.log(c.digest(c.inventory(process.argv[1])))" $checkpoint
   if ($LASTEXITCODE) { throw 'Cannot inventory the checkpoint' }
   ```

   Preserve the expected file list privately too. A digest derived from
   the copy being tested cannot detect an omitted family or a stale but
   valid room. An incomplete original inventory cannot establish recovery.
3. Make an independent disposable copy in a private directory. No links,
   extra entries, unfinished writes, SQLite sidecars or unfamiliar folders.
   Keep the catalog, exports, archives and evidence outside it. Use a
   stable offline filesystem with exclusive access throughout.

The V06 layout requires `access.json`, `auth.key`, `p1.json`, `circuit.json`,
`air.json` and `saves/profiles-and-invitations.sqlite`, even when disabling
a family. A save name has 24 lowercase hexadecimal digits and `.bin`.
At least one save is required. Empty family directories may be absent.
All three locations are checked regardless of switches.

| Save directory | Scenario | Accepted save / history |
| --- | --- | --- |
| `saves/` | `midway-1942` | 1/1 or organized 2/2 |
| `saves/circuit/` | `t05a-circuit` | 1/1 |
| `saves/historical-air/` | `battle-of-britain-1940` | 1/1 |

## Select the target

Supply a [V05 export](v05-pilot-release.md) and its independently retained
manifest SHA-256. The checker runs its own checkout's V05 verifier before
loading target code and again after the scan. Use a trusted operator
catalog with exactly the enabled routes. For example, with the file
beside an export directory named `target` and an optional separate archive
named `old-library`, the following catalog enables both pilots. Remove
`previousLibraries` if there is no such archive.

```json
[
  { "id": "midway-1942", "launchBase": "./", "libraryDir": "target/Library",
    "previousLibraries": ["old-library"] },
  { "id": "t05a-circuit", "launchBase": "circuit/", "libraryDir": "target/Core/tests/fixtures/t05a" },
  { "id": "battle-of-britain-1940", "launchBase": "britain/", "libraryDir": "target/Library" }
]
```

Paths resolve relative to the catalog. An omitted `libraryDir` uses the
target Library. Current definitions must match the verified manifest.
Supply each required archive on its own route, including revisions with
unchanged scenario versions. All slots must load together. Independently
review and preserve the catalog and any outside roots. V05 only verifies
the export.

Set `$target`, `$manifestHash`, `$copy` and `$catalog` explicitly. Use the
recorded `$receipt` for the entire stopped inventory. The switches describe
the proposed local configuration. The command ignores server environment
variables. Set `--organization on` for `MIDWAY_PILOT_ORGANIZATION=1`.
Match `--circuit` and `--historical` to the respective players file switches.

```powershell
node scripts/check-pilot-saves.cjs --target $target --sha256 $manifestHash `
  --snapshot $copy --inventory-sha256 $receipt --catalog $catalog `
  --circuit on --historical on --organization on
if ($LASTEXITCODE) { throw 'Block the rollback' }
```

For wave 6 use its own export and digest, remove the historical entry
from the target catalog and pass `--historical off`. **Keep the full
inventory and its original receipt** for the decision. A separate
restricted rehearsal needs its own approved subset and independent
receipt. Its success cannot approve a full return.

## Interpret the result

Require exit **0**, complete JSON with `ok: true` and `unchanged: true`,
and the expected room count. Exit **1** blocks the plan. Exit **2**
indicates missing, repeated or invalid arguments. Treat a timeout,
interruption or missing report as a failed check. Output contains fixed
reason codes. Each `index` is zero-based among the sorted filenames in
that family. Map it locally using the private inventory. Never publish
the mapping, inputs or checkpoint.

- `inventory-mismatch` includes stale and missing files. `unexpected-entry`,
  `unsafe-file` and `duplicate-room` require investigation. Fix the source
  of the copy and repeat. The checker compares file hashes and directory
  names before and after a scan. If it cannot establish a full inventory
  it stops before decoding any rooms.
- `unverified-target`, `unreviewed-reader` and `target-changed` block the
  entire target. `readerWave` identifies the reviewed reader implementation.
  The allowlist uses the V06 digest algorithm on all `Core/server/` and
  `Core/engine/` manifest entries, retaining the `Core/` prefix. Review
  changes to these trees and retest before adding another digest.
- `unsupported-family` indicates an absent reader. `family-disabled`,
  `catalog-switch-mismatch` and `organization-disabled` identify configuration
  problems. An invalid combined catalog blocks all reads.
- `missing-definition` requires the exact archived content. A recovered
  room reports `current` or `archive`. `unsupported-format`, incomplete
  headers, invalid binaries, failed recovery, missing grants, seat or
  invitation mismatches and expired Midway rooms also block approval.

## Scope of the evidence

The target's `createCatalog`, recovery functions, organization reader and
turn-based projections run in memory. Midway also has to pass the
[V02 checks](v02-compatibility.md) in the trusted checkout. This catches
some damage accepted by older readers. It cannot authenticate every
historical event. The seven-day Midway retention check is time-sensitive.

The lifecycle constructor creates directories. V11 instead checks the
reviewed revision counts and HMAC bindings after the actual target
adapter replays turn history. The target policy checks both individual
grants using the roster identities. Static Midway checks cover the
developer fixture, saved seats and sponsored claims. SQLite opens
read-only for integrity, schema and claim checks. WAL mode is unsupported.
The local roster validator can check a preserved disabled air roster
without enabling a historical reader on wave 6.

This diagnosis cannot prove session ownership, real authorization,
write access, restart behavior or browser playability. It assumes
trustworthy, unchanged inputs and provides no lock or deployment guard.
Rehearse authorized and denied requests, pending orders and a forward
recovery on additional disposable copies before making a decision.

## Reproduce the integration tests

Set `$six`, `$seven` and `$eight` to the exact V05 reference exports.
The [test](../tests/v11-pilot-saves.cjs) pins all three manifest hashes.
Use an existing private temporary directory outside checkouts and exports
on a filesystem supporting hard links.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
$env:V11_SIX = (Resolve-Path $six).Path
$env:V11_SEVEN = (Resolve-Path $seven).Path
$env:V11_EIGHT = (Resolve-Path $eight).Path
node --test --test-concurrency=1 tests/v11-pilot-saves.cjs
if ($LASTEXITCODE) { throw 'V11 integration failed' }
```

Only the test harness uses temporary loopback HTTP servers with dynamic
ports and disposable identities. It runs the verified wave 8 V06 helpers
to create saves and compare actual re-entry on separate copies. Each
CLI trial runs without Node filesystem write permission, allows a child
process for the trusted read-only V05 verifier and independently compares
names and bytes. Negative trials include damage predating the receipt,
a lost family, a substituted reader and missing archives in all three
families. Missing exports fail the explicit test.
