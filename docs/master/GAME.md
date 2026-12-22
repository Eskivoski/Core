# How the game works

Read [mode availability](MODES.md) first. Invitations, opponent votes, TF creation and unit reorganization below apply to the installed two-player mode. In demo and AI play the computer controls the other side.

The scenario is `midway-1942`, definition 4, rules 3. It incorporates the reviewed roster, flight, mission and web changes in one Edition 1 build. The earlier draft and pilot names identify historical sources. They are not separate options in Play.

## Scope of the web game

- [Website](https://github.com/Eskivoski/Website/blob/4cfbe017f08c4a97a27bbda3e0eb0e13ff2a62ef/site.js) opens the game in the same tab. During play the site header and footer retract. Each player keeps the game controls and can return through My Games.
- [Core](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/server/server.cjs) validates commands, state, visibility, sessions and replay. A seat can have only one controlling view. Explicit transfer disables the previous controller. Connection grace is 12 seconds. A change to another game requires confirmation within 30 seconds, saves and pauses the first game and alerts the opponent. Cancelling or failing to save leaves the second unopened.
- [Library](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/scenario.json) declares the participating types, scenario instances, balance, objectives, starting positions and map. The scenario supplies data. Core applies shared rules. The external map constructor remains outside Core.

The host chooses United States or Japan. Copy the invitation from My Games while the opposing seat is open. Recopying is supported. Both players use their saved entries to return. The invitation is bound to the relevant session. Only the host can delete the room. When the guest returns first they can inspect their own map, units and reports. Both connected players must agree to resume.

## Time and recovery

The full scenario lasts up to 420 simulated minutes. The demo definition has 360. Compute the real-time reference duration from scenario minutes, time scale and starting pace. Each seat receives twice that duration. At expiry a manual renewal window opens for 10% of one reference duration by default. If unanswered, that play session closes and the save remains. Login refresh, play renewal and mutual resume are distinct operations. A failed login or sign-out should not require clearing browser storage. Record real back-navigation behavior during acceptance.

## Unit identity and roster

A model can have several roles. Library sets its primary classification. The scenario can override that classification for a particular instance. An order does not grant capabilities. The [Kate model](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/units/roles.json) defaults to torpedo bomber and also supports reconnaissance. The [scenario exceptions](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/deployment/roles.json) select reconnaissance for `akagi-katescout-1` and `kaga-katescout-1`. Preserve scenario ID, type ID and instance ID when updating data.

The [full roster](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/deployment/units.json) has 57 air groups and 558 aircraft. Eleven groups changed relative to the preceding 571-aircraft baseline. Demo counts are separate.

| Source group | Prior | Edition 1 | Change |
| --- | --- | --- | --- |
| Akagi and Kaga scouting Kates | 1 + 1 | 2 + 2 | +2 |
| Soryu D4Y | 1 | 2 | +1 |
| Tone E13A | 1 + 1 | 2 + 2 | +2 |
| Enterprise, Hornet and Yorktown scouting SBD | 6 + 6 + 6 | 4 + 4 + 4 | -6 |
| Midway PBY | 11 + 11 + 8 | 6 + 6 + 6 | -12 |

## Map and unit selection

The [map](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/map.json) spans 275 by 200 nautical miles. The azimuthal equidistant grid is anchored at 28°12' N, 177°23' W. It has schematic outlines. The alternative 385-mile proposal is outside this build.

The wheel and buttons use nine zoom levels. [Presentation data](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/map-representation.json) selects icons or counters by family and level. The independent starting sizes are 20% and 47% of the scale bar. Aircraft icons sit at the actual position and render above ships. Naval counters use textured stock and burnished edges in standard contrast. The selected aircraft card uses printed stock and soft light with no outer frame or shadow. High contrast keeps the earlier naval treatment.

[Map grouping](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/interface/web/interface.js) uses 45% of the scale-bar distance as its radius. The densest visible group is resolved first. Assigned members cannot be counted twice. The current icon view applies proximity grouping to ships. The map uses a single representative silhouette chosen by Library priority. A circle indicates a visual count. A rectangular count and numbered TF footer identify a commanded formation. Zoom cannot create a formation or split a unit.

## Giving orders

Select two ships and choose independent courses or Create TF. The first point is the meeting point. A shared course coordinates approach times and cruises at the slowest member's speed. Edit up to 32 draft points, undo or cancel. Confirmed remaining points on selected friendly routes stay numbered. The chart draws the withdrawal as a dashed line. Opponents do not receive private routes.

A single ship can detach on an individual order. Add a free ship to an existing TF with a new route. A representative change preserves the TF number. Dissolving TF 2 leaves TF 3 unchanged and the next new number advances. Manual dissolution offers keep course or stop. Withdrawal ends at the final explicit waypoint or uses a configured return point or the last meeting as applicable.

Compatible aircraft can form a wave, separate and regroup. Navigation waves can return to the original meeting point without an explicit withdrawal route. Eligible attack groups and escorts can withdraw. The [organization adapter](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/server/adapters/midway-1942/organization.cjs) restricts splitting and redistributing aircraft to eligible ready carrier fighters at their base. Detaching a whole group in flight and splitting its aircraft are different operations.

## Air operations

See the [working supplement](AIR-OPERATIONS.md) for the distinction between navigation, approach and withdrawal, the candidate Kate load controls and the 385-mile trials.

Cruise is 75% of nominal speed. At maximum power, climbing uses 90%. One level takes three minutes up or one down. Low, medium and high consumption factors are 1.10, 1.00 and 0.90. Maximum power multiplies consumption by 1.5. A 105-knot Catalina cruising straight for 15 minutes covers approximately 19.69 nautical miles. A forecast return shortfall is a warning.

Search corridors gain two nautical miles of naval observation radius per level. Height affects escort and interception. Fighters carry ten minutes of combat ammunition. The Zero against the Catalina uses a 0.60 expected-loss factor and cap. The Kate retains its payload. Land attacks need bombs and a torpedo attack requires low altitude. An emergency landing preserves home assignment. A completed transfer can change it. Landings have priority, with an explicit one-off launch priority available.

[Return to the master](README.md) · M42-E01 · Master 5.4.1 · 22 December 2026
