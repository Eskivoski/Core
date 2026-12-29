# How the game works

## Current private rehearsal

All supported Midway rooms now use the [v.07 board with the approved v.08 palette](BOARD-RETIREMENT.md). Select a base, expand its groups, then choose an order and confirm any required points. While a recovered match waits for two votes, select a friendly flight to inspect its altitude, pending level change and payload. Orders stay locked. Use Save game for a private chart checkpoint and My Games to re-enter. Open replay reads a compatible recording locally. The result screen offers review and export only for completed Midway games.

## Historical Edition 1 presentation

The descriptions and captures below document the previous package. Its desktop limits, previews, toolbar and gestures no longer describe the current client.

Read [mode availability](MODES.md) first. Invitations and opponent votes apply to two-player games. Human players can create Task Forces and reorganize eligible units in all three modes, subject to the available roster.

The scenario is `midway-1942`, definition 4, rules 3. It incorporates the reviewed roster, flight, mission and web changes in one Edition 1 build. The earlier draft and pilot names identify historical sources. They are not separate options in Play.

## Scope of the web game

**Desktop layout in this revision.** The workspace uses two columns from 850 to 1119 CSS pixels and three from 1120 pixels. A smaller window scrolls horizontally across the 850 px workspace. Use the mouse or keyboard. The chart still sizes its symbols to the available canvas. Earlier captures below document prior builds.

- [Website](https://github.com/Eskivoski/Website/blob/e1cbfe687b015c8551eced4cfb84e36603c8b890/site.js) opens the game in the same tab. During play the site header and footer retract. Each player keeps the game controls and can return through My Games.
- [Core](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/server/server.cjs) validates commands, state, visibility, sessions and replay. A seat can have only one controlling view. Explicit transfer disables the previous controller. Connection grace is 12 seconds. A change to another game requires confirmation within 30 seconds, saves and pauses the first game and alerts the opponent. Cancelling or failing to save leaves the second unopened.
- [Library](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/scenario.json) declares the participating types, scenario instances, balance, objectives, starting positions and map. The scenario supplies data. Core applies shared rules. The external map constructor remains outside Core.

The host chooses United States or Japan. Copy the invitation from My Games while the opposing seat is open. Recopying is supported. Both players use their saved entries to return. The invitation is bound to the relevant session. Only the host can delete the room. When the guest returns first they can inspect their own map, units and reports. Both connected players must agree to resume.

## Time and recovery

The full scenario lasts up to 420 simulated minutes. The demo definition has 360. Compute the real-time reference duration from scenario minutes, time scale and starting pace. Each seat receives twice that duration. At expiry a manual renewal window opens for 10% of one reference duration by default. If unanswered, that play session closes and the save remains. Login refresh, play renewal and mutual resume are distinct operations. A failed login or sign-out should not require clearing browser storage. Record real back-navigation behavior during acceptance.

## Unit identity and roster

A model can have several roles. Library sets its primary classification. The scenario can override that classification for a particular instance. An order does not grant capabilities. The [Kate model](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/units/roles.json) defaults to torpedo bomber and also supports reconnaissance. The [scenario exceptions](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/roles.json) select reconnaissance for `akagi-katescout-1` and `kaga-katescout-1`. Preserve scenario ID, type ID and instance ID when updating data.

The [full roster](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/units.json) has 57 air groups and 558 aircraft. Eleven groups changed relative to the preceding 571-aircraft baseline. Demo counts are separate.

| Source group | Prior | Edition 1 | Change |
| --- | --- | --- | --- |
| Akagi and Kaga scouting Kates | 1 + 1 | 2 + 2 | +2 |
| Soryu D4Y | 1 | 2 | +1 |
| Tone E13A | 1 + 1 | 2 + 2 | +2 |
| Enterprise, Hornet and Yorktown scouting SBD | 6 + 6 + 6 | 4 + 4 + 4 | -6 |
| Midway PBY | 11 + 11 + 8 | 6 + 6 + 6 | -12 |

## Map and unit selection

The [map](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/map.json) spans 275 by 200 nautical miles. The azimuthal equidistant grid is anchored at 28°12' N, 177°23' W. It has schematic outlines. The alternative 385-mile proposal is outside this build. The historical inset remains in the scenario data. Its [button is hidden](#hidden-map-controls) in this build. Use the operational grid for distance and orders. The inset identifies the 1942 battle, the 1943 chart and 1959 reference points.

The wheel and buttons use nine zoom levels. [Presentation data](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/map-representation.json) selects icons or counters by family and level. Since #152, icons measure 20 px and counters 46 px at all nine levels. The scale bar measures chart distance independently. Individual aircraft icons sit at their chart positions and render above ships. Naval counters use textured stock and burnished edges in standard contrast. The selected aircraft card uses printed stock and soft light with no outer frame or shadow. High contrast keeps the earlier naval treatment. If a developer enables map aircraft counters, they share the naval finish and keep their aircraft colors. All nine levels in Midway still use air icons.

Once play starts, [map grouping](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/interface/web/interface.js) uses 45% of the scale-bar distance as its radius. The densest visible group is resolved first. Assigned members cannot be counted twice. Eligible ships and visible aircraft group separately. A circular count reflects proximity. A live wave can display a separate badge such as O·3. A complete historical group and a player TF use a square count at the lower right. A TF keeps its number and the representative ship chosen by Library priority. Zoom leaves orders, formation membership and aircraft numbers alone.

## Group centers and mouse previews

[Core #163](https://github.com/Eskivoski/Core/pull/163) applies in demo, against the computer and in two-player games. **A visual stack sits at the average screen position of its members.** Each ship or air group contributes equally. The ship that supplies the silhouette has no extra weight. A numbered Task Force keeps its formation anchor. During [deployment](#naval-deployment-and-stacks), ship counters can still overlap.

**Plotting a route.** The first line starts at the displayed stack center, including a flight route from a stacked carrier. Zoom in until the stack separates and the line follows the individual origin again. Only the drawn start moves. Unit positions, waypoint coordinates, orders and flight times stay the same.

**Inspecting a group.** Rest the mouse on a marker for 250 ms. The preview uses the naval counter colors of the side shown. Move away to dismiss it. The preview leaves clicks available to the map and stays hidden during a drag or measurement.

| Mouse target | What the preview shows |
| --- | --- |
| Ship stack or Task Force | Ship silhouettes, names and available designations. A numbered TF also shows its number and ship count. |
| Air stack or circular badge | Nearby groups, split identifiers where applicable, aircraft per group and total aircraft. |
| Wave badge | Members of that wave visible to this view, even across several stacks. |
| Enemy contact | Nearby [current reports](#enemy-contacts) of the same family, freshest first. Each row shows only the reported identity or class, or an unknown symbol, and the remaining freshness. |

**Reading enemy reports.** Three rows mean three sightings. They do not prove that three ships are in a TF. Freshness describes the age of the report. Expired contacts leave the preview and the chart together. The report history remains available.

### Examples from local browser tests

| TF 1 with three carriers | Wave 3 with 37 aircraft across three groups |
| --- | --- |
| ![TF 1 lists Yorktown, Hornet and Enterprise with hull numbers.](images/groups/task-force.png) | ![Wave 3 shows two SBD groups of 12 aircraft and VF-3 with 13.](images/groups/wave.png) |

The US seat in this Spanish-language test sees Akagi at 93% freshness, a carrier at 57% and a ship at 17%. The separate sighting to the east falls outside this preview.

![Three Japanese naval reports in the US view, with only Akagi identified by name.](images/groups/sightings.png)

## Compact headers

**[Core #156](https://github.com/Eskivoski/Core/pull/156) · live in all three modes.** Use this guide for the [current lab build](BASELINE.md). Older screenshots below illustrate other features and may show the former control positions.

| Area | How to use it |
| --- | --- |
| Game header | Select the Eskivoski emblem to return to the lobby. The toolbar displays the clock alongside pause or resume, speed, controls, help and language. |
| Speed and language | The compact labels show the multiplier and language code. Open either selector for the full choices. In two-player games speed is fixed and the pause button requests, accepts or withdraws a vote. |
| Map header | Read the game status above the chart. From left to right the three tool icons toggle high contrast, notes and aircraft silhouettes. The scale and right-drag measurement still show nautical miles. |
| Zoom | Use **+**, the current level (e.g. **1/9**), **−** and the reset icon. The nine levels, wheel behavior and unit sizes are unchanged. |
| Two-player setup | While the opposing seat is open, the host can use **Invite from My Games** in the deployment panel. Copy the invitation in My Games. Returning players open their saved entry. |

## Off-map counters

**[Core #155](https://github.com/Eskivoski/Core/pull/155) · shared rule, deployed for Midway.** Each unit counter outside the map uses a 46 CSS pixel wide, 42 pixel high face. The same size applies to the roster, selected units, multiple selection, stack picker, organization dialogs and historical air group choices. Keep the whole row selectable. Selection, contrast, zoom and replay must preserve the face size. Browser zoom still scales the interface for accessibility.

**[Core #158](https://github.com/Eskivoski/Core/pull/158) · live for both sides.** Aircraft in the Midway roster, selection panel and dialogs retain their printed colors and soft light. The smooth gradient replaces the repeating dots that were visible on small faces. There is no outer frame or shadow. Ship counters retain their burnished edges. The chart still shows 20 px aircraft icons and 46 px naval counters at every zoom level.

The designation sits above the silhouette. A split number stays at the upper right. Use the current base's short designation when available, for example CV-5 for Yorktown. Keep the full assignment accessible and the unit details and any preparation timer outside the face.

## Giving orders

During editable setup, ships start at historical positions in all three modes. Move your own ships within the permitted areas or restore your side before confirming readiness. Once play starts the reset is unavailable.

Select two ships and choose independent courses or Create TF. The first point is the meeting point. A shared course coordinates approach times and cruises at the slowest member's speed. Edit up to 32 draft points, undo or cancel. Confirmed remaining points on selected friendly routes stay numbered. The chart draws the withdrawal as a dashed line. Opponents do not receive private routes.

A single ship can detach on an individual order. Add a free ship to an existing TF with a new route. A representative change preserves the TF number. Dissolving TF 2 leaves TF 3 unchanged and the next new number advances. Manual dissolution offers keep course or stop. Withdrawal ends at the final explicit waypoint or uses a configured return point or the last meeting as applicable.

Compatible aircraft can form a wave, separate and regroup. The current route and attack commands create waves implicitly. The proposed [Attack Group panel](AIR-WAVES.md) reuses multi-select. The [combat review](COMBAT.md) is independent. Navigation waves can return to the original meeting point without an explicit withdrawal route. Eligible attack groups and escorts can withdraw. The [organization adapter](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/server/adapters/midway-1942/organization.cjs) restricts splitting and redistributing aircraft to eligible ready carrier fighters at their base. Detaching a whole group in flight and splitting its aircraft are different operations.

**Example.** Split 13 ready fighters into parts 1, 2 and 3 with six, four and three aircraft. Merge 1 and 2 in either direction. Part 1 now has ten aircraft and part 3 still has three. The next split creates part 4. With gaps, the counter shows just the part number. Complete sequences display the fraction. Reopening an older room preserves the stored survivor ID and reconstructs its lower number at the correct replay frame.

## Air operations

See the [air operations guide](AIR-OPERATIONS.md) for the distinction between navigation, approach and withdrawal, the Kate load controls and the 385-mile trials.

Cruise is 75% of nominal speed. At maximum power, climbing uses 90%. One level takes three minutes up or one down. Low, medium and high consumption factors are 1.10, 1.00 and 0.90. Maximum power multiplies consumption by 1.5. A 105-knot Catalina cruising straight for 15 minutes covers approximately 19.69 nautical miles. A forecast return shortfall is a warning.

Search corridors gain two nautical miles of naval observation radius per level. Height affects escort and interception. Fighters carry ten minutes of combat ammunition. The Zero against the Catalina uses a 0.60 expected-loss factor and cap. The Kate retains its payload. Land attacks need bombs and a torpedo attack requires low altitude. An emergency landing preserves home assignment. A completed transfer can change it. Landings have priority, with an explicit one-off launch priority available.

## Enemy contacts

**Deployed with Core #153 and Library #36.** In demo, AI and PvP, the plus button sits to the left of minus. Individual naval counters stay centered at their chart positions while panning and zooming. Overlap is allowed. No connector line or position dot is added. Aircraft fly above them.

**Reading a naval contact.** A question mark represents an unclassified radar fix. A visual sighting shows a ship bow reduced by 10%. After one minute of continuous qualifying observation, CV or CA uses a representative carrier or heavy cruiser silhouette. After two minutes the reported name and individual silhouette appear. The intermediate class grants no new targeting rights.

**Freshness.** The percentage measures time left since the last fix. It does not measure identification confidence. At 30 minutes, five minutes without a fix leaves 83%, ten leaves 67% and twenty leaves 33%. A new fix resets the timer. The counter fades and loses saturation. High contrast preserves legibility.

**Expiry.** Library sets `contactMemoryMinutes.air` and `contactMemoryMinutes.naval` separately. Both default to 30 simulated minutes. Expired tracks leave the map and active panel together. Reports and earlier replay frames remain. Confirmed losses retain their own status. Air tracks use aircraft icons, with freshness in the panel. Replay uses the time and intelligence of the selected side and frame.

**Local test fixtures.** Each row shows separate observations at different ages. The examples below use emulated 390 px viewports. The Japanese view has no US heavy cruiser in this roster.

![US view of Japanese contacts from unknown through CA](images/contacts/us-390.png)

![Japanese view of US contacts from unknown through Yorktown](images/contacts/jp-390.png)

## Naval deployment and stacks

[Core #150](https://github.com/Eskivoski/Core/pull/150) went live on 24 December 2026. These local two-seat captures show #150 at zoom 1. The #152 sizes and badges supersede those in these older captures. The mobile view uses a 390 px emulated screen.

### Before and after both players confirm

**Deployment.** Each ship keeps its own counter centered on its chart position. Counters may overlap, even completely. There is no position dot or connecting line. Select a covered ship in the fleet panel to bring it forward. In this example Kaga covers Akagi at the same coordinates.

![Japan during deployment. Kaga is selected and covers Akagi while other counters overlap nearby.](images/deployment/mobile-setup.png)

**Start of play.** One ready player leaves the room in deployment. Once both confirm, six nearby Japanese ships appear as one Akagi counter with a circular 6. The panel still shows Kaga. Open the stack to inspect its members. In solo modes the human player confirms the start.

![Japan after both players confirm. Akagi represents six nearby ships and Kaga remains selected.](images/deployment/mobile-stack.png)

**Reading the count.** The circle counts nearby ships at this zoom. Zooming can change the count without moving a ship or creating a Task Force. A player-created TF has a rectangular count and a numbered TF footer.

### Dragging and selecting a ship

**Drag priority.** Hornet is selected in the panel. Yorktown is being dragged across the other carriers and appears above them. Release within the permitted zone to place it. Aircraft remain above all naval counters. The dashed boundary marks the deployment zone.

![US deployment. Yorktown overlaps the selected Hornet during a drag east of Midway.](images/deployment/desktop-drag.png)

**Inspect the stack.** After play starts, the US stack lists Enterprise, Hornet and Yorktown. Selecting a member opens its details without issuing orders. The TF 16 and TF 17 labels belong to those ships and do not identify the proximity group.

![The three-ship US stack picker with Hornet selected between Enterprise and Yorktown.](images/deployment/desktop-members.png)

## Hidden map controls

**Available since 23 December 2026.** [Core #148](https://github.com/Eskivoski/Core/pull/148) hides ten buttons in demo, AI and two-player games. They take up no space and are skipped by keyboard navigation. These older captures illustrate hidden controls. For the new button order, see Enemy contacts.

### Desktop

![Desktop setup with Yorktown selected, zoom controls above the chart and its aircraft directly below the ship in Units](images/controls/desktop-overview.png)

- **Units.** Back to map, Move up and Move down are unavailable. The number beside a base still expands its roster. Drag a row to change the order where dragging is supported.
- **Deployment.** Deploy at coordinates is unavailable for ships. Drag a ship within its shaded sector. Restore starting positions, Catalina patrol coordinates and route waypoints remain available.
- **Chart.** The four directional buttons and Historical inset are unavailable. Drag the zoomed chart or use the keyboard arrow keys with the map focused. Center selected unit and the zoom controls remain available.
- **Distance.** The Measure distances button is unavailable. Hold the right mouse button and drag across the chart to measure in nautical miles. Clear measurement appears with the result. Select it or press Esc to clear the line.

### Right-drag measurement

![Desktop measurement showing the distance on the chart and Clear measurement beside the distance in the header](images/controls/desktop-measured.png)

**Verification.** Select Yorktown during setup and zoom in. Check that the hidden controls occupy no space and receive no focus. Right-drag on the desktop chart, then clear the result. The units label returns in place of the result. Repeat after changing language. The historical inset must stay hidden.

[Return to the master](README.md) · M42-E01 · Master 5.6.7 (working copy) · 25 December 2026
