# E17 · Prepare a private Midway draft from one scenario

Use Node 24 and a trusted Library with the shared unit catalog, visual
profiles, artwork and `scenarios/midway-1942/`. Run from Core. Set
`$library` and `$work` to existing, separate directories. Keep the work
directory private, outside Core, Library and any served site. The editor,
preview and comparison contain both sides.

## Edit, prepare and verify

1. Generate the [editor](e11-scenario-editor.md) and open the HTML locally.

   ```powershell
   $id = "midway-1942"
   $editor = Join-Path $work "editor.html"
   node scripts/scenario-editor.cjs "$library" $id "$editor"
   ```

2. Find `yorktown-wildcat-1` under **Composition**. Set the full and demo
   quantities to 11 and 10. Leave the second VF-3 unchanged. Under
   **Objectives**, set the demo to 300 minutes and the full game to 400.
   Review the changes, choose **Download proposal** and save the JSON in
   `$work`. These values are for a private test.
3. Choose a fresh output directory under `$work`. Check each exit code
   before continuing.

   ```powershell
   $proposal = Join-Path $work "$id-proposal.json"
   $trial = Join-Path $work "trial"
   node scripts/prepare-playtest.cjs "$library" "$proposal" "$trial" --single-scenario $id
   if ($LASTEXITCODE) { throw "Preparation failed" }
   $draft = Join-Path $trial "Library"
   node scripts/validate-scenario.cjs "$draft" $id --json
   if ($LASTEXITCODE) { throw "Validation failed" }
   node scripts/scenario-editor.cjs "$draft" $id (Join-Path $work "revised.html")
   ```

4. Match the Core definition from validation and the regenerated editor
   footer to `receipt.json` → `changed.after.definition.sha256`. Review
   `comparison.json` and `preview.html`. The ID, version, ruleset and rules
   version stay fixed. For the example, expect four definition changes plus
   the corresponding starting quantities for both host sides in demo, AI
   and PvP. Check both quantities and durations in the regenerated editor.
5. Give a single-scenario launcher **only** the new `trial/Library/` path.
   Keep the reports, editor and download private. Use separate saves for
   this revision. To edit again, start from the revised HTML, prepare
   against the revised Library and choose a new destination.

## Command contract

- `--single-scenario SCENARIO_ID` follows the three paths. Its ID must
  match the validated proposal and the source manifest. The writer checks
  the base fingerprint and accepts the existing [v1 duration and v2
  composition formats](create-design-copy.md). For a copy alone, run
  `node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY --single-scenario midway-1942`.
  [Preparation](e16-prepare-playtest.md) already invokes this writer.
- The scoped inventory skips other scenario trees before visiting their
  files. Source checks still cover the selected tree and shared catalog.
  Core resolves the adapter, builds the simulation and reloads the copy.
  The writer compares the resolved definition to the expected edit and
  checks the output inventory byte for byte. Use stable directories,
  independent files and new destinations. Linked inputs in scope,
  overlapping paths and stale proposals fail.
- Preparation validates the source and copy, compares definitions and
  checks the preview. The final receipt has `schemaVersion: 2`,
  `scope: "single-scenario"`, `changed.before`, `changed.after`, the proposal
  version and byte digest, and the two report digests. It omits `unchanged`.
  A failed preparation can leave incomplete output without a receipt.
  Inspect it and retry with a fresh name.
- Without the option, both commands still require both scenarios and
  verify the unchanged sibling. Preparation keeps its v1 receipt and
  optional `--play WEBSITE_DIR`. The two options are mutually exclusive.
  A failed default run never retries with a narrower scope.

## Repeat the E17 checks

Use the charted Midway definition from Library
`00ed36102d7815570edfbf25724b50d47bd74ef4`. For the browser test, expose
Playwright to Node and set `CHROME_BIN` to the Chrome executable.
`E17_OUTPUT` optionally preserves the real download, change summary,
editors and verified trial in a new private directory.

```powershell
$env:LIBRARY_DIR = $env:M04_LIBRARY_DIR = (Resolve-Path $library).Path
$env:CHROME_BIN = $chrome
$env:E17_OUTPUT = Join-Path $work "download-check"
node --test --test-concurrency=1 tests/e17-single-scenario.test.cjs
```

Without Chrome configured, the browser case skips. The other tests cover
the explicit scope, v1 and v2, error handling, Core reload and the default
failure when a required scenario is missing. The example changes the Core
SHA-256 from `b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de`
to `9f41a5de010cccee154fcaa8680079f44c2769df4510c82a3409f41a45c7c0e1`.
No launcher or Website is needed for these checks.
