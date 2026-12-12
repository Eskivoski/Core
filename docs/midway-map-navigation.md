# Midway map navigation (B05)

In the Units list, select a unit with Enter or Space. Selection keeps focus on the row.
Press Tab once for **Back to map**, then Enter. The same button works by touch.
It brings the canvas into view and focuses it. At overview the whole chart stays
in place. At higher zoom it also centers the selected marker within the camera
limits. The target button in the header repeats the centering action.

Use the four arrow buttons or the arrow keys while the canvas or its navigation
buttons have focus. Each step moves the view a quarter of its width or height.
The map moves in the opposite direction. **Home** or **Reset zoom** restores
the overview. Zoom buttons, the wheel, dragging and right-drag measurement
continue to work. Keyboard handling is local to the canvas and its controls.

## Position and focus

- Centering uses a single selection and the first finite own marker anchor in
  the current render pass. It works outside the crop and before any displaced
  counter face is drawn. A dispersed group uses its first displayed element.
  A timed ground operation can use its projected base anchor at detailed zoom.
- The renderer already applies the current perspective. A replay uses its
  displayed frame, including both sides when the full view is authorized.
  The map heading names the active perspective using the same translation
  as the selector. Final inspection keeps its own heading.
  Contacts and loss annotations cannot supply an anchor. Without an anchor,
  Back to map still moves focus. A multiple selection has no centering target.
- Camera steps use the drag clamp, including margins left by pointer zoom.
  Direction and center buttons keep their tab stops at a limit and expose
  their unavailable state with `aria-disabled`. Navigation leaves route editing,
  selection, replay time and the order endpoint alone.

## Chart edges

The interactive chart measures the place name and its halo against the
visible chart rectangle and the canvas inset. It tries the original baseline,
then a horizontal adjustment and positions around the projected illustration.
Only a complete label is reserved for counter and coordinate layout. If no
candidate fits, the name is omitted. The anchor, projection and camera stay
fixed. Standalone chart painting retains its clipped-ink measurement contract.

## Browser checks

Set up Node, Chrome and Library as in the [server test guide](../server/README.md).
Run the following twice per active Library (e908087 and M04). Use a new external
output directory for each release. The other map tests keep their original
thresholds and assertions.

```powershell
foreach ($key in 'B02_OUTPUT','B03_OUTPUT','B04_OUTPUT','B05_OUTPUT') {
  Remove-Item "Env:$key" -ErrorAction SilentlyContinue
}
node --test --test-concurrency=2 tests/midway-map-*.test.cjs
$run = Join-Path $env:TEMP ([guid]::NewGuid().ToString())
foreach ($id in 'B02','B03','B04','B05') {
  Set-Item "env:${id}_OUTPUT" (Join-Path $run $id)
}
node --test --test-concurrency=2 tests/midway-map-*.test.cjs
```

The navigation test uses local rooms and a read-only browser probe. It moves the
ship off screen, returns by keyboard, checks focus and viewport geometry, and
compares projected positions in play and replay. Optional screenshots capture
the viewport without scrolling elements into view. The test covers touch
emulation at 320 and 390 CSS pixels, desktop at 1440, five locales, a route
draft, the replay slider, and desktop note and chat inputs. Two subtests
compare all three replay perspectives with the filtered markers in five
locales at 390 px and check the measured Midway glyphs, halo, anchor and
counter clearance after centering and panning. It does not test
physical touch hardware, spoken output or other browser engines.
