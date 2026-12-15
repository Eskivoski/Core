# Midway operational groups

## Local pilot

Set both `MIDWAY_PILOT_ORGANIZATION=1` and `MIDWAY_PILOT_GROUPING=1`.
Use the [T06H local server](t06h-midway-organization.md) on 127.0.0.1
with disposable storage, local sign-in and no proxy. Only compatible
Midway organization rooms participate. A standard room stays standard,
including across restarts. The grouping switch alone has no effect.

Run the following command from Core with Node 24 and `LIBRARY_DIR` pointing
to the reviewed Library with Midway M04. In a multi-version run,
`M04_LIBRARY_DIR` takes precedence. The tests set up the server switches,
temporary directories, loopback ports and test participants themselves.

```sh
node --test tests/g01-operational-groups.test.cjs
```

## Reading the result

Read `game.operationalGroups` in a private room response and
`frames[index].operationalGroups` in an authorized finished replay.
The same example occurs in both views.

```json
[{"side":"jp","memberIds":["akagi-val-1","akagi-val-2"]}]
```

Each list contains disjoint groups of two or more distinct flight instance
IDs. Members are sorted by ID and groups by first ID. Resolve IDs against
the current view only. An absent field or an empty array supplies no
groups. Each live seat receives only its own groups. The existing full
replay includes both sides after completion. When showing one perspective,
use only groups whose members are all visible in that perspective.

The Midway adapter checks the engine's `isWaveMember` at that instant.
The pilot accepts a positive-strength flight with one unengaged airborne
element accounting for the whole flight. An escort, a pending launch, a
returning member or a dispersed flight cannot qualify through a wave
number alone. Within each side and active wave, only identical native
game positions qualify. A separated wave can yield several groups.
Zoom, camera origin, counter layout, designation, home and lineage do
not enter this decision.

Grouping has no command or persistent unit identity. It leaves the
simulation, clock, organization and order receipts untouched. Historical
distance and time criteria (U11) and organization costs (U2) remain open.

## Reproduce the formation with the real client

1. Start a full PvP game with Japan hosting and the US joining. Keep
   the default deployment. Ready both seats. Send a single joint order
   from Japan for `akagi-val-1` and `akagi-val-2` to attack Midway.
2. With the order at time zero both flights are airborne by minute 7.
   The JP view now contains the group above. The US list is empty.
   Changing zoom or panning leaves the same decision. The client can
   continue drawing individual counters until it supports stacks.
3. While paused, issue the same order for just the first flight. The
   group disappears immediately at unchanged coordinates. Order both
   together again to restore the group. Returning the wave removes it
   even while the engine retains the number.
4. Finish the game and use the frame index to inspect minute 7. A normal
   sample precedes any extra T06H captures at that time. The HTTP test
   records four such views with the group present, absent, present and
   absent. A flight order alone does not force an extra sample.

For automated client checks, use `tests/fixtures/g01/midway.cjs` from
a Node test. `openRoom(t)` performs step 1 with authenticated requests.
`advance` stops the server, advances its binary with the real engine and
server capture routines, persists it and restarts on a new loopback port.
The server pauses an active room on recovery. Reopen the page with the
current origin after each restart. The following example assumes a
Playwright page in a fresh context and a test file under `tests/`.

```js
const { openRoom, attack, pair } = require("./fixtures/g01/midway.cjs");
const room = await openRoom(t);
async function visit(cookie) {
  const { origin } = room.server;
  const [name, value] = cookie.split("=");
  await page.context().addCookies([{ name, value, url: origin }]);
  await page.goto(origin + "/pilot/partida/" + room.id + "?scenarioId=midway-1942");
  await page.locator("#game-area").waitFor();
}
const live = await room.advance(7);
await visit(room.jp);
// Check live.game.operationalGroups against the chart at counter zoom.
await page.goto("about:blank");
await room.act(room.jp, attack([pair[0]]));
await room.advance();
const { frames } = await room.replay();
const index = frames.findIndex(frame => frame.time === 7);
await visit(room.jp);
await page.locator("#replay-toggle").click();
const slider = page.locator("#replay-position");
await slider.press("Home");
for (let i = 0; i < index; i++) await slider.press("ArrowRight");
```

## Replay and recovery

Version 2 samples with a group store an optional private `activeWaves`
map from participating instance IDs to active wave numbers. The server
uses only that sample's map, positions and sides to project the group.
It never sends the map. Missing evidence stays missing, including after
enabling grouping on an older room. Disabling grouping hides previous
groups and stops recording new ones. The existing sample cadence,
required fields, format versions and Library fingerprint are unchanged.

Recovery checks the map even when display is disabled. Every reference
must resolve within that frame to a qualifying airborne flight, with
consistent count, position and element state. All references must form
complete groups. Invalid data follows the usual incompatible-room path
before retention. These are consistency checks on a trusted local save.
They do not re-simulate the match or authenticate archival data.
