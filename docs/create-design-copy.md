# Create a private Library from a scenario proposal (E06 and E15)

Run this command from Core with Node 24. Use a trusted local Library containing
both `midway-1942` and `battle-of-britain-1940`. Keep the proposal from
the duration editor (v1) or scenario editor (v2) and the output outside
that Library, in a private directory that is never served to players.

```text
node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY
node scripts/create-design-copy.cjs --help
```

Choose a **new directory name** under an existing parent. For example, in
PowerShell with the editor download in `../private/`, run

```powershell
node scripts/create-design-copy.cjs ../Library ../private/proposal.json ../private/trial
```

On success, `../private/trial` is the new Library root. Point the next local
tool at that directory and use the original scenario ID. The command prints
the selected scenario's source and revised Core definition SHA-256 values
and the unchanged sibling's SHA-256. A second edit can use this copy as its
source. Generate a fresh proposal against that revision and choose another
unused output path.

Both scenario IDs, version numbers, rules and catalog definitions stay
the same. Existing groups retain their instance IDs. The separate root and
resolved definition identify the revision. Keep playtest saves separate.
To create a Midway variant with
a **different ID** in one writable Library, use [E02](create-scenario-draft.md).

## Proposal versions

Supply one UTF-8 JSON object. Both versions require the exact scenario ID
and lowercase SHA-256 from Core's resolved definition. Use
[validation](validate-scenario.md) to check that value before editing.
Unknown or duplicate fields, stale proposals and unchanged drafts fail.
The examples use Library `6ab9810c555171619bfdcbc914edb0526456d0c6`.

### Version 1 · Duration editor

| Scenario | Example change | Revised Core definition SHA-256 |
| --- | --- | --- |
| Midway | 420 to 400 full minutes, 360 to 300 demo minutes | `52e5d6f36aa9ab0804afe853a6f6d95e7bbc47ac1d0cdc3f66459dc23f622234` |
| Battle of Britain | 4 to 3 rounds | `a90f5f4d7496c34f15a06b240230a746409f89c0b67e1c97fb211712b96b4638` |

```json
{
  "schemaVersion": 1,
  "scenarioId": "midway-1942",
  "baseDefinitionSha256": "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  "objectives": { "fullMinutes": 400, "demoMinutes": 300 }
}
```

```json
{
  "schemaVersion": 1,
  "scenarioId": "battle-of-britain-1940",
  "baseDefinitionSha256": "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75",
  "objectives": { "rounds": 3 }
}
```

Use the exact fields shown for each scenario. Both minute counts must
be positive safe integers, with demo minutes at most full minutes. Rounds
must be an integer from 1 through 100. Rounds times the source's points per
round must also be a safe integer.

### Version 2 · Composition, duration and scoring

Include `schemaVersion`, `scenarioId`, `baseDefinitionSha256` and one or
more changed sections. Omit an unchanged section even when changing
another one. The writer takes all file references, unit types, artwork,
profiles and rules from the source. Never add paths, catalog data, account
fields or instructions to the proposal.

For **Midway**, supply either or both of these sections.

- `objectives` contains both durations, with the same limits as v1. The
  airfield victory target stays fixed.
- `groups` lists only changed groups, once each, in source order. Send
  `id` and `count`. Include `demoCount` exactly when present in that source
  group, even when changing only one count. Both counts must be positive
  safe integers. A demo count can exceed the full count. Groups with a
  shared designation have independent IDs. Assignments, orders and demo
  membership stay fixed.

```json
{
  "schemaVersion": 2,
  "scenarioId": "midway-1942",
  "baseDefinitionSha256": "b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de",
  "objectives": { "fullMinutes": 3, "demoMinutes": 1 },
  "groups": [{ "id": "yorktown-wildcat-1", "count": 12, "demoCount": 12 }]
}
```

The revised SHA-256 is `ad2c94a5677b0fc591648b9682208d30a668131dc7fbd798f5ea2b86760c44c1`.
Only the first VF-3 group changes quantity.

For **Battle of Britain**, supply any combination of these sections.

- `objectives` contains `rounds` from 1 through 100.
- `balance` contains `pointsPerRound`. Both values and their product must
  be positive safe integers. An omitted section keeps its source value.
- `aircraft` gives the **complete final roster** in play order. Keep at least
  one group per side. Omission removes an original group from the draft.
  List retained groups in source order with exactly `id` and `base`.
  Append new groups with exactly `id`, `from`, `base` and `designation`.
  Every base must exist on that side of the source map.

A new ID uses lowercase ASCII letters or digits, with optional single
periods or hyphens between runs. IDs must be unique. All source IDs stay
reserved for that edit, including those omitted from the final list.
`from` must identify a group in the selected source. It may be removed by
this proposal. An addition inherits its type, side, affiliation and profile.
Use a trial designation of 1–24 Unicode code points with no leading or
trailing whitespace or Unicode category C characters. Treat each addition
as a designer's experiment without historical accreditation. These groups
are scenario instances, independent of in-game splits and display zoom.

```json
{
  "schemaVersion": 2,
  "scenarioId": "battle-of-britain-1940",
  "baseDefinitionSha256": "e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75",
  "objectives": { "rounds": 3 },
  "balance": { "pointsPerRound": 2 },
  "aircraft": [
    { "id": "raf-504", "base": "hendon" },
    { "id": "lw-kg76", "base": "calais" },
    { "id": "raf-trial", "from": "raf-504", "base": "hendon", "designation": "Trial B" }
  ]
}
```

The revised SHA-256 is `8a107a12a73673fd9f7dd585fddfc9ac20d5c1c4a39ec2f4831b6fcd29adc0b9`.
The RAF gets a second group and the maximum score is six points.

### Review the copy

Save the examples as `midway.json` and `air.json` in an existing private
directory. Each targets a different scenario, so either can follow the
other. These commands apply both and review the air edit.

```powershell
node scripts/create-design-copy.cjs ../Library ../private/midway.json ../private/first
node scripts/create-design-copy.cjs ../private/first ../private/air.json ../private/both
$id = "battle-of-britain-1940"
node scripts/validate-scenario.cjs ../private/both $id --historical-pilot --json
node scripts/compare-scenarios.cjs ../private/first $id ../private/both $id --historical-pilot --json
node scripts/preview-scenario.cjs ../private/both $id ../private/air.html --historical-pilot
```

Check each exit code before continuing. For Midway, compare `../Library`
with `../private/first` using `midway-1942` and omit `--historical-pilot`.
Keep [comparisons](compare-scenarios.md) and [previews](preview-scenario.md)
private. Both sides are visible. Use [E10](e10-draft-playtest.md) to play
the resulting Library with disposable rooms.

## Checks and boundaries

- E06 reads the two manifests and their referenced data, the deployed unit
  types, visual profiles, static SVG silhouettes and Midway's shared carrier
  artwork. It copies those dependencies as independent files. Extra scenarios,
  unused unit files, cartography tools, repository metadata and private notes
  outside the selected files stay behind. Core must be able to read the full
  source unit registry.
- Core selects the adapters, builds both simulations and fingerprints both
  definitions in each root. The historical pilot is enabled only for its
  canonical identity. The writer checks both complete resolved scenarios,
  including counters, instance references and artwork, against the expected
  edits and the unchanged sibling. A scalar edit replaces just the value
  token in the referenced JSON. Adding or removing groups rebuilds the
  air list separators and preserves the retained entries except for edited
  base values. Catalog files are copied only for types still in use.
- A separate byte check covers output paths and contents and compares the
  source working tree before and after creation, excluding its root `.git`.
  Use ordinary local directories and independent regular files. Symlinks,
  junctions, hard-linked files and overlapping paths are rejected. The SVG
  check accepts the pilot's static paths, circles and titles. This command
  assumes trusted design content and stable directories throughout the run.
- Directory and file creation are exclusive. Both manifests are written
  after their dependencies. Wait for successful exit before opening the
  result. Handled failures roll back files and directories created by the
  command. A forced stop, disk failure or concurrent external modification
  can leave an incomplete directory. Inspect it before cleanup. The tool
  never resumes into an existing path.

| Exit code | Meaning |
| --- | --- |
| `0` | Verified copy created, or help displayed |
| `1` | Proposal, content, path or filesystem failure reported on stderr |
| `2` | Incorrect invocation |

## Reproduce the checks

Use the two-scenario Library revision above. Tests generate proposals and
disposable inputs under the system temporary directory. If running older
regressions with a pre-chart `LIBRARY_DIR`, set `E06_LIBRARY_DIR` to the
two-scenario release for this suite.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node --test --test-concurrency=1 tests/create-design-copy.test.cjs tests/e15-composition.test.cjs
```
