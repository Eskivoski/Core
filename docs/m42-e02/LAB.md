# M42-E02 · Phase 9 release candidate and rollback

**Laboratory only. Promotion is pending.** This package uses the phase 8 game code and the phase 9 external tools. No installed catalog, live accounts or real saves were used. The production installer must reject this format.

## Release notes

Edition 2 uses the 385 × 280 NM chart, distance-based fuel forecasts, aircraft-based carrier capacity, coordinated attacks, Japanese reserve policy, private detection alerts and edition labels. New games use the selected catalog entry. Existing rooms use their saved definition. Changing the active entry never converts a save. No coefficients changed in this delivery.

## Pinned inputs and inventory

| Repository | Commit |
| --- | --- |
| Core | `9d659ab6430a77f5a438f47d6ff44ca116cfdf82` |
| Website | `058929b58a9c9dd4d360ab7cfb90058ba9439065` |
| Library E01 | `c0cb026538b1a98df7b2f97f14c5c42c451cce0c` |
| Library E02 | `393ac5e0ca77b9864486864ec19d758df4e6fe5a` |

| SHA-256 subject | Digest |
| --- | --- |
| E01 4/3 definition | `e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279` |
| E02 5/4 definition | `05b47d1c5059c42a3fa93cc8c4bf6150ed12390839a848dab39a89937f9d6dbd` |
| E01 V05 source manifest | `66db2d401a842f8edf7dba8a28460f7f7c932a6a628557004277325856d8fab7` |
| E02 V05 source manifest | `426de1e04ad457e418abc70f92744edb80fa187f8be1cffb4d5769ed156d4df8` |
| Laboratory manifest | `57c38bcc67cf97bb76a91fd7db637b0cb305f9c544953d8a4877dc51c8652ab7` |
| Distributed ZIP | `306336c4cc624b1edf00586874931b6074cab0dd3db7756c2862e9ec4aa7bf6a` |

The package includes shared Core and Website runtime files, E01/Library and E02/Library, E01.json and E02.json. The external digest covers manifest.json, which records all 189 payload files, their hashes, commits, tree IDs and save metadata. The archive has 190 entries. Different ZIP tooling can change archive bytes. Verify the extracted package with the external manifest digest.

## Rebuild and verify

Use a trusted copy of this phase's Core tooling, an adjacent Website checkout and an adjacent Library checkout containing both pinned commits. Work from Core in a clean PowerShell session with Git and Node. Use new private destinations outside all repositories. The exporter reads pinned Git objects and executes the reviewed Core metadata loader. Do not substitute arbitrary commits.

```powershell
$base = Join-Path $env:TEMP ('midway-lab-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $base | Out-Null
$shared = @('--core','.','--library','../Library','--website','../Website',
  '--core-sha','9d659ab6430a77f5a438f47d6ff44ca116cfdf82',
  '--website-sha','058929b58a9c9dd4d360ab7cfb90058ba9439065')
node scripts/pilot-release.cjs export @shared --library-sha c0cb026538b1a98df7b2f97f14c5c42c451cce0c --out "$base/src1"
if ($LASTEXITCODE) { throw 'E01 export failed' }
node scripts/pilot-release.cjs export @shared --library-sha 393ac5e0ca77b9864486864ec19d758df4e6fe5a --out "$base/src2"
if ($LASTEXITCODE) { throw 'E02 export failed' }
node scripts/midway-edition-lab.cjs build "$base/src1" "$base/src2" "$base/lab"
if ($LASTEXITCODE) { throw 'Build failed' }
$env:MIDWAY_EDITION_LAB = "$base/lab"
node scripts/midway-edition-lab.cjs verify $env:MIDWAY_EDITION_LAB 57c38bcc67cf97bb76a91fd7db637b0cb305f9c544953d8a4877dc51c8652ab7
if ($LASTEXITCODE) { throw 'Verification failed' }
node --test --test-isolation=none tests/midway-edition-lab.test.cjs
if ($LASTEXITCODE) { throw 'Rehearsal failed' }
```

For a supplied archive, set MIDWAY_EDITION_LAB to the extracted root and run the verification and test commands. Keep all private data outside the package. Discard any interrupted output.

## Switching in an isolated pilot

For interactive play use the [local pilot accounts](README.md#isolated-pilot) in a clean session. After creating the disposable credentials and setting the loopback host and private data paths, replace the single-library startup with these commands. Set MIDWAY_EDITION_LAB to the verified root first.

```powershell
$lab = $env:MIDWAY_EDITION_LAB
$env:LIBRARY_DIR = Join-Path $lab 'E01/Library'
$env:SCENARIO_CATALOG_FILE = Join-Path $lab 'E01.json'
node "$lab/Core/server/server.cjs"
```

Stop the pilot before each change. Copy the complete private data directory and active catalog to a fresh protected backup and retain the verified package so relative paths resolve. Use E02.json for new E02 games. To revert creation, stop, back up again and start with E01.json. Keep both definitions and the latest data. Restore a backup only into an isolated recovery directory. Never replace newer saves with an older snapshot as part of routine rollback.

## Evidence and limits

Two independent exports and builds on Windows with Node 26.13.1 produced identical manifests and ZIPs. Three checks passed against the extracted ZIP. An altered catalog failed verification and the normal runtime verifier rejected the lab manifest. The ordinary E01 build still passed verification.

For each of formats 1 and 2, the loopback HTTP test created an E01 AI room, stopped the server, copied the catalog and saves, restored a separate copy and activated E02. It reopened the original room, created an E02 PvP room, admitted both seats and started play. After another stopped backup, restore and rollback it created a new E01 game. Both seats recovered the E02 definition, completed mutual resume and agreed on a paused clock. The fixture deletes disposable data on exit.

Before promotion, complete the [human matrix](../master/MODES.md), repeat the [balance and load work](../midway-e02-acceptance.md), validate archived saves, and verify an operational backup and restore. The standalone production service still disallows external catalogs. Deliver and audit a supported production routing and installation path before changing live creation. This test exercises the packaged server.cjs entry, not that production launcher.
