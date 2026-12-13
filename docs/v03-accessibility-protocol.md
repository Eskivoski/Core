# V03 accessibility review protocol

Use disposable local accounts, private temporary storage and an isolated browser profile. Never use real games. Record the exact Core, Website and Library commits, browser version, viewport, operating system, assistive technology and whether each input device is physical or emulated. Do not publish room identifiers, credentials, private projections or screenshots containing them.

## Automated checks

Use Node 24, Playwright, axe-core and Chrome. Set `CHROME_BIN`, `LIBRARY_DIR` and `WEBSITE_DIR` to the browser and the matching Library and Website source exports. Set `TEMP`, `TMP` and `TMPDIR` to a disposable private directory. Add the Playwright and axe-core installation to `NODE_PATH`. Execute:

```powershell
node --test tests/v03-revocation.cjs
node --test tests/v03-measure.cjs
$env:H04_JOINT = '1'
node --test tests/h04-browser.cjs tests/h06-browser.cjs
$env:M04_LIBRARY_DIR = '<Library-M04 source path>'
node --test tests/b08-browser.cjs
```

H04 and H06 require the current Library; H06 also requires Website. B08 exercises the actual Midway client using controlled organization responses and recovered synthetic counter states, not a complete server-side organization session. Set `H04_OUTPUT`, `H06_OUTPUT` and `B08_OUTPUT` to private evidence directories to capture views. Tests use dynamic loopback ports and remove temporary rooms. `v03-revocation.cjs` requires the current historical Library and checks both focus recovery from a removed private view and preservation of focus outside it. `v03-measure.cjs` requires both current source exports, Playwright and axe-core; setting `V03_OUTPUT` to an existing private directory records viewport screenshots and measurements. It samples German live views, target sizes, text contrast and 320, 390, 720 and 1440 CSS-pixel layouts. Its 2x CSS scaling probe is not native browser zoom: it does not change media-query viewport width. At 2x the Midway desktop layout clips the zoom row and the canvas can intercept the contrast control; this artificial probe must not be used as evidence of native zoom behavior. Test native browser zoom separately.

## Manual review

1. Start the isolated H06 pilot using `node tests/h06-run.cjs` with the same dependencies. Use two separate profiles and the test identities printed by the tool. Follow the prompts and discard the data on exit.
2. At 320, 390 and 1440 CSS pixels, inspect the visible chart and controls in both games. Inspect German and other long translations, normal and high contrast, chart zoom levels, browser zoom at 200%, selection, labels and alerts. Capture the viewport with no private identifiers. Record any clipping, overlapping text, unusable control or illegible counter.
3. With only a keyboard, traverse the controls in visual order. Inspect focus visibility, dialogs and return focus, chart navigation and zoom limits. Split, reassign and reunite available Midway units; inspect the review and feedback, the counter at each zoom and the read-only replay. Reopen the games and inspect results.
4. For the historical game, use each seat in its own profile. Select a group and sector, submit, wait for the other seat, resolve rounds, inspect the journal and reopen the result. Confirm the pending opponent selection and deployment are absent from the other view. Revoke a test seat while focus is within the view and check that the private view disappears and focus reaches the notice; also verify that focus outside the view is not stolen.
5. Repeat with a screen reader: record control names, roles, pressed and disabled states, selection summaries, turn announcements, notices, result and each side's resolved journal. Check the focus order and recovery audibly. An accessibility tree or automated audit alone is not a screen reader test.
6. Repeat touch actions on a physical phone and tablet when available, including scrolling, chart panning, zoom and small controls. Record actual device and browser. Browser touch emulation is separate evidence and does not establish physical-device usability.

Log failures with reproduction steps and a sanitized screenshot. Record separately what was not tested. No screen-reader or physical-device outcome is implied by the automated checks.
