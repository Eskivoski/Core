# Midway chart contrast (B07)

Use **Contrast** beside the aircraft silhouettes and notes in play or replay.
The half-filled circle remains visible in a narrow tool column. Tab to the
button and press Space or Enter, or tap it. Press again to restore the
standard chart. The button exposes its translated name and pressed state.
The icon flips and the background changes when pressed. No navigation or
report announcement accompanies the change.

The default is off. As with the language setting, the preference belongs to
this browser profile and origin. It applies across rooms and accounts on that
profile. Only the string `true` enables `midway-chart-contrast`. The client
writes `true` or `false` on activation. A failed read leaves the standard
chart active. A failed write leaves the choice active for this document.

The chart selects drawing colors after placement. The sea stays blue, with
darker lines, lettering and coastline outlines. The compass, scale, selection,
stale tracks and engagement indicators use the same geometry. Light counter
faces have a darker rim. Counter faces, lettering and silhouettes retain
their Library profiles. No filter is applied to the canvas or its panels.
The preference is independent of the room, scenario definition, camera,
order draft, current perspective and playback controls.

## Browser checks

Use the [local test setup](../server/README.md) with Node 24, Chrome and
Playwright. Run once with Library M04 and once with e908087 as `LIBRARY_DIR`.
Leave `B07_OUTPUT` unset for assertion-only runs. To keep evidence outside
the checkout, use a fresh directory for each run.

```powershell
$env:B07_OUTPUT = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
node --test tests/midway-chart-contrast.test.cjs
```

The test uses disposable paused rooms and a recorded second frame. It checks
both sides in play and three replay perspectives at 320, 390 and 1440 CSS
pixels. It observes the existing renderer through a test-only script probe.
It compares the camera, marker anchors and hit boxes, drawn text, panel data,
selection, a pending route, time and replay position. It checks the Chrome
accessibility tree, watches for extra status messages, rejects orders from
the browser and simulates unavailable storage at 320 px.

Each scene produces standard, high and restored canvas PNGs, plus two views
of the controls. The test fixes the 2D rasterizer to software so repeated
pixel reads cannot switch rendering paths during a comparison. The restored
PNG must match the initial SHA-256 digest. For each coordinate and scale
label, `contrast.json` reports the relative luminance ratio between the
darkest rendered pixel and the most frequent color inside its ink bounds
plus one pixel. This samples the strongest visible ink, including the
effects of rasterization. It does not measure every antialiased edge.
Counter checks count exact profile colors inside the rim.

Repeat the [map regression matrix](midway-map-navigation.md#browser-checks),
[navigation feedback checks](midway-chart-feedback.md#reproduction) and
[T06F exercise](t06f-midway-counters.md) with their original assertions.
Touch is emulated. Physical displays, spoken feedback, other browser engines
and arbitrary camera positions require separate evaluation.
