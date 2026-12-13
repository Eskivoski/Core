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
