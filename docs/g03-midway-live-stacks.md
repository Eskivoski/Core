# Midway live stack regression

G03 exercises the combined G01 projection and G02 map and picker in the
shipping client. It covers the operational grouping and displaced counters
in I4, the icon-to-counter zoom transition in I6, and the step 6 check in
live play and replay. [G01 grouping](g01-operational-groups.md) and
[G02 counters](g02-midway-counter-stacks.md) describe their own contracts.

## Run locally

Use Node 24, Chrome, Playwright and a Library checkout with the Midway
scenario and chart assets. A Library containing only Midway and the common
unit catalog is sufficient. Install Playwright in a tools directory and
point `NODE_PATH` at its `node_modules` if Core cannot resolve it. Set
`LIBRARY_DIR` or `M04_LIBRARY_DIR` to an absolute path. `M04_LIBRARY_DIR`
takes precedence. `CHROME_BIN` enables the browser test. The test reports
a skip when it is unset.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
node --test tests/g01-operational-groups.test.cjs tests/g03-live-stack-browser.cjs
```

Optionally set `G03_OUTPUT` to an absolute directory outside the checkout
to save map and picker screenshots. Use a fresh directory for each run.
The fixture starts Core on loopback with a dynamic port, mock local sign-in
and disposable room saves. Chromium uses fresh contexts for each seat and
viewport. Set the OS temporary directory to a writable scratch directory
if the default temporary path is restricted. Cleanup closes the browser and
Core and removes their disposable data.

## Walk through the evidence

- The [test](../tests/g03-live-stack-browser.cjs) uses the G01 room fixture
  to launch the Akagi D3A pair and advance the real engine to minute 7.
  Core projects the two distinct instance IDs into the Japanese seat and
  withholds them from the other live seat. Replay requires the room to
  finish, and an outsider has no access to the live state or replay.
- At 1440, 390 and 320 CSS pixels, zoom from icons to a single counter
  with a two-unit badge. Open the picker with the desktop keyboard, a
  desktop pointer or an emulated touch event. Compare its IDs and
  identical designations and select exactly one flight. Switch contrast,
  pan and center, and reset the zoom with selection intact. Verify the
  browser sends no order requests and Core keeps the same room state.
- The recovered replay contains both decisions at minute 7. A new order
  for one flight keeps both native positions equal and dissolves the group.
  In this frame and in live play, both faces remain individually selectable
  and their guides lead to the shared anchor. Disabling grouping also
  produces two individual faces even for the original group and its replay
  frame. The test observes canvas drawing calls while forwarding live game
  and replay responses intact.
- In recovered replay, switch to the US view and verify that the hidden
  Japanese IDs leave the roster and picker. Returning to Japan clears
  selection. At 320 px the stack can be outside the visible composition
  until the player selects a flight again and centers it. After centering,
  the picker must show both original IDs and let the player select either
  flight. Lost framing at the switch is allowed. Wrong or missing IDs in
  the reframed picker fail the test.

Touch uses Chrome emulation. Use a phone and human inspection to evaluate
readability and touch operation on a physical screen. The current zoom
threshold is a presentation choice. The test records the existing behavior
and leaves historical grouping criteria to G01.


## Visual groups

`EskivoskiInterface.midwayVisualGroups(state, options)` is the read-only
map layout input for visual grouping. Pass the live game's seat projection
or an authorized replay frame, along with the active `projection`, `width`
and `height`. For replay, pass the active `perspective` (`us`, `jp` or
`all`). Pass the current `scaleBar` when it is already available. The
optional `radiusPercent` defaults to 45.

The result partitions in-view ship and airborne flight IDs, including
singletons, by side and family. The unit at `centerId` defines the radius
test. Each round picks the center with the most free neighbors, breaking
ties by instance ID. A renderer can supply `representedIds` for units
already represented by an operational marker in that view. Sightings and
fixed bases keep their own markers.

The function has no drawing or order side effects. G03 checks its result on
real seat snapshots and replay frames. Run
`node --test tests/midway-visual-groups.test.cjs` to check the nine zoom
stops on two map sizes. Set `VISUAL_GROUPS_OUTPUT` to an external path to
write the synthetic membership table as JSON.

## Surface representatives

In Midway's naval counter mode, a scale group draws one counter at its
group center. A declared Task Force draws one counter at the first
on-screen eligible member in formation order. The top number counts
eligible ships on screen. The count has a circular background for a
scale group and a rectangular background for a Task Force. The Task
Force number appears at the foot.
The member picker keeps individual ships selectable in both cases.
Sightings and submarines stay outside these surface counters.

The Library's naval visual priority catalog is presentation data. For
ships of equal highest priority, the zoom group uses the first instance
ID. A Task Force tries its explicit flagship, then its current
representative, then the first instance ID, all within the highest
priority tier. The symbol selection leaves the route plan intact. The
server stores Task Force representatives with the force and its replay
samples. Earlier saves without these optional fields remain readable.

Task Force commands accept a member instance ID in the optional
`flagshipId` field. Use action `flagship` with the Task Force `number` to
designate a member without issuing a course, and pass `flagshipId: null`
to clear the designation.
