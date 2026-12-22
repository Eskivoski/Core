# Play modes and acceptance matrix

> This is the 5.4.1 matrix. [PARITY subsequently extended organization to eligible human seats in solo modes](AIR-OPERATIONS.md#which-version-am-i-testing). The unavailable entries and engineering brief below describe the earlier build.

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
| Naval finish and zoom | Shared renderer | Shared renderer | Both seats checked |
| Player-created TF | Unavailable | Unavailable | Enabled in the lab |
| Split eligible fighters at base | Unavailable | Unavailable | Enabled in the lab |
| Opponent invitation and chat | Not applicable | Not applicable | Human seats only |
| End-to-end human acceptance | Open | Open | Open |

## Access and control

In the installed lab, sign in through Play. The default access policy offers demo to signed-in players and checks scenario authorization for creating a full AI or PvP game. The invitation flow for a guest is separate. Available choices are filtered for the account. The installed lab does not expose anonymous public demo. The full-game mode and demo both assign the computer to the opposite side.

In solo games choose a side, set a speed and press Start. Controls include 0.5x, 1x, 2x and 4x. Solo pause, resume and play-session renewal do not require a second player. Check the duration using the selected mode and initial speed. PvP uses a fixed pace after creation and both players vote to resume. Each human seat has its own renewal prompt.

## Why some controls differ

The [organization policy](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/server/rooms/midway-organization.cjs) only initializes remote Midway organization for `pvp`. The [room service](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/server/server.cjs) and [web controls](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/interface/web/game.js) follow that boundary. Formation editing and base-level splits depend on it. Visual grouping, individual navigation and issuing an air wave are different mechanisms.

Parity is an open engineering decision. For an authorized follow-up, first test the human seat and the computer's assumptions about unit identity, available ships, split groups, save recovery and replay. Demo has a smaller fleet. US demo starts with Yorktown as its only carrier, so an unavailable two-ship action alone cannot prove a policy restriction. Do not remove the policy check or increase the roster to make a test pass.

## Evidence and limits

Four additional isolated Chromium checks used Play with simulated sign-in, a test account eligible for all three modes and the exact installed runtime. Each run selected a mode and side, started at 2x, paused, switched to 4x, confirmed a ship course, sent two fighter groups through two waypoints and resumed. The tests inspected the absence of the organization, operational group and TF projections. They did not validate full solo completion or live account entitlements.

| Run | Groups used | Short test | Full run |
| --- | --- | --- | --- |
| AI, US | Yorktown Wildcats 1 and 2 | Pass | Pending |
| AI, Japan | Akagi Zeros 1 and 2 | Pass | Pending |
| Demo, US | Yorktown Wildcats 1 and 2 | Pass | Pending |
| Demo, Japan | Akagi Zeros 1 and 2 | Pass | Pending |
| PvP, both sides | US TF and Japanese wave | Pass in isolated service | Automated replay passed. Two people pending. |

## Solo acceptance brief

For each solo mode play once as the US and once as Japan. Record mode, side, revision and starting speed. Verify the opposing computer actually deploys, moves and reacts. Confirm the roster, ship and air routes, fuel warnings, visible contacts and recovery. Pause and resume, leave and return via My Games, confirm no opponent vote is requested, then check the result and replay. Compare only against information available to that side. Keep separate outcomes for all four cases.

The [objectives](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/objectives.json) set the limits. The [deployment](https://github.com/Eskivoski/Library/blob/0ffdcaded4b71e32447ab8bcdea7918c50e4a133/scenarios/midway-1942/deployment/units.json) supplies distinct demo counts. The [computer adapter](https://github.com/Eskivoski/Core/blob/9ef7ee5163dd6803fdc55dce5abe1917026f448f/server/adapters/midway-1942/computer.cjs) implements computer decisions. The policy does not demonstrate which commands the computer itself can plan.

[Return to the master](README.md) · M42-E01 · Master 5.4.1 · 22 December 2026
