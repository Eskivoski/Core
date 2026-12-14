# Compare a scenario and a local draft (E03 and E07)

Run the comparison from Core with Node 24. Each side takes a Library root
containing `scenarios/` and `units/`, followed by the scenario folder ID. Put
the reference first and the proposal second. Quote roots that contain spaces.

```text
node scripts/compare-scenarios.cjs BEFORE_LIBRARY BEFORE_ID AFTER_LIBRARY AFTER_ID [--historical-pilot] [--json]
node scripts/compare-scenarios.cjs --help
```

After [creating a draft](create-scenario-draft.md) in a disposable design copy,
compare its resolved definition with the original. The IDs can share a root.
To compare two Library revisions, pass separate roots. The IDs can match.

```powershell
node scripts/compare-scenarios.cjs "../Design Library" midway-1942 "../Design Library" DRAFT_ID
node scripts/compare-scenarios.cjs ../Library-e908087 midway-1942 ../Library-M04 midway-1942 --json
```

Replace `DRAFT_ID` with the ID created by E02. The second example reports the
resolved chart added in M04. Use a stable copy or checkout for each input during
the comparison. The command reads each input independently, writes only to standard
output and standard error, and starts no services or saved rooms.

## Compare private Battle of Britain revisions

Keep the canonical ID in both roots. Each root supplies its own scenario,
unit catalog, visual profiles and silhouettes. Run the command locally and
keep the report private because it includes both sides' deployments.

```powershell
$id = "battle-of-britain-1940"
node scripts/compare-scenarios.cjs ../Library $id "../Three rounds" $id --historical-pilot
node scripts/compare-scenarios.cjs ../Library $id "../Three rounds" $id --historical-pilot --json
```

By default the command accepts only `aeronaval.midway` v1. The flag also
allows the production selector to load `air.sector` v1 for this one ID.
It leaves Midway available and the test circuit disabled. Both inputs must
use the same ruleset and rules version. A mixed pair fails with
`incompatible-rules` after both inputs have passed validation.

For example, reducing four rounds to three at one point per round changes
only `/definition/objectives/rounds`. The two `scoring` summaries also show
the maximum falling from four to three. Each summary contains `rounds`,
`pointsPerRound` and their product `maximumPoints`. The derived total
does not add a second change.

| Air category | What to check |
| --- | --- |
| `objectives`, `scoring` | Round count and points awarded per round in the balance file. |
| `bases`, `sectors` | Named locations, coordinates and base ownership under `/definition/map`. |
| `composition`, `catalog` | Aircraft group IDs and types under `/definition/deployment/aircraft`, and the resolved types and capabilities. |
| `affiliation-assignment` | Group side, base and historical affiliation, including resolved counter origins. |
| `representation` | Designations, labels, resolved profile IDs and colors, SVG view boxes and ordered paths. The trace's `silhouetteKey` is the catalog type ID. |
| `order` | ID lists at `/deploymentOrder/aircraft`, `/mapOrder/bases` and `/mapOrder/sectors`. |

Core ignores JSON whitespace and object key order. It retains list order
in the fingerprint. The comparison pairs groups and locations by ID, so
reordering alone changes only the corresponding order lists. Additions
and removals also affect those lists. The air simulation validates the
assignments directly. Its report needs no Midway `/initial` snapshots.

## Interpret the report

Both sides go through the production content reader, adapter selector and
simulation constructor. The report shows the original Core definition
SHA-256 for each input. A changed fingerprint means the resolved definition
changed, even when the change affects only presentation or order.

For Midway, the comparison recognizes the namespace rewrite used by E02. It checks the
manifest ID and the IDs of all four scenario-owned assets in both their
references and their loaded content. Asset ID suffixes must match for the
rewrite to count as identity. File references, scenario version, text, catalog
IDs and instance IDs are compared as content. The instance table records the
scenario ID, catalog type ID, Core qualified instance ID and resolved artwork
key on each side. Pairing uses the unqualified instance ID, so a renamed
instance appears as a removal and an addition. A namespace-only result describes
the shape of the changes. It does not authenticate the draft's origin.

- Deployment covers starting positions and rosters, group counts, opening
  settings and entry order. The initial snapshots come from the production
  engine for each enabled mode and host side, during setup before play starts.
  They include resolved sides and the groups' initial base, home and origin.
- Catalog and representation cover type references, resolved unit definitions
  with scenario overrides, labels, historical counters, palettes and extracted
  silhouettes. The artwork keys index the resolved silhouettes. The shared
  carrier silhouette also appears under `carrier`.
- Objectives, balance, chart and rules cover the data read from the package,
  including time limits, supported modes, map dimensions, zones and chart
  layers. Initial snapshots can show downstream changes from those settings.
- `unclassified` flags differences for manual review when either family has no
  classification for a field. It also covers a Core fingerprint difference
  left over when matching namespaces and comparing all reported fields.

The text report shows counts and up to five examples per category. It lists
every unclassified path. Use `--json` for complete values and instance traces.

## Exit codes and JSON v1

| Exit code | Meaning |
| --- | --- |
| `0` | Both definitions were accepted and compared, or `--help` printed usage. |
| `1` | An input or the comparison was rejected. |
| `2` | The invocation was invalid. |

With `--json`, stdout contains one object with `schemaVersion: 1` and `ok`.
On success, `before` and `after` contain `scenarioId`, `version`, `ruleset`,
`rulesVersion` and Core's `definition` (`schemaVersion` and `sha256`). `result`
is `identical` for the same resolved definition, `identity-only` for an E02-style
namespace rewrite, or `changed` when anything else needs review. A valid
comparison with changes still exits `0`. Automation can require a particular
`result` in addition to checking `ok`.

`identityChanges` and `changes` contain `path`, `before` and `after`. A missing
value omits that side's property. Explicit JSON null remains a value. Entries
in `changes` also carry `category`. The paths use JSON Pointer escaping and
refer to the comparison data. `/definition` contains the resolved data with
deployment entries keyed by instance ID. `/deploymentOrder` holds the original
entry order, while `/initial` is keyed by mode, host side, roster and instance
ID. The array `instances` is sorted by instance ID, and a missing side of an
instance trace is `null`. Object order in the inputs and absolute roots do not
affect a successful JSON report.

On rejection, `ok` is false and `error` contains a `code` and `message`. An
input error includes `side` and `scenarioId`, and a Library-relative `file`
when available. The tool stops at the first rejection. Errors omit the
comparison result, changes and instance table.

## Scope and regression

The report covers the resolved scenario. It does not inventory companion files,
unused catalog data, unconsumed SVG markup or formatting. Use a file diff for
those checks. Review play, balance, historical accuracy, accessibility and
presentation before release. The command compares both packages with the current Core
code. See the [revision check](check-scenario-revisions.md) for saved-room
compatibility and activation rehearsal.

Run all cases with `LIBRARY_DIR` set to the pre-chart Midway definition
(`e908087`) and `M04_LIBRARY_DIR` set to Library `6ab9810`, which includes
both M04 and the historical pilot. With only `LIBRARY_DIR` set to `6ab9810`,
the two-release cases are skipped. Older roots without the pilot skip the
air cases. The tests launch the comparison with filesystem writes denied
and check the input trees byte for byte before and after each run.

```text
node --test --test-concurrency=2 tests/compare-scenarios.test.cjs tests/validate-scenario.test.cjs tests/create-scenario-draft.test.cjs tests/preview-scenario.test.cjs tests/h02-historical-air.test.cjs
```
