# Midway room versions and recovery

[Migration task M07-04](https://github.com/Eskivoski/Coordination/issues/6) · [Board contract](midway-board-protocol.md) · [Read-only catalog check](check-scenario-revisions.md)

## Which reader runs

Creation uses the route's `libraryDir`. A versioned room selects one exact definition among that root and `previousLibraries`. The T03 header binds the scenario ID and revision, ruleset and revision, definition schema and SHA-256, save version and history version. The versioned digest covers the resolved manifest, deployment, balance, map, objectives, units, artwork and historical counters in [room-format.cjs](../server/room-format.cjs). Array order matters. The approved v.08 presentation overlay preserves the E01 digest. A digest identifies content. It does not authenticate a file or identify the executable that produced it.

The [Midway adapter](../server/adapters/midway-1942/content.cjs) accepts the following pairs for `midway-1942` with `aeronaval.midway`. The table lists test pins. An operator must supply the actual definition of every saved room. Designer variants retain their own scenario numbering. The service release allowlist and deployment policy are unchanged.

| Scenario / rules | Tested Library roots | Reader |
| --- | --- | --- |
| 1/1 | Legacy, Pilot, V1 | Original flight model. Three distinct definitions. |
| 2/1 | V2 | Revised deployment with the original flight model. |
| 3/2 | V3 | Flight levels and speed settings. |
| 4/3 | Library, Edition1, Lib136, DraftBase | E01 missions. Definition `e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279`. |
| 5/4 | Five draft definitions below | Original package only. Excluded from the active adapter. |
| 6/5 | Reserved for the first changed v.07 outcomes | No active reader, writer or public edition assignment. |

Review a new rules implementation and pin its resolved content before enabling 6/5 or writing a candidate save. Keep its outcome-changing branches separate from earlier readers. After a candidate has persisted rooms, a further incompatible change requires another revision and retention of the old reader. Never infer a revision from a board asset or import standalone HTML saves into a room.

Standard rooms use save/history 1/1. Organized rooms require 2/2, `organization: true`, eligible content, the original organization policy and a valid allocation ledger. Only the server can authorize that path. The local T05E writer now records the same flight and mission fields as the HTTP writer for each supported rules revision. Old frames remain readable. The board and replay transport check their bound room identity independently of creation order.

Use `catalog.definitionInfo(hash)` for inventory. Use `catalog.recover(room, id)` for a standard room or the authorized organization reader for a 2/2 room. A matching `catalog.context(room)` header alone cannot validate a state, replay or seat. Missing roots and mismatched versions fail before recovery changes the room. Keep rejected files intact, including expired ones. An authorized owner gets HTTP 409 and an outsider gets 404.

Only files missing **all three** markers (`definition`, `saveVersion`, `historyVersion`) can take the older IC 004 path. Keep the original root first among compatible roots when reversing creation order. The existing compatibility check strips only the later labels and counters before checking the pinned historical definition. A pre-account file may lack the scenario. Apply a missing mode and bind the random generator only after validating the room and history. The next normal write persists the header.

## Recovering draft fixtures

All five inputs use 5/4. The [archive test](../tests/midway-archive-readers.cjs) pins each complete SHA-256 and exercises both 1/1 and 2/2 on its original Core. The final paired rehearsal also checks E01 reads in both orders.

| Core | Library | SHA-256 prefix | Draft content |
| --- | --- | --- | --- |
| Core2 | D2 | `fbbb054d81a4` | Expanded map and deployment |
| Core3 | D3 | `c0619666d3aa` | Distance fuel |
| Core4 | D4 | `c66e9d8319a1` | Aircraft deck limits |
| Core5 | D5 | `98c732dff8bd` | Coordinated strike configuration |
| DraftCore | Draft | `05b47d1c5059` | Japanese reserve policy and final draft package |

1. Keep the original private directory, package manifest, exact Core and Library revisions, authentication settings and catalog together. Work on an isolated copy with a single writer. Identify the source from package records and compare the full digest. A prefix or 5/4 label is insufficient.
2. Recover with the matching original executable and data, including its organization settings. When pairing E01 in these source tests use `DraftBase`. Its schema 1 visual profiles predate the schema 2 profiles in `Edition1`. For a retained installed pair follow its own [package verification instructions](https://github.com/Eskivoski/Core/blob/c274fd728b343db25d825f26e0bcfb280d59df08/docs/m42-e02/INSTALLED.md).
3. Verify seat ownership, state, RNG continuation and replay against the original control. Keep fixtures without a verified matching package offline. Do not rewrite headers, convert fuel or angles, or point an earlier single-edition service at the shared room store.

## Reproduce with PowerShell 7, Git, tar and Node 24

From Core, set `$repos` to the directory containing the Core and Library clones with the listed commits. The recipe creates a fresh disposable lab. It never uses a live save directory. If draft objects are missing, fetch the corresponding PR heads from the original repositories.

```powershell
$ErrorActionPreference = 'Stop'
$repos = (Resolve-Path ../../../repos).Path
$lab = Join-Path ([IO.Path]::GetTempPath()) ("midway-versions-" + [guid]::NewGuid())
$env:M07_ARCHIVES = $lab
$env:LIBRARY_DIR = Join-Path $lab Library
$env:M05_ORIGINAL_LIBRARY = Join-Path $lab Legacy
$pins = @{
  Library = 'b1618f396c816f38541f3b52775fe88450ce735e'
  Legacy = 'db385dacc897f311608f9561144e351da6751307'
  Pilot = 'e908087c1b9ee622bcddb69b2dbc612216d1e383'
  V1 = '93a05112bcc13f19de65f4ee17c951c7413dfc30'
  V2 = 'fbe7ebabdaed1cfb2742cc0af4c5431113c9f7fb'
  V3 = '18dd66dbc562fa51dd6a0715d6dc911507f11063'
  Core = 'e7e5e30e2dc72372918aae9e3db6d53ca84ecc41'
  Edition1 = '5947e22108dd25724a437157cfbabfe8da982425'
  Core136 = '20d72450ce4d47c73991ba5feab50bd4bec10bba'
  Lib136 = '099726daf432ab2711349ad88e0a7505c13dc81d'
  DraftBase = 'c0cb026538b1a98df7b2f97f14c5c42c451cce0c'
  Core2 = '4aa482c0763045f043315e28679597dffe6863da'
  D2 = 'bfd3c3ef5e3c2b7d4474c2c8f25e86c7686955c4'
  Core3 = 'ed5a7d17e4919794d3f054f56b58454e75ed758a'
  D3 = '6c757a5751b881efee65f28f7e0439d2fbab68f8'
  Core4 = 'a36a366cc4ff1f713061b798e9117958471aec09'
  D4 = 'd331a5139c47fbee146221210d07646bfea42bb1'
  Core5 = '04cf6994238fb3012dec36eea563de354d84d618'
  D5 = '88eeeac01ca05687dfcbf0cea9fe47ef3e95e3ea'
  DraftCore = 'c274fd728b343db25d825f26e0bcfb280d59df08'
  Draft = '393ac5e0ca77b9864486864ec19d758df4e6fe5a'
}
foreach ($name in $pins.Keys) {
  $repo = if ($name -like '*Core*') { 'Core' } else { 'Library' }
  $dir = Join-Path $lab $name
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  git -C (Join-Path $repos $repo) -c core.autocrlf=false archive --format=tar --output="$dir.tar" $pins[$name]
  if ($LASTEXITCODE) { throw "Cannot archive $name" }
  tar -xf "$dir.tar" -C $dir
  if ($LASTEXITCODE) { throw "Cannot extract $name" }
}
node --test tests/midway-versions.test.cjs tests/midway-archive-readers.cjs
if ($LASTEXITCODE) { throw 'Room version checks failed' }
```

The suite creates binary checkpoints with the original server writers. It compares all state except the RNG function at each of the next 80 ticks, then the final state, scores, seats and every replay sample. It uses the actual random seed in state. The HTTP checks load each generated identity through the bound transport in play and at the end, reversing V3 and Library. Draft HTTP requests verify rejection and unchanged bytes.

The #136 cases reproduce seed 136 at minutes 2, 8 and 25. Set `M07_WAVE_FIXTURES` only to repeat the run against the original three synthetic binaries (24-digit names ending in 1, 2 and 3). The default recreates them. Both readers compare exactly against released E01. For the separate comparison with uninterrupted #136 only, account for [#153](https://github.com/Eskivoski/Core/pull/153) adding `observedClass` and dropping expired naval contacts from newly captured frames. The original saved prefix and all inputs remain untouched.
