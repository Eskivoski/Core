# T06G · Interactive Midway counters

## Run the exercise

From Core with Node 24, point to a complete Library M04 checkout. Keep the system temporary directory outside Core. If both Library variables are present, `M04_LIBRARY_DIR` takes precedence.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
node tests/t06g-run.cjs
```

Open the two private URLs in separate tabs. The [launcher](../tests/t06g-run.cjs) binds to 127.0.0.1 on an ephemeral port. Each run creates a fresh temporary room. Ctrl+C closes the server and removes that room. Reload a tab while the server is running to recover its saved view. Keep the links private.

1. As Ada, choose either VF-3 counter on the chart or in **Units**. The first and second Yorktown deployments are independent. In **Split unit**, select any nonempty proper subset of the numbered elements. Submit the order. The new child is selected. Open **Identity & members** to inspect its instance ID, entry, parent and members.
2. Choose **Request reassignment** for the child and request Midway. Reload during the wait. The counter still reads Yorktown until the server confirms the assignment after about 12 seconds. The sibling remains at Yorktown. Zoom out three times and back. The roster retains the part numbers even at icon scale.
3. Select the other part and request Midway as well. After confirmation select a source with at least two elements, choose **Reorganize parts**, select the destination and move a subset. For **Reunite parts** the destination survives and the source retires. Reuniting the entire entry clears the fraction.
4. Use **History** to revisit the split, each effective assignment, the transfer and the reunion. Select **Live** to resume. In Bea's tab split the single Akagi entry. Only that perspective gains a frame. Bea has one exercise base, so reassignment is unavailable.

The roster buttons, native selects, checkboxes and submit button support keyboard navigation. Use Tab and Shift+Tab to move, arrow keys in a select, Space to check a member and Enter to submit. A tap can also pick a painted counter. The roster remains available when the chart is too dense to draw every counter.

On clients with B07, use **Contrast** beside the zoom controls. At narrow widths the button shows a half-filled circle and keeps its accessible name, **High chart contrast**. The fixture includes the client's own button before the chart script runs. Midway handles the preference and repaint. Earlier clients omit this button.

## Boundaries

- [The server](../tests/fixtures/t06g/server.cjs) grants a simulated participant through a random link fragment supplied as a bearer token. A fresh server issues fresh links. Each participant may read their own exercise history throughout play. This is separate from production authentication, revocation and end-of-game access.
- [The authority](../tests/fixtures/t06g/authority.cjs) calls [T06E](../tests/fixtures/t06e/midway.cjs) directly. T06E opens the versioned T06B room, invokes the T06A model and projects each authorized counter through Midway. The private roster and allowed bases come from the validated exercise definition. Only the server can call `confirmAssignment`. The real pending event survives recovery without changing a counter or adding a visible frame.
- The [T06C](t06c-command-authority.md) authority is specific to Paper Sky. This adapter uses its seat-local revision and request ID conventions. One pending request blocks further orders on that seat. Exact retries return `admitted: false` and the current view. An altered retry or stale revision returns 409. Invalid orders including foreign references return 422. Split, transfer and reunion take effect synchronously. Each request runs against a recovered snapshot. One process publishes the private T06B binary and retry records together by renaming a checkpoint. Only use a trusted temporary directory with one writer. This does not test concurrent server processes or long histories.
- [The chart adapter](../tests/fixtures/t06g/chart.cjs) inserts an early return in an in-memory copy of the Midway client before game handlers and network startup. It supplies read-only frames to the existing `renderMap`, counter markup and hit testing, and substitutes a scale display for the live navigation toolbar update. The viewport, projection, marker layout, counter painter, text, styles for the faces and Library artwork are reused. The browser test uses [T06F's observer](../tests/fixtures/t06f/canvas.cjs). Changes to the client hooks should be reviewed alongside this fixture.
- Member IDs, airborne positions, headings, timer and permissions are exercise inputs. Positions are illustrative and can change with roster order. Time in each perspective stays at zero. Compatibility follows the fixture's same-entry and same-assignment checks. Historical grouping criteria and costs remain open. No gameplay action, production endpoint, scenario content or shared fixture changes here.

## Checks and captures

With Playwright resolvable by Node and Chrome installed, run the focused set from Core. The browser exercises skip without `CHROME_BIN`.

```powershell
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:T06G_OUTPUT = Join-Path $env:TEMP ("t06g-views-" + [guid]::NewGuid())
node --test --test-concurrency=1 tests/t06e-midway.test.cjs tests/t06f-browser.cjs tests/t06g-server.test.cjs tests/t06g-browser.cjs
```

Omit `T06G_OUTPUT` to skip writing evidence. To run the [three-release regression](../server/README.md#full-regression-with-three-library-releases), append `tests/t06d-browser.cjs tests/t06f-browser.cjs tests/t06g-browser.cjs` to that command. The HTTP tests run in the default glob.

| Browser input | Entry and selected member numbers | Split | After transfer | Survivor |
| --- | --- | --- | --- | --- |
| Keyboard, 1440 × 900 | yorktown-wildcat-1 · 2, 4, 7, 11 | 9 + 4 | 8 + 5 | 13 |
| Emulated touch, 390 × 844 | yorktown-wildcat-2 · 1, 3, 6, 8, 12 | 7 + 5 | 6 + 6 | 12 |

The [browser test](../tests/t06g-browser.cjs) holds and releases the private timer callbacks to inspect a pending reload deterministically. The [HTTP tests](../tests/t06g-server.test.cjs) also reopen a checkpoint in a fresh server and use a real timer. The browser checks the full recovered frames against each live view, fraction position, origin, assignment, stable IDs, rejected orders and zoom round trip. Geometry allows less than one millionth of a CSS pixel of floating-point drift. View data must match exactly.

The output directory contains full-page PNGs named by width, player and stage, plus `observations.json` with the browser version, projected units, roster and canvas measurements. Compare `390-ada-pending.png`, `390-ada-confirmed.png` and `390-ada-reunited.png`. Ada's six saved frames and Bea's two can also be inspected individually. These checks cover English Chrome with emulated touch. Physical devices, other engines and manual screen reader use remain untested.

The browser test checks startup errors, roster loading and keyboard order on both client versions. With B07 it toggles contrast on and off after the split and in each seat's second saved frame. A sampled sea pixel must change and return to its original color. The painted counter measurements, roster, selection, frame and authorized view must remain identical. Compare the additional `-high` and `-standard` captures in a separate output directory.
