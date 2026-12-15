# Midway counter stacks

## Inspecting a group

At counter zoom (3× or more), click or tap a stack, including the dark
unit count below the face. From the focused map, Tab visits each visible
stack. Enter or Space opens its member list. Tab or Up and Down move
between individual buttons. Escape or Close leaves selection unchanged.

Choose a member to put that flight on top and open its individual details
in Units. The selection uses the projected instance ID even when two
flights share a historical designation. This clears a pending map action.
It cannot submit an order or extend a multiple selection. Selecting from
the regular roster still works at every zoom.

The face keeps the Library profile, designation, division fraction,
silhouette and effective assignment. The labeled strip counts instances.
The list shows each flight's aircraft count separately. Airborne flights
have no countdown. The existing [deadline rules](midway-map-zoom.md)
still apply to facilities and ground operations.

## Projection and layout

Read the optional `operationalGroups` array from the live `game` or the
current replay frame. An example with illustrative instance IDs follows.

```json
[{"side":"us","memberIds":["a","b"]}]
```

- Core alone decides membership. Check all claims before placing any
  stacks. Drop conflicting groups in full, including duplicate IDs. Each
  member needs one visible friendly flight marker and a matching counter
  in this perspective. Full replay permits separate groups for both sides.
  The local pilot also requires airborne members at one native position.
  Screen distance, zoom, labels, lineage and assignment grant no membership.
- Keep the existing marker priority, with Core order breaking ties within
  a group. Place the whole stack, including neutral relief and the measured
  count, before suppressing any member. Try the compact stack if a detailed
  one cannot fit. Otherwise place members independently using normal
  collision handling. Below 3× use the individual icon layout.
- Keep each flight's own anchor. The common guide starts at the original
  marker projection. The displaced box and the keyboard target cover the
  same area. Map conversion, scale and centering use the native viewport.
- The picker belongs to the room, epoch, perspective, replay index and
  ordered group. It closes when that target disappears or changes, even
  between frames with identical timestamps. A valid individual selection
  survives zoom. Replay discards IDs missing from the new frame.

## Reproducing the browser check

Run from Core with Node 24, Chrome, Playwright, axe-core and a complete
Library checkout with the Midway chart. Set `NODE_PATH` when needed.
`M04_LIBRARY_DIR` takes precedence over `LIBRARY_DIR`. Without
`CHROME_BIN` the browser suite skips. Evidence output is optional.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:G02_OUTPUT = Join-Path $env:TEMP ("g02-" + [guid]::NewGuid())
node --test tests/g02-browser.cjs
```

The [test](../tests/g02-browser.cjs) starts a disposable loopback room
and uses the two authenticated [T06F seats](t06f-midway-counters.md).
It supplies scripted projections to the shipping UI. In the US view, two
parts of the first Yorktown VF-3 share a position with an independent
VF-3. Only the two authorized IDs stack. The child has six aircraft
at Midway. Rewinding its assignment to Yorktown retains its original ID.
The Japanese view uses a second synthetic Zero flight and runs without
the canvas observer. Combined replay tests side filtering, same-time
frames and removal of the child. Browser requests must be local GETs.

At 320, 390 and 1440 CSS pixels the suite exercises compact and detailed
placement, inverse guide coordinates, overlap, insufficient space, icon
zoom, selection, contrast, five languages and input methods. Screenshots
and `observations.json` go outside the checkout. Touch is emulated.
The automated accessibility checks cover the dialog and button labels.

## Combined pilot check

Use a fresh [T06H local room](t06h-midway-organization.md) on a server
with G01 and G02, disposable accounts and saves, `HOST=127.0.0.1`, a
dynamic port, `MIDWAY_PILOT_ORGANIZATION=1` and
`MIDWAY_PILOT_GROUPING=1`. Follow G01's formation exercise to obtain a
projected group. Open its seat, select a member from Units, zoom in four
times, then center the selection. Compare the picker with the IDs in
that seat's response. Repeat on the matching replay frame, then change
perspective and check a frame without the group. With grouping off,
the same client should show the ordinary individual layout.

The standalone browser check covers the consumer contract. The combined
server exercise establishes actual membership, persistence and delivery
of the optional field. Historical grouping criteria and organization costs
remain open.
