# B04 · Midway graticule labels

The chart measures the name and halo before the game lays out operational markers. The game then passes a screen-space collision predicate to the chart. The chart draws the background first, followed by the existing overlays, guides, symbols, counters and hover label. Coordinates never claim space in marker placement or hit testing.

The chart uses the same sampled curves, camera and step selection as B01 and M04. It tries the visible left and right edges for parallels, and the top and bottom edges for meridians. It can move up to 48 CSS pixels inward in 6 px steps. Each candidate uses a fresh intersection with the curve at that inset. Latitude labels can sit above or below their parallel. Whole-degree longitudes can sit beside their meridian when centering fails. Minute longitudes stay centered. Each line gets at most one label. If the entire ink and halo cannot fit, that line stays unlabeled.

The check includes the map clip, other coordinates, the compass, scale, island name, notes, measurements, anchors, guides, routes, hover label and visible markers. Symbols and captions can leave unused space inside their rectangular hit targets. Counter reservations include the rim and relief. Dashed range arcs leave a gap behind coordinates. The chart does not read unit data. The standalone `paint` entry point and the older renderer's name reservation remain available.

## Reproduce the comparison

Use the [full regression environment](../server/README.md#full-regression-with-three-library-releases) with Node 24, Chrome, Playwright and local Library roots. Run from Core with the baseline commit available locally. Use a fresh output directory outside the checkout.

```powershell
$previous = $env:LIBRARY_DIR
$run = Join-Path (Split-Path (Get-Location).Path) ([guid]::NewGuid().ToString())
foreach ($version in 'M04','e908087') {
  $env:LIBRARY_DIR = if ($version -eq 'M04') { $env:M04_LIBRARY_DIR } else { $previous }
  $env:B04_OUTPUT = Join-Path $run "base-$version"
  $env:B04_BASELINE = '8891d1a5a740dee236f63a9b3caf807646dfb9bf'
  node --test tests/midway-map-coordinates.test.cjs
  Remove-Item Env:B04_BASELINE
  $env:B04_OUTPUT = Join-Path $run "after-$version"
  node --test tests/midway-map-coordinates.test.cjs
}
$env:LIBRARY_DIR = $previous
Remove-Item Env:B04_OUTPUT
```

The baseline replaces only the two client scripts from Git and asserts reproduction of both reported defects. The normal run checks the current client. Each run uses four temporary rooms on loopback. The sparse scene selects Yorktown and replays the US perspective. The dense scene selects Hornet and replays both sides. Each mode and width records the overview, 2.99×, 3.01×, both sides of the detail threshold (7× on narrow canvases, 6× here on desktop), a pan and a distance measurement.

Run `node --test tests/midway-map-coordinates.test.cjs` with both `B04_OUTPUT` and `B04_BASELINE` unset to check the same 84 frames without screenshots. Keyboard selection can scroll the fleet list into view and leave the canvas above the viewport. The test scrolls the map back into view before zooming, checks the drag origin with `elementFromPoint`, then verifies the camera moved 54 CSS pixels right and 41 up with the original subpixel tolerance. Screenshot capture is optional throughout.

Each `coordinates.json` contains 84 frames. Match frames by `key`. For each label the probe compares pixels inside its measured ink and halo rectangle at the chart border draw and after the remaining layers. Any changed pixel counts, including antialiasing and gaps between glyphs. It also checks rectangles against captions, counters, fixed items and other coordinates. An independent inverse projection checks degrees and minutes at the inferred crossing to within 0.01 arcminute. The test requires at least one coordinate in each sampled frame. More crowded positions may leave no room.

Mobile viewports emulate touch and DPR 2 at 320 × 740 and 390 × 844. Desktop uses DPR 1 at 1440 × 900. Selection uses the keyboard, the browser probe sets exact zoom factors around each visual threshold, and drag and measurement use mouse input at all widths. The [zoom tests](midway-map-zoom.md) exercise the interactive controls. The sample covers Spanish labels in Chrome. Physical devices, other browsers and other camera positions require separate checks.
