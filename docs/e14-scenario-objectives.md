# E14 · Scenario objectives panel

The private scenario editor loads `scripts/scenario-editor/objectives.js`
as a classic script with `objectives.css`. Render the panel in an empty
container with `data-panel="objectives"`. Call
`window.EskivoskiEditorPanels.objectives({ root, model, onChange })` with
the selected revision's validated, read-only model. Mounting replaces the
contents of that container.
When inlining these assets under a CSP hash, normalize line endings
before hashing them, as HTML parsing does.

## Editing

- **Midway** shows the engine's fixed victory conditions, including the
  Midway Airfield target. Full-game and demo minutes are positive safe
  integers. The demo can be as long as the full game. An edit to either
  field emits both values as `objectives: { fullMinutes, demoMinutes }`.
- **Battle of Britain** accepts 1–100 rounds and a positive safe integer
  number of points per round. Their product must be a safe integer. The
  panel shows the maximum, its original value, and the difference when
  the product changes. `objectives: { rounds }` and
  `balance: { pointsPerRound }` are emitted independently if edited.

Use ungrouped decimal digits starting with 1–9. The panel associates
validation messages with their fields and announces changes to the
messages. The callback receives `{ valid, changes, errors, summary }`
synchronously on mount, edits, and reset. Invalid input clears
`changes` and `summary` and marks the panel invalid. Valid input that
matches the source emits empty changes, errors, and summary. The shell
owns the scenario identity, definition digest, v2 proposal assembly,
and download. Core validates the proposal when applying it.

**Reset objectives** restores the values from the revision used to
mount the panel and moves focus to the first field. The returned
`reset()` method restores the same values and leaves focus with the
caller, so the shell can use it from its global reset control.

## Independent browser test

Use Node 24, Playwright, Chrome or Playwright Chromium, and a trusted
Library with both reference scenarios from the tenth-wave release. Make
Playwright available via `NODE_PATH` or Node's normal module resolution.
Run from the Core checkout.

```powershell
# Set these paths to the verified Library and to an existing scratch directory.
$env:E14_LIBRARY_DIR = $library
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
# Set CHROME_BIN for system Chrome.
# Set E14_AXE to 1 with axe-core available to check automated accessibility.
# Set E14_OUTPUT to an existing empty directory outside Core and Library for evidence.
node --test tests/e14-objectives.cjs
```

The test uses the real adapters to read the selected revisions and mounts
the panel in a test-only offline HTML container with a restrictive CSP.
It exercises keyboard, emulated touch, 320, 390 and 1440 px widths,
validation, exact numeric boundaries, and reset on disposable revisions
with different original values. It checks the payload that the shell
will consume. With `E14_OUTPUT`, the test writes screenshots and sample
v2 documents assembled from the emitted changes. The combined editor,
application of the v2 proposal, and playtest use the shell and proposal
tools covered by central integration.
The [duration editor](scenario-duration-editor.md) still produces the
existing v1 duration proposals.
