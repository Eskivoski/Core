# Validate a local scenario before publication

Run the check from the Core revision you plan to use with a local Library
checkout or a stable copy. Use Node 24. Pass the Library root containing
`scenarios/` and `units/`, followed by the folder ID inside `scenarios/`.

```text
node scripts/validate-scenario.cjs LIBRARY_DIR SCENARIO_ID [--historical-pilot] [--json]
node scripts/validate-scenario.cjs --help
```

By default, the check accepts Midway (`aeronaval.midway`, rules version `1`).
Core's content reader and Midway adapter check references, IDs, demo and
full rosters, the optional chart and silhouettes. Add `--historical-pilot`
to also accept Battle of Britain under its canonical ID
`battle-of-britain-1940` (`air.sector`, rules version `1`). The command uses
the production selector and initializes the selected simulation in memory.
The circuit fixture remains outside the validator's supported families.

The command reads the package as data and leaves it untouched. It starts no
service and uses no saved rooms. Use the [M05 revision check](check-scenario-revisions.md)
to rehearse activation or rollback with a catalog and sample saved rooms.

## Valid examples

Assume three complete Library copies in `../stage`. The examples work in
PowerShell and other shells that accept double-quoted paths.

```powershell
node scripts/validate-scenario.cjs "../stage/Library-M04" midway-1942
node scripts/validate-scenario.cjs "../stage/Library-e908087" midway-1942 --json
node scripts/validate-scenario.cjs "../stage/Library-release9" battle-of-britain-1940 --historical-pilot --json
```

The first example reports a valid scenario and Core definition SHA-256
`b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de`.
The earlier package at Library `e908087` has no chart descriptor and also
passes and returns the following JSON report.

```json
{
  "ok": true,
  "scenarioId": "midway-1942",
  "version": 1,
  "ruleset": "aeronaval.midway",
  "rulesVersion": 1,
  "definition": {
    "schemaVersion": 1,
    "sha256": "f803bcc05c2db6a54c3f75b8db08931e40d857d123da1225719dcc59143b43fd"
  }
}
```

Record `definition.sha256` with the release. Core computes it from the resolved
definition, including the loaded artwork shapes. A content edit can change the
fingerprint while the declared `version` stays the same.

In the ninth-wave Library export, Midway has the same fingerprint as M04.
Battle of Britain's fingerprint is
`e00ba146cc212075a2c6c1bf1fefa450202915d0298dc00a99495ee4b6676b75`.
A private Library copy can keep both scenario IDs and versions while changing
their resolved fingerprints. Run the check against that copy's Library root.

## Fix a failure

In a disposable copy at `../stage/Midway-missing-unit`, change the first
entry's `typeId` in `groups` inside
`scenarios/midway-1942/deployment/units.json` to `test.missing-unit`.

```powershell
node scripts/validate-scenario.cjs "../stage/Midway-missing-unit" midway-1942 --json
```

This example exits 1 with the following report.

```json
{
  "ok": false,
  "scenarioId": "midway-1942",
  "error": {
    "code": "invalid-content",
    "message": "Unknown unit ID: test.missing-unit",
    "file": "scenarios/midway-1942/deployment/units.json",
    "field": "surface[].typeId or groups[].typeId"
  }
}
```

Restore the intended catalog reference, then run the check again. For a
missing file, restore it or correct the reference. For a roster error, check
the deployment named in the message, including the demo flags where relevant.

For Battle of Britain, use `scenario.json` to check the scenario ID, ruleset,
rules version and `local` mode. Check `aircraft` and its base assignments in the
referenced deployment, and `bases` and `sectors` in the referenced map. Core
accepts `rounds` from 1 through 100 in the objectives. `pointsPerRound` in the
balance must be a positive safe integer and `rounds * pointsPerRound` must
also be a safe integer.

Paths in the diagnostic are relative to the Library root. A diagnostic may
omit `file` or `field` when Core's error does not identify a source precisely.
The check stops at the first failure. Fix it and repeat until the check passes.

| Exit code | Meaning |
| --- | --- |
| `0` | The content reader and adapter accepted the scenario and Core computed its fingerprint, or `--help` printed usage. |
| `1` | The check failed. Read the reported content, family, JSON or file error. |
| `2` | The invocation was invalid. Check the two positional arguments and supported flags. |

With `--json`, the command prints one JSON object to stdout for successes
and failures. Invalid arguments can omit `scenarioId`. For automation,
require exit `0` and `ok: true`. Use `error.code` to distinguish
`invalid-arguments`, `unsupported-family`, `missing-file`, `read-error`,
`invalid-json` and `invalid-content`. The default text format prints failures
to stderr. `--help` is a standalone invocation with plain-text output.

## Publication checks still needed

A pass covers the checks that the current Core reader and adapter perform.
Review unvalidated content fields and check balance, historical accuracy,
visual legibility, accessibility and play in each intended mode separately.
Run the catalog, deployment and saved-room checks for the planned release.

To run the regression examples with known releases, set `LIBRARY_DIR` to the
complete Library `e908087` package and `M04_LIBRARY_DIR` to the complete
Library `86f72bd` package. Set `E05_LIBRARY_DIR` to the ninth-wave Library
export at `6ab9810c555171619bfdcbc914edb0526456d0c6` to run the historical
reference and invalid-content cases. Run the tests from Core.

```text
node --test tests/validate-scenario.test.cjs
```

The two-release assertion is skipped when `M04_LIBRARY_DIR` is unset. The
historical reference cases are skipped when `E05_LIBRARY_DIR` is unset.
Validator processes in the tests have read permission for Core and the
disposable Library copy. Node denies their file writes. The tests also check
the copies' files byte for byte and verify that E02 rejects the reserved
historical ID when creating a Midway draft.
