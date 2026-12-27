# Human acceptance record

For demo and full AI games, first follow [solo acceptance](MODES.md) as each side. Use the same incident fields and replace the guest with computer observations. Mark invitations and mutual consent as inapplicable. Record completion independently for all five runs.

## Interface checks

**[Group centers and previews · #163](GAME.md#group-centers-and-mouse-previews).** During play, plot a route from a carrier in a visual stack. Check that the line starts at the stack center. Zoom until the ships separate and confirm that the line returns to the carrier while waypoint 1 stays fixed.

- With a mouse, hover for a quarter second over a naval stack and a TF. Compare names and counts with the existing click view. Check the colors for each side.
- Compare a circular air count with a wave badge when the wave spans multiple stacks. Confirm that the preview closes when measuring and that clicking still selects or opens the usual picker.
- When contacts are available, compare each preview with that seat's reports. Look for an unexpected identity, an expired row or a freshness mismatch. Record unavailable cases as untested.

**Counters · #155 and #158.** On desktop, select a ship, expand its aircraft, select two groups and inspect the stack and organization dialogs. Check the [46 px faces](GAME.md#off-map-counters), full accessible names and split numbers. Look for smooth light on the aircraft without a dot grid. Compare the ship's burnished edge and verify that aircraft still appear as icons on the chart.

**[Headers · #156](GAME.md#compact-headers).** Check the clock and controls in both desktop layouts. Resize across 1120 px, then below 850 px. Confirm the roster remains reachable by horizontal scrolling and the timeline works in replay. In play and pause, toggle contrast, create and reopen a note, inspect an aircraft and try zoom in, zoom out and reset. Confirm the scale and right-drag distance on desktop. Check language, controls, help and the lobby emblem. In solo play change speed. With two players, verify the host invitation from setup, fixed speed and the request, withdrawal and acceptance of a pause.

## Two-player game

**Open.** Use two people, two accounts and distinct networks. Reserve more than two hours. An earlier decisive finish should be documented. Keep the revision fixed throughout the run. Use the actual lab at [Eskivoski Games](https://eskivoski.infotec.cc/). Do not publish account names, addresses, tokens, invitation links or private logs.

**From #153 onward.** Verify plus on the left, pan across a group, and check centering. Compare radar, bow, class and name against each side’s reports. Lose contact, check freshness and confirm expiry in the list and on the map. Rewind to confirm the report survives.

## Checklist

1. Confirm the served revision against [the release matrix](BASELINE.md). Record the date, time zone and two aliases. Verify code delivery to both players. Record any retry without recording the code.
2. Enter from Play. Pick Midway, two players and a side. Copy the invitation twice. Admit one guest. Confirm both players see the saved room and only the host sees the delete action. Preserve the game.
3. Deploy privately. Check private moves and restore your starting positions. Overlap two ships and select each from the panel. Check drag priority and the absence of position dots and lines. Withdraw readiness, then confirm both sides with the ships close together. Check the clock, disabled reset and [stack members](GAME.md#naval-deployment-and-stacks).
4. Compare independent courses with a three-point TF for Enterprise and Hornet. Inspect rendezvous, zoom, crossing aircraft, composition and route editing. Test withdrawal or separation when tactically appropriate. Use a separate rehearsal for disruptive checks.
5. Give at least one air order per side. Record mission, payload, altitude and fuel. Check a compatible wave, the outbound and withdrawal legs and the absence of enemy plans.
6. Agree to pause. Record the minute, positions, fuel, payload and orders. Leave and return through My Games with the guest first. Check read-only waiting, seat ownership and both resume votes.
7. Reach the scheduled end or an early victory. Record the reason, result and minute for both players. Compare both replays at the recorded moments, allowing for different intelligence. Record any external help.
8. Keep failed attempts. Record the last confirmed state and recovery outcome. Distinguish an observed problem from a suspected cause. A missed check stays unverified.

## Edition 1 checks for each eligible side

1. Use a new room. Split four ready fighters from Yorktown or Akagi. Check both parts and the total before launch. Verify the [mode-specific TF case](MODES.md) and an individual ship course. Before launch, also split three aircraft from the original part. Reunite 1 and 2 and verify that 3 keeps its number and aircraft after re-entry and in replay.
2. Select an eligible strike group and target, plot two turns and confirm. Check the last leg and return warning. Compare direct attack, retargeting and withdrawal when the situation allows.
3. As Japan, once carrier routes unlock, use a grounded Kate with an untargeted route. Test the two loads in separate sorties. Check that the selected load survives departure and recovery of a saved game.
4. Check the reported location of any friendly loss or cancellation. A missing event is unobserved. Keep enemy orders and reports private until replay.

5. Run the [hidden controls check](GAME.md#hidden-map-controls). On desktop, right-drag to measure and clear the line. Check the scale bar. Change zoom and select a visible aircraft cluster. Check that the wave badge represents an order and that aircraft remain selectable above ships. If a launch is delayed, compare the appointment with the new estimate. Check that the mission timer stays blank without a known end.

## Copy into a private test record

| Field | Host or solo player | Guest or AI observations |
| --- | --- | --- |
| Mode and starting speed | Pending | Pending |
| Alias, side and network type | Pending | Pending |
| Revision, date, time zone and login | Pending | Pending |
| Seat, deployment and clock | Pending | Pending |
| Formation, orders and privacy | Pending | Pending |
| Approach, load and report location | Pending | Pending |
| Pause and recovery minute | Pending | Pending |
| End condition, result and replay | Pending | Pending |

For each incident record alias, wall-clock time with zone, game minute, action, visible outcome, expected result and recovery. Confirm controls with a mouse, keyboard and screen reader separately. Record whether the browser actually restored the page from its back-forward cache. Leave renewal unobserved if no natural timeout occurs.

## Exit decision

The central reviewer checks both accounts' observations and the tested revision. Classify blocking failures, nonblocking defects and design questions separately. Escalate a loss of control, wrong seat, broken recovery, private-data leak or inconsistent result before feature work. A technical rehearsal alone cannot close human acceptance.

[Return to the master](README.md) · M42-E01 · Master 5.6.7 (working copy) · 25 December 2026
