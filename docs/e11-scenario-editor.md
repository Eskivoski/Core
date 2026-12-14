# E11 · Private scenario editor

Use Node 24 and a stable Library revision containing `scenarios/` and `units/`.
Run from Core with a private output directory that already exists outside
Library and any served site. Pick a new filename on every run.

```sh
node scripts/scenario-editor.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html
node scripts/scenario-editor.cjs ../Library midway-1942 ../design/midway.html
node scripts/scenario-editor.cjs ../Library battle-of-britain-1940 ../design/britain.html
```

The generator needs the selected composition panel and the objectives panel
in the same Core tree. **The isolated E11 branch intentionally fails generation
until the corresponding files are present.** There is no fallback editor.

| Scenario | Composition in `scripts/scenario-editor/` | Objectives in the same folder |
| --- | --- | --- |
| `midway-1942` | E12 `midway.js` and `midway.css` | E14 `objectives.js` and `objectives.css` |
| `battle-of-britain-1940` | E13 `air.js` and `air.css` | E14 `objectives.js` and `objectives.css` |

## Design a variant

1. Open the HTML directly in Chrome with JavaScript enabled. Both sides are
   visible. Keep the file private. The page works offline and needs no server.
2. Use **Composition** and **Objectives** to move between the two panels.
   Change either or both. **Review** jumps to the summary. Correct any
   errors before downloading. **Reset all** restores both panels to the
   revision in the HTML. Reloading discards unsaved work.
3. Choose **Download proposal** and save `<scenario-id>-proposal.json`
   outside Library. The browser controls the save location. Check the
   browser's downloads for completion.
4. Keep the proposal with the exact source identified by the footer.
   The page cannot detect a newer revision on disk. Regenerate the editor
   after switching revisions. Applying a proposal requires a v2-capable
   Core writer and a separate, new destination.

The [E09 duration editor](scenario-duration-editor.md) still produces v1.

## Page and panel contract

The generator selects the real adapter with the private air pilot enabled
only for its canonical ID, creates the simulation and uses `definitionFor`
on the selected source. Midway takes each side from its assigned surface
base, colors from its resolved counter and finite path segments from
Core's canvas artwork. The shell reconstructs the aircraft path in the
Midway view box, excluding any surrounding SVG markup. The air model joins
both private opening projections in deployment order and uses the adapter's
rebuilt images. Only the selected model fields enter an escaped JSON data
block. The CSP allows the hashed local scripts and styles and data images.
The sibling panel scripts are trusted Core code. Use text nodes for labels
and CSS properties for colors. Avoid inline handlers or style attributes.

Both `[data-panel]` roots exist before mounting. Each classic script registers
`window.EskivoskiEditorPanels[key]`, creating the registry if needed. The key
matches its filename stem. The function takes `{ root, model, onChange }` and
returns `{ reset() }`. Scope CSS to the matching root and use `type="button"`.
The shared model is recursively frozen.

- `scenarioId`, `baseDefinitionSha256` and `family` (`midway` or `air`) identify the source.
- Midway `objectives` contains `fullMinutes`, `demoMinutes` and `airfieldVictoryTarget`.
  Air `objectives` contains `rounds` and air `balance` contains `pointsPerRound`.
- `bases` holds `{ id, side, label }` for assigned Midway bases or all air bases.
- `groups` holds `id`, `typeId`, `side`, `base`, `label`, `designation`, `affiliation`,
  `face`, `ink` and a static base64 SVG data URL in `silhouette`. Midway also
  has `count` and `demoCount` where the latter already exists.

Emit `onChange({ valid, changes, errors, summary })` synchronously on mount,
edit and reset. Each event replaces the panel's entire previous state.
`valid` is boolean. `errors` and `summary` are arrays of plain English strings.
Emit `changes: {}` when unchanged or invalid. An invalid state has at least
one error. Both panels must be valid with at least one effective change
between them. Missing registration, missing initial state and failed resets
block downloading.

## Proposal and integration checks

The UTF-8 JSON object has `schemaVersion: 2`, `scenarioId`,
`baseDefinitionSha256` and only the changed sections below. The writer must
validate the whole file and its source again before applying it.

| Section | Contents |
| --- | --- |
| Midway `groups` | Changed entries in source order. Each includes `id`, `count` and exactly the original presence of `demoCount`. A demo may have more aircraft. |
| Air `aircraft` | Complete final list. Retained entries use `{ id, base }` in source order. Append trial groups with `{ id, from, base, designation }` using a source template and a same-side base. |
| `objectives` | Both Midway minute values or air `rounds`. The fixed victory target stays in the source. |
| Air `balance` | Only `pointsPerRound`. It may change independently of `rounds`. |

For central review, assemble the recorded E11–E14 commits in one isolated
Core tree. Generate both pages with the commands above using Library
`6ab9810c555171619bfdcbc914edb0526456d0c6`. Open the **newly generated**
files. In each, check the two registry keys, rendered counters and lack of
external requests or CSP errors. Check keyboard focus, touch and widths of
320, 390 and 1440 CSS pixels. Try each panel alone, then both. Clear one
panel, introduce and correct an error in the other, and verify **Reset all**.

- In Midway change both counts of `yorktown-wildcat-1` to 12, leave the
  second VF-3 unchanged, and set the demo to 1 minute and the full game to 3.
- In Battle of Britain retain both groups, copy `raf-504` as `raf-trial`
  with designation `Trial B` at `hendon`, and select 3 rounds and 2 points per round.

With E15 present, run `node scripts/create-design-copy.cjs SOURCE_LIBRARY PROPOSAL.json NEW_LIBRARY`
for each actual download. Repeat against the new source in each editing
order and check the other scenario's fingerprint. Use E16 for the separate
Play rehearsal. A shell test alone does not establish that integration.

## Independent tests

```sh
node --test tests/e11-scenario-editor.test.cjs tests/e11-browser.test.cjs
```

Set `E11_LIBRARY_DIR` to the Library revision above, or use `M04_LIBRARY_DIR`
then `LIBRARY_DIR` as fallbacks. Set `CHROME_BIN` and expose `playwright`
to Node for the browser tests. Without Chrome those tests skip. Set
`E11_AXE=1` with `axe-core` available to run accessibility checks.
For captures, set `E11_OUTPUT` to an existing empty private folder outside
Library and Core. Evidence files are created exclusively.

The tests copy the generator, shell, server and engine into a temporary
directory and install minimal test panels there, even when the real modules
are available. Generated test pages demonstrate the contract and actual
downloads. They do not exercise the production panels. Automated checks
cover emulated touch and cannot verify physical touch or screen reader speech.
