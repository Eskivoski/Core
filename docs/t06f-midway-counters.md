# T06F · Midway subdivision rendering

Run the browser exercise from Core with Node 24, Playwright and Chrome.
Choose a complete Library M04 checkout. In the [three-release regression](../server/README.md#full-regression-with-three-library-releases),
the test process uses `M04_LIBRARY_DIR` for both the pilot and T06E. Append
`tests/t06f-browser.cjs` to that command. For M04 alone, leave
`M04_LIBRARY_DIR` unset and use the following PowerShell commands.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:T06F_OUTPUT = Join-Path $env:TEMP ("t06f-" + [guid]::NewGuid())
node --test --test-concurrency=1 tests/t06e-midway.test.cjs tests/t06f-browser.cjs
```

Without `CHROME_BIN` the browser test skips. Omit `T06F_OUTPUT` to check the
same assertions without writing evidence. Use a fresh directory outside Git.
Only the US seat produces files. The chart PNGs use CSS pixels. The
`-shell` and `-row` images include the surrounding controls or selected list
entry. `measurements.json` records the browser version, resolved scenario
hash, observed counters, text, sampled ink, selection, rows and replay index.
Instance UUIDs vary on each run.

## Boundaries

- Two local test accounts join one disposable pilot room on loopback.
  [The fixture](../tests/fixtures/t06f/session.cjs) checks each opening
  counter against that seat's response. A separate T06E exercise uses the
  same room ID in its own temporary directory. Only the exercise receives
  the simulated human orders and confirmations.
- The browser receives seat-specific local state and replay responses. Each
  uses the T06E projections, effective bases and membership counts. The
  fixture adds synthetic airborne positions and headings near the center
  of the test camera so the chart can display the counters together. It
  uses the current member count for both count fields and a simulated end
  state to open the replay controls. The original island group stays on
  the ground. No external requests or browser orders are allowed.
- The pending request survives recovery and leaves both parts at Yorktown.
  Confirmation moves the child to Midway. After both assignments take
  effect, one element moves from the parent to the child. The child
  survives reunion. The second Yorktown entry keeps its separate identity
  and never takes a fraction. The recovered six-frame replay is checked
  against live snapshots and rewound to the split. The other player has
  one unchanged frame. Even the full-view selector only receives that
  seat's data. This tests private exercise projections. It does not test
  production authorization for finished games.
- [The observer](../tests/fixtures/t06f/canvas.cjs) wraps the existing
  counter painter in the local client response. It records text metrics,
  path identity, colors and hit regions. It reads a bitmap copy of the
  finished canvas to avoid repeated readback on the production context.
  At each width, the confirmed chart must match a second capture with the
  original client byte for byte. The comparison uses the same browser and
  session. There are no cross-platform golden files.

## Checks

At 320 × 740 and 390 × 844 with touch emulation and at 1440 × 900 with
keyboard and mouse, the [test](../tests/t06f-browser.cjs) uses real zoom,
centering, selection and replay controls. Zooming out to icons and back
preserves the projected IDs, counts, assignment, numbering, selection and
frame. The list still shows the fraction at icon scale. The chart can fall
back to a compact counter for the independent second entry at close zoom.

| Measurement in this scene | Compact | Close, narrow / wide |
| --- | --- | --- |
| Minimum face in CSS pixels | 68 × 62 | 104 × 100 / 112 × 108 |
| Minimum name, fraction and base font sizes | 13, 12, 13 | 18, 15, 15 / 19, 15, 16 |
| Minimum interior silhouette extent and ink pixels | 15 × 15 and 80 | 30 × 30 and 300 |

The fraction shares the identifier's baseline. Its ink must leave at
least 3 px after the name, 4 px above and 4–10 px on the right. Every
line needs at least 25 visible ink pixels. The silhouette must have two
clear rows on each side inside the space between the text bands. Pixels
closer to the ink than the face in RGB count as ink. Profile contrast
must reach 4.5 to 1. The checks include list geometry, accessible labels,
historical origin in the selected detail, Library artwork and face colors,
clipping and marker overlap. These are regression thresholds for this
fixture. They do not measure human reading performance or establish
historical positions, costs, grouping rules or new Midway actions.
