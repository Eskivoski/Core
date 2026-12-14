# E09 · Private scenario duration editor

Run from Core with Node 24, a stable, trusted Library root containing
`scenarios/` and `units/`, and a private output directory outside Library
and any served site. Choose a new HTML filename for each export.

```sh
node scripts/scenario-duration-editor.cjs LIBRARY_DIR SCENARIO_ID OUTPUT.html
node scripts/scenario-duration-editor.cjs ../Library midway-1942 ../design/midway.html
node scripts/scenario-duration-editor.cjs ../Library battle-of-britain-1940 ../design/britain.html
```

1. Set the browser download directory to a private folder **outside Library**
   or enable the prompt for each download. A local page can suggest a filename
   but cannot inspect or enforce the browser's save location.
2. Open the HTML directly with JavaScript enabled. The controls work offline.
   Type digits or use the minus and plus buttons. Tab moves between controls.
   Enter or Space activates a focused button.
3. Review the original and proposed values. **Reset** restores all original
   values and focuses the first field. At least one number must change.
4. Choose **Download proposal** and keep the downloaded
   `<scenario-id>-duration.json` with the matching source revision. Check the
   browser's downloads for completion. Pass the file and that same source to
   Core for validation and creation of a separate private design copy.

The editor reads one scenario using the Core selector and simulation. Only
the canonical historical air ID opts into the air pilot. The HTML embeds
the ID, the resolved definition SHA-256, the relevant numbers and the
editor's own resources. It has no server, dependency on Library at viewing
time, network access or automatic save. Keep the HTML and JSON private.
Regenerate the editor after a source change. The page cannot detect a stale
snapshot or guarantee that a proposal will be accepted.

## Download contract

Each download is one UTF-8 JSON object with exactly `schemaVersion` (1),
`scenarioId`, `baseDefinitionSha256` (Core's original `definitionFor` digest)
and `objectives`. The latter contains only the fields listed below.

| Scenario | Objective fields | Rules |
| --- | --- | --- |
| `midway-1942` | `fullMinutes` and `demoMinutes`, including an unchanged value | Whole minutes from 1 to 9,007,199,254,740,991. Demo may equal the full game. |
| `battle-of-britain-1940` | `rounds` | Whole rounds from 1 to 100. Rounds multiplied by the fixed points per round must fit in a safe integer. |

The score preview, balance, other objectives and scenario content stay out
of the proposal. The editor never writes back to Library or applies changes.
Core is responsible for final validation, including the source fingerprint.

## Verification

Point `E09_LIBRARY_DIR` at Library `6ab9810c555171619bfdcbc914edb0526456d0c6`
(or use `M04_LIBRARY_DIR` then `LIBRARY_DIR` as fallbacks). Run
`node --test tests/scenario-duration-editor.test.cjs` from Core.

Set `CHROME_BIN` to the Chrome executable and make `playwright` resolvable
for the two browser tests. Without that variable the browser tests skip.
Set `E09_AXE=1` with `axe-core` available to include automated accessibility
checks. For local evidence set `E09_OUTPUT` to an existing empty private
directory outside Library and the checkout. The tests save both HTML files,
actual downloads and screenshots there without overwriting existing files.

The tests cover invalid sources and paths, modified definitions, score
overflow, keyboard use, touch emulation, reset, invalid and unchanged
values, exact downloaded keys and offline requests at 320, 390 and 1440 CSS
pixels. Automated checks do not verify screen reader speech or physical touch.
