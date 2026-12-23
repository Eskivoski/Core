# How the game works

Read [mode availability](MODES.md) first. Invitations and opponent votes apply to two-player games. Human players can create Task Forces and reorganize eligible units in all three modes, subject to the available roster.

The scenario is `midway-1942`, definition 4, rules 3. It incorporates the reviewed roster, flight, mission and web changes in one Edition 1 build. The earlier draft and pilot names identify historical sources. They are not separate options in Play.

## Scope of the web game

- [Website](https://github.com/Eskivoski/Website/blob/74021d668b6d40dc02218e2cc97bd1459addc668/site.js) opens the game in the same tab. During play the site header and footer retract. Each player keeps the game controls and can return through My Games.
- [Core](https://github.com/Eskivoski/Core/blob/20757347a33fc07edfdb6b2e6637d1f5e48f5555/server/server.cjs) validates commands, state, visibility, sessions and replay. A seat can have only one controlling view. Explicit transfer disables the previous controller. Connection grace is 12 seconds. A change to another game requires confirmation within 30 seconds, saves and pauses the first game and alerts the opponent. Cancelling or failing to save leaves the second unopened.
- [Library](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/scenarios/midway-1942/scenario.json) declares the participating types, scenario instances, balance, objectives, starting positions and map. The scenario supplies data. Core applies shared rules. The external map constructor remains outside Core.

The host chooses United States or Japan. Copy the invitation from My Games while the opposing seat is open. Recopying is supported. Both players use their saved entries to return. The invitation is bound to the relevant session. Only the host can delete the room. When the guest returns first they can inspect their own map, units and reports. Both connected players must agree to resume.

## Time and recovery

The full scenario lasts up to 420 simulated minutes. The demo definition has 360. Compute the real-time reference duration from scenario minutes, time scale and starting pace. Each seat receives twice that duration. At expiry a manual renewal window opens for 10% of one reference duration by default. If unanswered, that play session closes and the save remains. Login refresh, play renewal and mutual resume are distinct operations. A failed login or sign-out should not require clearing browser storage. Record real back-navigation behavior during acceptance.

## Unit identity and roster

A model can have several roles. Library sets its primary classification. The scenario can override that classification for a particular instance. An order does not grant capabilities. The [Kate model](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/units/roles.json) defaults to torpedo bomber and also supports reconnaissance. The [scenario exceptions](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/scenarios/midway-1942/deployment/roles.json) select reconnaissance for `akagi-katescout-1` and `kaga-katescout-1`. Preserve scenario ID, type ID and instance ID when updating data.

The [full roster](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/scenarios/midway-1942/deployment/units.json) has 57 air groups and 558 aircraft. Eleven groups changed relative to the preceding 571-aircraft baseline. Demo counts are separate.

| Source group | Prior | Edition 1 | Change |
| --- | --- | --- | --- |
| Akagi and Kaga scouting Kates | 1 + 1 | 2 + 2 | +2 |
| Soryu D4Y | 1 | 2 | +1 |
| Tone E13A | 1 + 1 | 2 + 2 | +2 |
| Enterprise, Hornet and Yorktown scouting SBD | 6 + 6 + 6 | 4 + 4 + 4 | -6 |
| Midway PBY | 11 + 11 + 8 | 6 + 6 + 6 | -12 |

## Map and unit selection

The [map](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/scenarios/midway-1942/map.json) spans 275 by 200 nautical miles. The azimuthal equidistant grid is anchored at 28°12' N, 177°23' W. It has schematic outlines. The alternative 385-mile proposal is outside this build. The optional historical inset opens on request and starts closed. Use the operational grid for distance and orders. The inset identifies the 1942 battle, the 1943 chart and 1959 reference points.

**Map.** The wheel and buttons share nine zoom levels. [Scenario settings](https://github.com/Eskivoski/Library/blob/60582e339e9ecbf6f53db4800cca9c0439932b39/scenarios/midway-1942/map-representation.json) select icons or counters by family and level. Midway uses ship and aircraft icons at every level in play and replay. Each individual icon sits at its plotted position without a position dot or leader line. Aircraft cross above ships. Enemy contacts still reflect the observer’s intelligence. Course lines and waypoints remain visible under the existing rules.

**Panel.** Select a unit to see its card in the right panel or the mobile drawer. The member picker also retains cards. Aircraft cards use printed stock and soft light. Icon and optional map counter sizes start at 20% and 47% of the scale bar respectively. Burnished map counters remain available to scenario authors.

**Groups.** During play, [visual grouping](https://github.com/Eskivoski/Core/blob/20757347a33fc07edfdb6b2e6637d1f5e48f5555/interface/web/interface.js) resolves the densest eligible group first within 45% of the scale-bar distance. Ships and aircraft group separately. Each member counts once. Select the single icon to choose a member. A circular number gives the count. A TF uses a representative hull selected by Library priority and a separate badge such as `TF 1`. A live air wave can show `O·3`. Zoom changes only the display. Orders, membership and aircraft numbers persist.

## Reading the map

The [desktop view](images/desktop.png) and [mobile view](images/mobile.png) show the same staged exercise at 04:37. Kaga is selected. Both captures come from a local browser test with the deployed code. The phone viewport is emulated.

**Proximity.** The ship icon at the lower left carries a circular 2. Open it to choose between two ships. This grouping can change as you zoom.

**Task Force.** The selected ship icon also carries a 2. The separate TF 1 badge identifies the formation of Kaga and Hiryū. A zoom change cannot dissolve it.

**Air wave.** The aircraft icon has a circular count of 3 and a separate wave identifier. Count and wave number happen to match here. They serve different purposes.

**Selection and route.** The ring marks the selection. The lines lead to numbered waypoints. Kaga’s card appears beside the chart on desktop and below it on mobile.

## Giving orders

During editable setup, ships start at historical positions in all three modes. Move your own ships within the permitted areas or restore your side before confirming readiness. Once play starts the reset is unavailable.

Select two ships and choose independent courses or Create TF. The first point is the meeting point. A shared course coordinates approach times and cruises at the slowest member's speed. Edit up to 32 draft points, undo or cancel. Confirmed remaining points on selected friendly routes stay numbered. The chart draws the withdrawal as a dashed line. Opponents do not receive private routes.

A single ship can detach on an individual order. Add a free ship to an existing TF with a new route. A representative change preserves the TF number. Dissolving TF 2 leaves TF 3 unchanged and the next new number advances. Manual dissolution offers keep course or stop. Withdrawal ends at the final explicit waypoint or uses a configured return point or the last meeting as applicable.

Compatible aircraft can form a wave, separate and regroup. Navigation waves can return to the original meeting point without an explicit withdrawal route. Eligible attack groups and escorts can withdraw. The [organization adapter](https://github.com/Eskivoski/Core/blob/20757347a33fc07edfdb6b2e6637d1f5e48f5555/server/adapters/midway-1942/organization.cjs) restricts splitting and redistributing aircraft to eligible ready carrier fighters at their base. Detaching a whole group in flight and splitting its aircraft are different operations.

**Example.** Split 13 ready fighters into parts 1, 2 and 3 with six, four and three aircraft. Merge 1 and 2 in either direction. Part 1 now has ten aircraft and part 3 still has three. The next split creates part 4. With gaps, the counter shows just the part number. Complete sequences display the fraction. Reopening an older room preserves the stored survivor ID and reconstructs its lower number at the correct replay frame.

## Air operations

See the [air operations guide](AIR-OPERATIONS.md) for the distinction between navigation, approach and withdrawal, the Kate load controls and the 385-mile trials.

Cruise is 75% of nominal speed. At maximum power, climbing uses 90%. One level takes three minutes up or one down. Low, medium and high consumption factors are 1.10, 1.00 and 0.90. Maximum power multiplies consumption by 1.5. A 105-knot Catalina cruising straight for 15 minutes covers approximately 19.69 nautical miles. A forecast return shortfall is a warning.

Search corridors gain two nautical miles of naval observation radius per level. Height affects escort and interception. Fighters carry ten minutes of combat ammunition. The Zero against the Catalina uses a 0.60 expected-loss factor and cap. The Kate retains its payload. Land attacks need bombs and a torpedo attack requires low altitude. An emergency landing preserves home assignment. A completed transfer can change it. Landings have priority, with an explicit one-off launch priority available.

[Return to the master](README.md) · M42-E01 · Master 5.7 · 23 December 2026
