# V05 · Reproducible local pilot

Run the tool from a trusted Core checkout with Node 24 and Git. Supply local
Git repositories (bare stores also work) and full reviewed commit IDs. Use
a new directory under an existing private parent outside all checkouts.

```powershell
$tool = "scripts/pilot-release.cjs"
# Set $core, $website and $library to the respective local Git paths.
$stores = @("--core", $core, "--website", $website, "--library", $library)
$six = @("--core-sha", "7b11a51d0d1d8b005d289b8fa7fd3721c43ef9a9",
         "--website-sha", "4abb15cff5705537bfc53bd14e5bd922f83cec33",
         "--library-sha", "86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88")
$seven = @("--core-sha", "1e32482190e807b40f20a97e59e6e9efd043c59e",
           "--website-sha", "efa1728231949df006fd959ad082a982ca4023a8",
           "--library-sha", "6ab9810c555171619bfdcbc914edb0526456d0c6")
# Set $destination to a fresh absolute path. Use @six for the older pilot.
$result = node $tool export @stores @seven --out $destination
if ($LASTEXITCODE) { throw "Export failed" }
$digest = ($result | ConvertFrom-Json).manifestSha256
node $tool verify --dir $destination --sha256 $digest
if ($LASTEXITCODE) { throw "Verification failed" }
```

Keep the printed digest separately with the reviewed inputs. Repeat with
another destination and compare digests. Replace all three pins after merges.

## V06 contract

The root contains only `Core/`, `Website/`, `Library/` and `manifest.json`.
The UTF-8 JSON has `schema: 1` and the following fields.

- `repositories.Core`, `repositories.Website` and `repositories.Library` each
  contain `commit` and `tree` (full Git SHA-1 IDs).
- `scenarios` maps each available ID to the exported Core room metadata
  (`scenario` with `id`, `version`, `ruleset`, `rulesVersion`, plus `definition`
  with `schemaVersion` and `sha256`, `saveVersion` and `historyVersion`).
- `files` maps root-relative paths with forward slashes to SHA-256 hex
  digests of the source bytes. The external `manifestSha256` covers the
  manifest itself and identifies this exact candidate.

Both references contain `midway-1942` and the Core test fixture
`t05a-circuit` (T07). Only the seventh also contains
`battle-of-britain-1940` (H06). A sixth-wave rollback cannot serve historical
air rooms. Preserve the newer version and saves. Never infer recovery from
the scenario ID alone. Keep saves, rosters, grants, staged sites, temporary
files and evidence outside the candidate.

## Trust and limits

Use only reviewed Git objects from trusted local stores. Export **executes
the selected Core catalog** to resolve and validate the definitions. Verify
from a separate trusted checkout with the digest retained at export time.
Verification reads files without running candidate code or consulting Git.
Recomputing the expected digest from a suspect copy defeats that check.
The digest identifies bytes and paths, independent of timestamps and host
permissions. It carries no signature or deployment status.

The exporter reads complete Git trees and raw blobs with replacement refs
and lazy fetching disabled. Uncommitted edits, staged changes and untracked
files never enter the export. Unknown source layouts, runtime data paths,
non-regular entries and executable modes fail closed. Review the source
policy when adding new file types or scenarios. Review the actual commits
for sensitive content too. Path checks cannot detect secrets embedded in
allowed source files. Each repository's Git batch must fit in 128 MiB.
Use a private parent with exclusive access. An interrupted export without
a successful verification and recorded digest is incomplete. Start again
in a fresh directory.

## Explicit integration checks

Use Node 24, Git with `--no-lazy-fetch` (tested with Git 2.55), a filesystem
with hard links for the negative test, and stores containing both sets of
commits. The test stays outside `tests/*.test.cjs`. Set `$scratch` to an
existing private temporary directory outside repositories and candidates.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$env:V05_CORE_GIT = $core
$env:V05_WEBSITE_GIT = $website
$env:V05_LIBRARY_GIT = $library
node --test --test-concurrency=1 tests/v05-pilot-release.cjs
if ($LASTEXITCODE) { throw "V05 integration failed" }
```

The tests compare each blob with Git, check two exports of each reference
and inject changes in disposable copies. Their reference digests apply
only to the six fixed commits above.

| Reference | Source files | Manifest SHA-256 |
| --- | ---: | --- |
| Sixth | 310 | `cd6c175b7095b0ea0b9a21337ab46b2441b195135eb30ce152a3fbefccf28df5` |
| Seventh | 345 | `51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0` |

## Run from the verified copy

Use the selected destination and its trusted digest from above. Install
Playwright separately, make it available via `NODE_PATH` and set `CHROME_BIN`
to a local Chrome executable or use Playwright's Chromium. Use an empty
private scratch directory and leave screenshot variables unset. The tests
use loopback, dynamic ports, disposable identities and temporary storage.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$env:LIBRARY_DIR = Join-Path $destination Library
$env:WEBSITE_DIR = Join-Path $destination Website
$env:T07_CORE_DIR = Join-Path $destination Core
$verifier = (Resolve-Path $tool).Path
node $verifier verify --dir $destination --sha256 $digest
if ($LASTEXITCODE) { throw "Candidate failed verification" }
Push-Location $env:T07_CORE_DIR
try {
    node --test --test-concurrency=1 tests/t07-browser.cjs
    if ($LASTEXITCODE) { throw "T07 failed" }
    if (Test-Path tests/h06-browser.cjs) {
        node --test --test-concurrency=1 tests/h06-browser.cjs
        if ($LASTEXITCODE) { throw "H06 failed" }
    }
} finally {
    Pop-Location
    node $verifier verify --dir $destination --sha256 $digest
    if ($LASTEXITCODE) { throw "Candidate changed during the run" }
}
```

[T07](t07-family-pilot.md) covers Midway and the circuit.
[H06](h06-historical-pilot.md) covers Midway and Battle of Britain,
including both results and re-entry. Its clock helper advances Midway with
Core stopped. Neither test establishes production readiness or compatibility
with every saved revision. Recheck both paths with fresh exports after merges.
