# Reading the Midway chart (B06)

The [B05 controls](midway-map-navigation.md) keep their layout, focus behavior
and shortcuts. Focus the map to read the current perspective and view before
the keyboard instructions. Use the arrow keys to move the enlarged view. Home
returns to the overview. The Units list still provides **Back to map**.

## Information and timing

- The canvas description uses the player's translated side or the current
  replay heading. At the default camera position it reports the overview.
  Otherwise it gives the zoom as a localized whole percentage of the fitted
  view and locates the center in one of nine broad areas of the map.
  The sector follows the camera, including pointer zoom and margins. It
  describes neither a unit position nor the extent of the visible coastline.
- A separate, initially empty atomic status region reports explicit actions.
  A pan reports movement or a limit. Centering distinguishes a centered anchor,
  a map edge that limits centering and the absence of an eligible marker.
  The result uses the existing B05 anchor and camera clamp. A displaced
  counter face can still appear to one side. Returning from the list puts
  focus on the map, so the status gives just the result.
- The status uses no unit names, coordinates, contact data, orders, reports
  or chat. Locating an urgent report confirms the camera action only. The
  report stays in its own region. Unchanged order feedback is left alone.
- Repeated key actions wait for release. Wheel and other short bursts settle
  for 200 ms. A drag reports at pointer release. A canceled drag only updates
  the description. Status text expires after four seconds. Polls and animation
  frames do not publish navigation updates.
- Replay perspective changes cancel earlier feedback and use the same
  translated heading as the chart. The time slider retains its accessible
  value. The clock output stays readable with automatic announcements off.
  Language changes, room initialization, leaving a private view and page
  transitions discard pending text. The game loads another room as a new
  document.

## Reproduction

Use the [server test environment](../server/README.md) with Chrome, Playwright
and a matching Library. Run once with each active release, M04 and e908087.

```powershell
Remove-Item Env:B06_OUTPUT -ErrorAction SilentlyContinue
node --test tests/midway-chart-feedback.test.cjs
$env:B06_OUTPUT = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
node --test tests/midway-chart-feedback.test.cjs
```

The second run requires axe-core. It writes the Chrome accessibility tree
samples, exact announcement log and scoped axe results to `feedback.json`,
plus two viewport screenshots. The test uses disposable local rooms, Chrome
at 1440 CSS pixels and touch emulation at 390. It observes DOM additions to
the status and checks the canvas description and live properties through
the Chrome DevTools Protocol. Session revocation uses a simulated denial
of a real poll. No client script is substituted.

Repeat the [B02–B05 matrix](midway-map-navigation.md#browser-checks) with
and without output. These automated checks do not measure spoken output,
speech interruption, physical touch hardware or other browser engines.
