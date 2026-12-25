# Play modes and acceptance matrix

For the [Edition 2 laboratory candidate](../m42-e02/LAB.md), use this additional acceptance matrix. All human checks remain open.

| Mode | Automated evidence | Human checks outstanding |
| --- | --- | --- |
| Demo | Both computer sides, passive opponents | Play both sides to completion and review the replay |
| Full game vs AI | Both computer sides, E01 room restoration under E02, new E01 room after rollback | Verify coordination, reserve behavior, fighter split and recovery on both sides |
| Two players | Private orders, two HTTP seats, E02 room recovery under E01 and mutual resume in both formats | Two networks, physical phone and computer, swap host and side, verify chat, renewal and final results |

All modes use the [compact headers](GAME.md#compact-headers), [smooth aircraft panel counters](GAME.md#off-map-counters) and [contact display](GAME.md#enemy-contacts). Use a new game to check organization. Older standard saves retain their original format.

The same Edition 1 package supports three modes. **A feature that ships for two humans is not automatically enabled against the computer.** Use this matrix to interpret GAME and INVENTORY. Run every shared-feature check for both sides in all applicable modes.

| Capability | Demo | Full game vs AI | Two players |
| --- | --- | --- | --- |
| Scenario key | `demo` | `ai` | `pvp` |
| Human side | US or Japan | US or Japan | Host chooses, guest takes the other seat |
| Opponent | Computer | Computer | Another person |
| Air roster | 23 groups, 210 aircraft | 57 groups, 558 aircraft | 57 groups, 558 aircraft |
| Simulated limit | 360 minutes | 420 minutes | 420 minutes |
| Start | Human confirms | Human confirms | Both must be ready |
| Pause and resume | Direct | Direct | Mutual consent |
| Speed during play | Adjustable | Adjustable | Fixed after creation |
| Individual ship route | Verified | Verified | Verified |
| Two-group air route | Verified | Verified | Verified |
| [Hidden buttons](GAME.md#hidden-map-controls) | 10 | 10 | 10 per seat |
| [Naval counters](GAME.md#naval-deployment-and-stacks) | Overlap until start | Overlap until start | Stack after both confirm |
| Naval finish and zoom | Shared renderer | Shared renderer | Both seats checked |
| Player-created TF | Japan only | Both sides | Both sides |
| Split eligible fighters at base | Both sides | Both sides | Both sides |
| Attack via waypoints | Eligible groups | Eligible groups | Eligible groups |
| Kate load choice | Japan | Japan | Japan |
| Opponent invitation and chat | Not applicable | Not applicable | Human seats only |
| End-to-end human acceptance | Open | Open | Open |

## Access and control

In the installed lab, sign in through Play. The default access policy offers demo to signed-in players and checks scenario authorization for creating a full AI or PvP game. The invitation flow for a guest is separate. Available choices are filtered for the account. The installed lab does not expose anonymous public demo. The full-game mode and demo both assign the computer to the opposite side.

In solo games choose a side, set a speed and press Start. Controls include 0.5x, 1x, 2x and 4x. Solo pause, resume and play-session renewal do not require a second player. Check the duration using the selected mode and initial speed. PvP uses a fixed pace after creation and both players vote to resume. Each human seat has its own renewal prompt.

## Organization by mode

The [organization policy](https://github.com/Eskivoski/Core/blob/a247091225a0a91a981eae2221b6936add09048a/server/rooms/midway-organization.cjs) applies to new authenticated Midway rooms in all three modes. The lab enables organization and operational grouping. Existing standard rooms stay on save format 1. New organized rooms use format 2. Keep the remote organization setting enabled for recovery.

A Task Force requires at least two operational ships on the same side. US demo has Yorktown only. Midway is an installation. Japan can combine Akagi and Kaga. Use ready carrier fighters at their base to split a group. Individual ship navigation, visual grouping and operational orders are separate actions.

## Automated checks and human follow-up

| Run | Split | Naval test | Human run |
| --- | --- | --- | --- |
| AI, US | 13 to 9 + 4 | TF 1 | Pending |
| AI, Japan | 12 to 8 + 4 | TF 1 | Pending |
| Demo, US | 13 to 9 + 4 | Single ship | Pending |
| Demo, Japan | 12 to 8 + 4 | TF 1 | Pending |
| PvP | Separate checks | Two seats | Pending |

Local Chromium runs checked both split parts in flight, computer activity, service restart, re-entry and replay. The demo used a simulated signed-in account without a subscription. Three fleets created, rerouted and withdrew a TF. US demo correctly rejected the island and absent ships. These checks cover human controls. They do not establish that the computer uses the same planning commands.

All four additional solo runs passed on the 5.6.2 package. Both AI games reached minute 420. The US demo reached minute 360 and the Japanese demo ended at minute 285.75. These results describe one run per side and mode.

## Solo acceptance brief

For each solo mode play once as the US and once as Japan. Record mode, side, revision and starting speed. Verify the opposing computer actually deploys, moves and reacts. Confirm the roster, ship and air routes, fuel warnings, visible contacts and recovery. Pause and resume, leave and return via My Games, confirm no opponent vote is requested, then check the result and replay. Compare only against information available to that side. Keep separate outcomes for all four cases.

The [objectives](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/objectives.json) set the limits. The [deployment](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/units.json) supplies distinct demo counts. The [computer adapter](https://github.com/Eskivoski/Core/blob/a247091225a0a91a981eae2221b6936add09048a/server/adapters/midway-1942/computer.cjs) implements computer decisions. The policy does not demonstrate which commands the computer itself can plan.

[Return to the master](README.md) · M42-E01 · Master 5.6.4 (working copy) · 25 December 2026
