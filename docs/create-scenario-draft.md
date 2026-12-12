# Create a local scenario draft (E02)

Run the command from Core with Node 24. Use a disposable, writable Library
copy containing `scenarios/` and `units/`. The source and draft will live in
that copy and use its common unit catalog.

```text
node scripts/create-scenario-draft.cjs LIBRARY_DIR SOURCE_ID DRAFT_ID
node scripts/create-scenario-draft.cjs --help
```

Use a new scenario ID made of lowercase letters and digits, with optional
single hyphens or dots between groups. `midway-1942` is reserved for the
canonical scenario. Core also reserves `t05a-circuit` for its test adapter.
Choose a name that works as a directory on Windows and Linux.

## Reproduce the Midway example

In PowerShell, start in Core with `../Library-M04` pointing to a complete
Library `86f72bd` copy. Choose an unused path for the design copy.

```powershell
$sourceLibrary = (Resolve-Path ../Library-M04).Path
$designLibrary = Join-Path (Resolve-Path ..).Path 'Library-E02-design'
if (Test-Path -LiteralPath $designLibrary) { throw 'Choose an unused design path.' }
Copy-Item -LiteralPath $sourceLibrary -Destination $designLibrary -Recurse

node scripts/create-scenario-draft.cjs "$designLibrary" midway-1942 design-midway-draft
node scripts/validate-scenario.cjs "$designLibrary" midway-1942
node scripts/validate-scenario.cjs "$designLibrary" design-midway-draft
```

The creation command prints the path under `scenarios/design-midway-draft/`
and the two Core definition SHA-256 values. The standalone E01 checks report
the same values. The original M04 definition SHA-256 is
`b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de` and the
draft SHA-256 is `9c266d2d45ab14d9ae70cf9676d34b0da2bb92873c5b3dd9fa087761f2279ab5`.
To try the two definitions in one local Core
catalog, put this JSON in a private file and use the design copy as
`LIBRARY_DIR`. See the [Core catalog instructions](../server/README.md).

```json
[
  { "id": "midway-1942", "launchBase": "./" },
  { "id": "design-midway-draft", "launchBase": "design/" }
]
```

Edit the draft's data files in the design copy. Run
[E01](validate-scenario.md) again after any changes.

## Files and validation

E02 copies the source scenario directory. It updates the manifest ID, the
four manifest reference IDs (`deployment`, `balance`, `map` and `objectives`),
and the four corresponding asset IDs. Asset paths and ID suffixes come from
the source manifest. E02 reformats those five JSON files and copies companion
files byte for byte. It preserves version fields, names, localized text,
instance keys, and catalog type and visual references. Core derives qualified
instance IDs with the draft's namespace and resolves the original palette and
silhouettes from `units/`.

E01 checks both identities in staging with Core's production adapter selector
and content reader. The staging catalog entries are temporary hard links to
the shared catalog files. E01 has read-only access. E02 creates the destination
exclusively and moves the validated manifest in last. A filesystem or validation
error rolls back the directory created by this invocation and removes staging.

| Exit code | Meaning |
| --- | --- |
| `0` | A validated draft was created, or `--help` printed usage. |
| `1` | A path, existing destination, content check or filesystem operation failed. Read the stderr diagnostic. |
| `2` | The arguments are invalid. Check the usage and ID syntax. |

## Limits

E01 currently supports `aeronaval.midway` rules version `1`. Use ordinary files
and directories with hard-link support on the same local filesystem. Windows
catalog files must allow removal of their temporary links, so clear the
read-only attribute on the design copy before running if needed. Keep the
design copy stable during creation and let the command finish. A forced process
termination or power loss can leave a `.scenario-draft-*` staging directory or
an incomplete destination without `scenario.json`. Inspect those directories
before removing leftovers from the interrupted run.

The command works locally and leaves catalog configuration and publication to
the existing release workflow. E01's limits on play, balance, historical
accuracy, and presentation checks still apply.
