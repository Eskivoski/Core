# L03 · Reproducible Midway runtime

The [M07-27 private candidate](master/BOARD-RETIREMENT.md) requires the full v.07 client inventory. A current 4/3 package also requires the verified media manifest. Use its own trusted tools and digest for each earlier package. Keep the candidate private.

Run Node 24 from a trusted Core checkout outside both trees. First
[export V05](v05-pilot-release.md) from the reviewed commits including
the Core service and Website inventories. Retain the SHA-256 printed by
that export separately. V05 export runs reviewed Git code. The commands
below never load modules from the source or the resulting runtime.

Use private, exclusively controlled, separate paths outside Git storage
and web roots. The output parent must exist and each output name must be
new. Keep the source immutable throughout the build.

```powershell
# Set $source, $sourceHash, $first and $second. Use the same V05 bytes.
$tool = (Resolve-Path scripts/midway-release.cjs).Path
$hashes = foreach ($dir in @($first, $second)) {
    $out = node $tool build --source $source --sha256 $sourceHash --out $dir
    if ($LASTEXITCODE) { throw "Runtime build failed" }
    $digest = ($out | ConvertFrom-Json).manifestSha256
    $check = node $tool verify --dir $dir --sha256 $digest
    if ($LASTEXITCODE -or ($check | ConvertFrom-Json).manifestSha256 -ne $digest) {
        throw "Runtime verification failed"
    }
    $digest
}
if ($hashes[0] -ne $hashes[1]) { throw "Runtime bytes differ" }
$runtimeHash = $hashes[0]
```

Record the runtime digest separately with the three reviewed commits
and V05 digest. Give the installer this runtime digest through a trusted
channel. Verify each copy before use with the same external tools.

```powershell
node $tool verify --dir $copy --sha256 $runtimeHash
if ($LASTEXITCODE) { throw "Do not start this copy" }
```

Both commands print JSON with `manifestSha256` and `fileCount` on success
and return nonzero on error. Discard interrupted builds. The digest covers
the exact UTF-8 bytes of `manifest.json`, including the final LF. Its
`format` is `eskivoski.midway.runtime.v1`. It carries `sourceManifestSha256`,
V05 `repositories`, the complete default Midway entry as `scenario`,
the additional `scenarioV07` identity for dual packages and a sorted
`files` map of relative paths to SHA-256, excluding the manifest itself.
Verification checks exact names, directories, independent regular files,
bytes, path policy and the resolved room metadata. Keep permissions and
environment configuration separate. A checksum cannot authenticate its
own source or reveal every secret embedded in allowed code. Review the
commits and protect the external digest.

## Selection

- V05 accepts `scripts/midway-runtime-files.json` only in Core and Website.
  Each must be a nonempty JSON array of unique, case-sensitive relative
  paths in ascending JavaScript string order, with forward slashes.
  Directories and globs are rejected. Every entry must
  be explicitly allowed in `scripts/midway-release.cjs` and present in V05.
  Review new dependencies and update the policy before releasing them.
- Only `Website/midway-settings.js` changes name. Its original bytes
  become `Website/pilot-settings.js`. The preview settings and both
  inventories stay out. Website retains public card images, fonts and
  licenses. Only `Website/` is a static web root.
- The optional `units/naval-visual-priorities.json` is copied byte for byte
  when present in V05. It does not participate in the room definition.
- Historical inset metadata and its adjacent SVG are copied
  together when configured. Both are presentation content outside the
  saved room definition.
- The trusted catalog reads both the source Library and the reduced
  Library. The builder checks deployment type IDs, the Midway data
  references, each silhouette, the shared carrier shape and the shared
  `units/visual-profiles.json` file. That file stays byte-identical,
  including profile references for unused models. The scenario palette
  travels in `scenarios/midway-1942/colors.json` and unit palettes travel
  inside the selected model files. Unused unit files and their
  artwork stay out. Each resolved definition must match its complete source
  metadata and the corresponding reviewed release below. A dual runtime
  keeps the E01 root unchanged and adds 6/5 in the same Library. Keep a
  matching installation for any other retained edition. The standalone
  service does not load an external revision catalog.

  | Midway version | Rules | Definition SHA-256 |
  | --- | --- | --- |
  | 1 | 1 | `b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de` |
  | 4 (Draft v17) | 3 | `e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279` |
  | 6 (v.07) | 5 | `1baa2204318b8781f60b3198bbb9fa187a5b5974c5137173a1a1bc5137d1d2e2` |

- With Library `f0d340a2036a383ceea1247df929df2099dfe68a`, the dual
  package extends the declared Midway runtime by exactly four reviewed
  `source-only` files under `scenarios/midway-1942/`. They are
  `v07/scenario.json`, `v07/map.json`, `v07/deployment/units.json` and
  `deployment/balance-v07-profiles.json`. [V05](../scripts/pilot-release.cjs)
  pins each raw SHA-256 independently of the Library inventory. L03 checks
  those hashes and resolves both definitions with the trusted operator
  checkout. The only Core script admitted to the runtime is
  `scripts/validate-midway-v07-profiles.cjs`. Its dynamic import is needed
  when the server binds flight profiles and deck capacities to the roster.

- Packaging does not start the service or test the browser dependency
  graph. Test `node Core/server/midway-service.cjs` with the final inventories,
  separate configuration and private data, then run the two-player
  acceptance checks against the verified runtime. Keep tools outside it.

## Isolated regression

Use the audited wave 13 V05 directory (468 files, manifest SHA-256
`cd1b81a16393e604f0dad7e36dbfeccf36c34881f377c7401de5b17aafcc62b7`).
Set `$scratch` to an existing absolute private path on a filesystem
supporting hard links and directory links or Windows junctions.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$env:L03_SOURCE = (Resolve-Path $wave13).Path
# Include the reviewed Draft v17 V05 export when checking the new release.
$env:L03_V17_SOURCE = (Resolve-Path $source).Path
$env:L03_V17_SHA256 = $sourceHash
node --test --test-concurrency=1 tests/l03-midway-release.cjs
if ($LASTEXITCODE) { throw "L03 checks failed" }
```

The test first verifies the untouched reference. In disposable copies it
adds synthetic inventories, settings and a service stub, replaces the
candidate catalog with a throwing sentinel and re-hashes the fixtures.
The retained wave 13 repository fields test metadata propagation only.
These fixtures cannot serve a game. Run the V05 export regressions in
the linked guide as well.
