# Map positions in the two v1 clients

In Battle of Britain, selecting a group and Kent at 3× and shrinking the window
from 1440 to 1024 pixels could leave Kent completely outside the viewport.
At 390 to 320 pixels the selected pin could be cut off. The surface was redrawn
with the correct points but retained scroll offsets for the larger layout.
Centering on the pin alone could also clip the dot at the other end of its leader.

[The air chart](../interface/historical-air/chart.js) now frames each selected
pin together with its projected dot on zoom and viewport resize. On each axis
where both selections fit it includes both. Otherwise it gives the sector
priority, as in the existing zoom controls. The other selection is still
available in the list and by scrolling. A contrast redraw keeps manual scroll.

## What determines the position

* In [Battle of Britain](../interface/historical-air/game.js), the seat receives
  its own groups and bases and the public sectors. A group uses its assigned
  base's latitude and longitude. A sector uses its own coordinates. They share
  the canvas projection with their dots and guides. The DOM boxes may move
  to avoid collisions. Zoom enlarges the scrollable surface from 1× to 3×.
  Turn resolution compares sector IDs. This pilot has a round log and no
  spatial replay or distance tool.
* In [Midway](../interface/web/interface.js), the room configuration supplies
  dimensions, anchor, deployment zones and the optional chart. Coordinates
  increase east and south on a plane measured in nautical miles. The fixed
  island position is a separate deployment value. Keep the two in agreement
  when moving the island in a private test copy. The spherical projection is
  for the graticule. The ruler measures Euclidean distance on the game plane.
  [Play and replay](../interface/web/game.js) share a camera. A counter's guide
  starts at the authorized position for that instant, even if its clickable
  rectangle is displaced.

## Fixed references and limits

The air client still draws schematic England, France, the Isle of Wight, the
Thames, a fixed list of towns, north and a stepped grid. Its latitude reference
is 51° N. It expands the default frame (−0.36° to 2.15° longitude, 50.65° to
51.62° latitude) to fit visible points. The lobby uses the default frame.
Moving a base in a test copy does not relocate the coastline. Different seats
can therefore have different framing. These are local display assumptions.

Midway's descriptor supplies its title, geographic origin, grid intervals and
schematic outlines. The client owns the compass, scale bar, label placement
and fallback frame. Only the two known pre-descriptor definitions inherit
the [B01 snapshot](../interface/README.md). Camera padding and counter zoom
thresholds are presentation choices. The scenario and unit identities remain
independent of the chart label.

The separate map builder's output is undecided. Revisit fixed references,
the geographic extent, scale and correspondence with scenario locations when
a real sample and scenario requirements are available. These checks cover
only the existing scenario files and authorized APIs.

## Reproduce

Use Node 24, a Library tree containing both current scenarios and units,
Playwright on the Node module path and a Chrome executable. From Core run
the following PowerShell commands with paths appropriate for the checkout.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
$env:CHROME_BIN = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
$env:B09_OUTPUT = Join-Path (Resolve-Path ..).Path 'b09-evidence'
node --test tests/b09-map-projection.cjs
```

Omit `B09_OUTPUT` to skip PNG and JSON output. The [test](../tests/b09-map-projection.cjs)
starts loopback servers with disposable accounts and copies the two scenarios
to temporary storage. It repeats the checks with a 310 × 230 plane, an
off-center anchor, a changed chart label and US zone axis, and moved air bases
and sector. These are synthetic inputs. The published files stay untouched.

The test observes canvas calls, projected state and DOM controls in Chrome
at 1440 → 1024 and 390 → 320 pixels, with keyboard, mouse and emulated touch.
It compares guide endpoints with projected positions within 0.01 CSS pixels
before rasterization. The desktop ruler uses a 60-pixel drag and a 0.15 nmi
tolerance for pointer and label rounding. Its reading must persist through a
resize and another zoom. The US room continues offline through the real engine
and capture routines after stopping the server. It reopens for US, Japanese
and full replay views with a moving carrier. The browser only makes local
reads during these checks. Setup and turn changes use the test server directly.

For the existing air accessibility and recovery checks, make `axe-core`
available alongside Playwright and run with `H04_JOINT=1`.

```powershell
$env:H04_JOINT = '1'
node --test tests/h04-browser.cjs tests/midway-chart.test.cjs tests/midway-map-zoom.test.cjs tests/midway-map-navigation.test.cjs tests/midway-map-coordinates.test.cjs tests/midway-chart-feedback.test.cjs
```
