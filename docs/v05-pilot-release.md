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
- Dual packages keep `scenarios["midway-1942"]` at E01 4/3. The separate
  top-level `scenarioV07` field uses the same metadata structure for 6/5.
  It adds no catalog route. Earlier manifests omit the field.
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

For M07-05, point all three `V05_*_GIT` variables at the actual candidate
checkouts and set `V05_CHECK_CANDIDATE=1` before invoking the same suite.
The extra case pins the three checkout heads, builds two full sources and
two dedicated Midway runtimes, verifies all four manifests, and compares
runtime paths and digests with their classified Library inputs. The Git
stores must still contain the historical test pins. The test creates
unreviewed paths and a stale inventory in a disposable Git store.

The full pilot is a source archive for all three repositories. It preserves
other scenarios, tools, reference HTML and documentation illustrations.
The Library content inventory covers the complete Midway scenario and unit
directories. Every listed hash must match a raw exported Git blob. An
additional or missing path fails validation. Earlier Library pins without
that inventory use exact legacy paths. Core accepts only explicitly reviewed
paths under `docs/master/images/`. Coordination owns the complete v.07 HTML
and v.08 palette reference outside the pilot archive.

Give the verified source and its manifest digest to
[`midway-release.cjs build`](l03-midway-release.md) to create the Midway
runtime. Core and Website use their existing release inventories. Library's
declared Midway resources plus the [four hash-pinned 6/5 inputs](l03-midway-release.md#selection)
for dual packages must match the runtime selector, which resolves each
scenario, its units, palette and artwork. The source manifest records
the owner repository and each raw input hash. The runtime manifest records
the origin manifest digest, the supported room identities and each packaged
file's hash.

| Reference | Source files | Manifest SHA-256 |
| --- | ---: | --- |
| Sixth | 310 | `cd6c175b7095b0ea0b9a21337ab46b2441b195135eb30ce152a3fbefccf28df5` |
| Seventh | 345 | `51dc11dd290f4a4b01d2cbc4ef509cdd52ba948c6ac34f27a5e3e68b87fb9bd0` |

## Library asset compatibility

The twelfth audit uses the following pins with the same `$stores` and
`$tool` as above. Use `@assets` in place of `@seven` for the export.

```powershell
$assets = @("--core-sha", "125dc5ac01ee017995cba18ae0ee7663130bd7ec",
            "--website-sha", "13f1ee9958a258fe7ff40489847effd6a082f21e",
            "--library-sha", "00ed36102d7815570edfbf25724b50d47bd74ef4")
```

With these Core and Website pins, switching from the seventh Library
revision to the one above adds exactly three files to the manifest.
Only the first two paths below need exact, case-sensitive exceptions
within Library. The SVG continues through the existing source policy.

- `scenarios/Battle of Britain v.2/Dia-del-Aguila-Jugable-v22.html`
- `scenarios/desert-war/assets/La-Guerra-del-Desierto-mapa-v3-ETOPO1.png`
- `scenarios/desert-war/assets/La-Guerra-del-Desierto-mapa-v3-ETOPO1.svg`

Export and verify treat these files as bytes. Neither operation runs or
serves them. The pilot retains the same three scenario IDs, definitions
and room formats. Keep the candidate outside web roots.

| Library | Source files | Manifest SHA-256 |
| --- | ---: | --- |
| `6ab9810c` | 424 | `cef4ca166711288cc3c9b6e5e306c85b17b5cd0d391e4d4404f358cd4254efe9` |
| `00ed3610` | 427 | `eb301daeffeea21aa1388308ee1638497bc44f7e66bcad40512bbea32d8d83a6` |

Set the temporary directory and three `V05_*_GIT` variables as above.
The asset test requires these Core and Website commits and both Library
revisions in the table. It compares all manifest entries, checks two
independent exports, alters disposable copies and exercises similar
paths in a temporary Git repository. It needs no browser or server.

```powershell
node --test --test-concurrency=1 tests/v05-library-assets.cjs
if ($LASTEXITCODE) { throw "V05 Library asset checks failed" }
```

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
