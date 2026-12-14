# Create a private Library with a different duration (E06)

Run this command from Core with Node 24. Use a trusted local Library containing
both `midway-1942` and `battle-of-britain-1940`. Keep the proposal downloaded
from the duration editor (E09) and the output outside that Library, in a
private directory that is never served to players.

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

Both scenario IDs, catalog type IDs, deployed instance IDs and version
numbers stay the same. The separate root and resolved definition identify
the revision. Keep playtest saves separate. To create a Midway variant with
a **different ID** in one writable Library, use [E02](create-scenario-draft.md).

## Proposal contract

Supply one UTF-8 JSON object. The examples below use the original definitions
in Library `6ab9810c555171619bfdcbc914edb0526456d0c6`.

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

Use the exact fields shown for each scenario. Missing, extra or duplicate
fields fail. The lowercase base digest must match the selected source's
current Core definition. Change at least one value. Both minute counts must
be positive safe integers, with demo minutes at most full minutes. Rounds
must be an integer from 1 through 100. Rounds times the source's points per
round must also be a safe integer.

## Checks and boundaries

- E06 reads the two manifests and their referenced data, the deployed unit
  types, visual profiles, static SVG silhouettes and Midway's shared carrier
  artwork. It copies those dependencies as independent files. Extra scenarios,
  unused unit files, cartography tools, repository metadata and private notes
  outside the selected files stay behind. Core must be able to read the full
  source unit registry.
- Core selects the adapters, builds both simulations and fingerprints both
  definitions in each root. The historical pilot is enabled only for its
  canonical identity. E06 checks the complete resolved scenarios against the
  expected single edit and the unchanged sibling. It changes only the
  requested top-level number tokens in the referenced objectives file.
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
node --test tests/create-design-copy.test.cjs
```
