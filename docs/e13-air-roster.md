# E13 · Air groups in the private scenario editor

The Battle of Britain panel shows the opening groups of both sides. Keep
the editor and its output private. The source refers to the selected
definition, which may itself be a designer draft.

## Edit a roster

1. Find the source group under RAF or Luftwaffe. Check the ID above
   the aircraft name. Two counters may share a type and designation.
   Expand **Unit references** to compare catalog type, source instance,
   designation, original base, resolved colors and draft assignment.
   The full labels remain available beside the compact counter.
2. Choose **Add trial group** on that source. Focus moves to **Group ID**.
   Enter a new ID such as `raf-trial` and give the trial its own designation
   such as `Trial B`. The new group starts at the source base even if you
   already moved the original. It inherits the source type, side,
   affiliation and visual profile. All changes are designer decisions.
3. Use **Assigned base** to move an original or a trial. Only bases on its
   side appear. The reference has just Hendon for RAF and Calais for
   Luftwaffe, so both assignments are fixed there.
4. **Remove** excludes a group and moves focus to **Restore**. To replace
   the only group on a side, add its replacement first. Removed originals
   remain available as templates. Restore brings the group back with its
   edits and rechecks them. Resetting the editor discards all local edits.

Use lowercase ASCII letters and digits for IDs, with optional single dots
or hyphens between parts. All source IDs stay reserved, even when removed.
Active trial IDs must be unique across both sides. Designations follow
Core's 1–24 Unicode code point rule, excluding category C and leading or
trailing whitespace. Fix all marked fields before exporting a proposal.

## Integration

Load the scoped CSS and classic script under `scripts/scenario-editor/air.*`
in the offline editor. Call `window.EskivoskiEditorPanels.air({ root, model,
onChange })` with a dedicated `data-panel="air"` root. Supply the validated
air model in deployment order, including both sides' resolved groups,
base labels, colors and rebuilt static SVG data URLs. The shell selects the
canonical scenario and supplies the scenario ID and definition digest.

Mounting, each edit and the returned `reset()` synchronously replace panel
state with `{ valid, changes, errors, summary }`. Invalid or unchanged
rosters produce empty changes. A valid edit produces only `aircraft` for
proposal v2. Retained originals use `{ id, base }` in deployment order.
Trials follow in creation order as `{ id, from, base, designation }`.
The template ID always references a source instance. Removing a trial
omits it entirely. Restoring it retains its position. The shell owns the
envelope and download. The copy tool must independently validate the
source digest, roster and references before applying the proposal.

## Repeat the standalone checks

Use Node 24, Chrome and Playwright available to Node. Point
`E13_LIBRARY_DIR` at the reviewed Library containing the air pilot
(`6ab9810c555171619bfdcbc914edb0526456d0c6`). The fallback is
`M04_LIBRARY_DIR`, then the test suite's Library. Set `CHROME_BIN` to
enable browser checks. Set `E13_AXE=1` with axe-core installed for
accessibility checks. Optionally point `E13_OUTPUT` at an empty private
directory outside all repositories and the source.

```powershell
node --check scripts/scenario-editor/air.js
node --test tests/e13-air-roster.test.cjs
```

The test host uses the real private projections, a frozen model, hashed
script and style policies, and offline Chrome at 1440, 390 and 320 px.
It also loads disposable copies with extra authorized bases and matching
source counters. Optional output includes screenshots and a composition
sample wrapped by the test host. The full editor download and the copy
and Play workflow require the combined integration checks.
