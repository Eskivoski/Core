# Check scenario revisions before activation or rollback

This inventory supports unversioned IC 004 and standard Midway 1 / 1
rooms. It rejects organized Midway 2 / 2 and catalogs that require the
circuit or historical air adapters. It does not descend into either
pilot's save directory. See the [reader matrix and compatibility tests](v02-compatibility.md)
for the separate recovery paths and their prerequisites.

Run from the intended Core checkout with Node 24 and **trusted, offline copies**.
Use a complete, stable snapshot of the private catalog, all its Library roots
and the top level of the saves directory. Keep the relative layout. Do not
point the check at a live writer. The check reads the catalog twice and does
not lock inputs. It never starts the service, runs retention, opens the access
store or SQLite, writes upgrades, creates directories or changes permissions.

```text
node scripts/check-scenario-revisions.cjs CATALOG_FILE SAVES_DIR [--current SHA256] [--ic004 SHA256] [--require SHA256 ...]
```

Both paths are mandatory. The command ignores `SCENARIO_CATALOG_FILE` and
`DATA_DIR` to avoid accidentally scanning live data. Paths in the catalog
resolve from the catalog's directory. An omitted `libraryDir` uses Core's
`LIBRARY_DIR` (relative to the working directory if needed), falling back
to the sibling `Library`. Set it to the staged copy if applicable.

## Midway example

Keep all other scenario entries and required archives in **both** copies.
These minimal examples assume three complete roots beside the JSON files.
Include units and artwork. Use Core with #20 or later for chart support.

**activate.json**

```json
[
  { "id": "midway-1942", "launchBase": "./", "libraryDir": "Library-M04",
    "previousLibraries": ["Library-e908087", "Library-db385da"] }
]
```

**rollback.json**

```json
[
  { "id": "midway-1942", "launchBase": "./", "libraryDir": "Library-e908087",
    "previousLibraries": ["Library-M04", "Library-db385da"] }
]
```

Use the release fingerprints as independent expectations. From PowerShell,
check both plans against a rehearsal snapshot that includes rooms created
after activation as well as older saves.

```powershell
$old = 'cb01841b472b6908579da6bb2a624e66c9fc088a57b21b8ca01beddbc7c0cc31'
$base = 'f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd'
$chart = 'b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de'
node scripts/check-scenario-revisions.cjs ../stage/activate.json ../stage/saves --current $chart --ic004 $base --require $old
if ($LASTEXITCODE) { throw 'Activation check failed' }
node scripts/check-scenario-revisions.cjs ../stage/rollback.json ../stage/saves --current $base --ic004 $base --require $chart --require $old
if ($LASTEXITCODE) { throw 'Rollback check failed' }
```

`--current` checks the Midway root for new rooms. `--ic004` checks the
first compatible Midway definition in catalog order, even without an old
save. `--require` can be repeated to require additional fingerprints even
when no room references them. Use 64 lowercase hexadecimal digits. Without
pins a pass covers only the configured catalog and supplied saves. A missing
legacy definition gives `ic004: null` and fails if an unversioned save or
`--ic004` requires it. Changing archive order can change legacy recovery.

## Reading the result

- Exit **0** means the catalog loaded, all pins matched and every supplied
  save passed Core recovery. `--help` prints usage and exits 0 without checking.
- Exit **1** blocks the plan. Inspect `errors`, `roots` and `rooms`.
  Exit **2** indicates invalid arguments. Require successful completion and
  a JSON report with `ok` true before accepting a check.
- `roots` identifies each zero-based catalog entry and slot without printing
  paths. A fingerprint is the T03 definition hash, independent of the Git SHA.
  Each root is loaded separately for diagnostics. Only a valid combined
  `createCatalog` supplies `current`, `ic004` and recovery counts. Duplicate
  fingerprints, routes or scenario IDs and any broken root block the catalog.
- `rooms` follows sorted filenames without printing them. Core expects
  24 lowercase hex digits followed by `.bin`. The check also flags suspicious
  names ending in `.bin` or `.bin.tmp` regardless of case, nonregular saves,
  trailing binary data and empty inventories. Other names are ignored.
- `required` is a syntactically valid saved fingerprint. Only successful
  `catalog.recover` adds `resolved`. It checks the filename against the room ID,
  the full scenario identity, versions, state and replay history. Partial
  version headers cannot select IC 004. Recovery updates memory only.
  An invalid catalog leaves decodable files marked `catalog-unavailable`.
  Restore missing roots or readers and repeat the check. Never edit a save
  to force a match. Keep the report private even though it omits room IDs,
  player data, raw errors and secrets.

## Evidence still needed on the target

Successful reads establish directory traversal, listing where required and
file reads for the invoking process at that moment. Repeat with the service
identity, groups, sandbox, mounts, working directory, environment, Core and
Node versions on the target. An administrator's result cannot certify service
access. The check does not exercise write, rename or delete permissions.
Verify those separately with disposable data.

Confirm the inventory is complete and backups of saves and private configuration
can be restored. Record the path-to-fingerprint mapping privately. Recovery
precedes the server's seven-day expiry policy. Even expired files are checked.
A pass cannot certify retention, account and seat bindings, entitlements,
startup or playability. Rehearse both restarts, creation, authorized re-entry,
IC 004 migration and finished replay with test rooms for each retained release.
See [server recovery and access requirements](../server/README.md#room-and-replay-versions).

## Reproduce the tests

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../stage/Library-e908087).Path
$env:M04_LIBRARY_DIR = (Resolve-Path ../stage/Library-M04).Path
$env:M05_ORIGINAL_LIBRARY = (Resolve-Path ../stage/Library-db385da).Path
$env:MIDWAY_LEGACY_SERVER = (Resolve-Path ../IC004/Server/server.cjs).Path
node --test tests/scenario-revisions.test.cjs
```

The last case needs all four inputs, including the original IC 004 server
from the af72f4a archive. Check for zero skips. Test servers use loopback
and disposable accounts. The CLI subprocesses run without Node file write
permission. The tests compare file lists and bytes before and after each run.
