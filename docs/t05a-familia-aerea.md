# T05A · Two-beacon circuit

**Design proposal for step 5 · 12 December 2026.** Two gliders already in flight follow a fictional route. The participant who checks in at more beacons over two rounds wins. The exercise tests whether it can end based on its own scoring rules, independently of Midway's victory conditions. The user will choose the second historical scenario.

## Roster and identity

The [test package](../tests/fixtures/t05a/) has a schema version 1 manifest, scenario version 1, and `test.air-navigation` v1 rules. It supports only the test's `local` mode. Two participants take turns in the same exercise. Each controls one glider for the entire circuit. Both begin before the first beacon with zero points. The exercise begins in flight and has no manual deployment, takeoff, bases, or reinforcements.

| Scenario | Shared type | Instance | Participant | Capabilities |
| --- | --- | --- | --- | --- |
| `t05a-circuit` | `test.glider` | `luna` | First | Advance and circle |
| `t05a-circuit` | `test.glider` | `sol` | Second | Advance and circle |

The loader derives the keys `t05a-circuit.instance.luna` and `t05a-circuit.instance.sol`. The two gliders share a type and retain separate identities and scores. The visible labels and the current turn are independent of unit identity. Beacons are abstract map points with no geographic position, owner, or unit counter.

## Proposed rules and states

1. **Setup.** Check the mode, rules and version, two eligible aircraft, and two distinct beacons present on the map. `objectives.route` determines their order. The exercise requires two rounds and one point per beacon. Reject an invalid roster or route before the first turn.
2. **In play.** Luna opens each round and Sol closes it. The active glider gets one action. The other waits. Both keep their own progress as the turn changes. Each can be at the start, at Nube, or at Arco. Reaching Arco completes that glider's route.
3. **Valid action.** `advance` must specify the exact next beacon on that glider's route. It checks in at the beacon and adds the value of `balance.pointsPerBeacon` to the score. `circle` consumes the turn with no target, net movement, or points. Reject out-of-turn orders, advance orders with no target, skipped or repeated beacons, and actions outside the exercise. A rejected order preserves the turn and score.
4. **Finish.** Compare scores after the fourth valid action. The result names a winner or declares a draw for equal scores, including 0–0. The exercise has no extra rounds, early win, or subsequent orders. It ends once the turns are used, even if neither glider completes the route.

| Round | Accepted action | Luna | Sol | Next |
| --- | --- | ---: | ---: | --- |
| 1 | Luna advances to Nube | 1 | 0 | Sol |
| 1 | Sol circles | 1 | 0 | Luna |
| 2 | Luna advances to Arco | 2 | 0 | Sol, even though Luna has completed the route |
| 2 | Sol advances to Nube | 2 | 1 | Exercise ends. Luna wins. |

## Interface criteria awaiting implementation

Both participants can view the route, both positions, the accepted actions, and the scores. Only the active participant can give orders to their own glider. The test represents the current turn with an instance ID and has no accounts or server permissions.

| Area | Expected behavior |
| --- | --- |
| Entry and header | Open directly in the first round. Show the mode, round, turn, and score. Omit setup, the continuous clock, speed controls, invitations, chat, AI, and demo mode. |
| Map and selection | Show the route and two text counters with their identifiers, progress, and next beacons. When the counters overlap, separate them visually and mark their shared position without grouping them. Zoom preserves position and identity. |
| Orders | Offer Advance with the next beacon and Circle with no target. Keep the other counter available for inspection. Use accessible text to explain a temporary wait and keep the other participant's orders disabled. Preserve focus and provide keyboard and touch controls that work independently of color and dragging. |
| Guide, help, legend, and shortcuts | Cover the glider, route, and scoring. Omit the naval inventory, ship icons, hull, flight deck, ship heading, embarkation, and surface targets. The circuit also has no fuel, airfields, radar, detection, contacts, damage, or losses. Give the space back to the map. |
| Result and review | Show both scores and the reason for the result. If review is added, show the authorized moment and perspective with orders disabled. |

These criteria apply to the circuit. A scenario with detection would keep its contact list even when empty. The circuit omits it because the exercise has no detection. Mobile and desktop checks, accessibility checks, and review in es, en, de, zh, and pt are pending.

## What the test runs

Run from the Core root with Node 24. The test needs no server, external Library checkout, or special environment variables.

```sh
node --test tests/t05a-*.test.cjs
```

- **T03 loader.** [`loadScenario`](../server/scenario-content.cjs) opens the manifest, deployment, balance, map, objectives, and one type from `units/air/`. The local extension enumerates `deployment.aircraft` using `instances`, leaves `overrideFields` empty, and returns `{}` from `loadArtwork`. It loads neither icons nor profiles. The test checks the resolved keys and uses temporary copies to check rejection of a missing type, a duplicate instance, and a prohibited field override.
- **Validation boundary.** The loader accepts an empty route, a route with a repeated or missing beacon, or a deployment with a single aircraft, all loaded from disk. The simulator in the [T05A test](../tests/t05a-air.test.cjs) rejects these variants before play starts. The rules define beacon semantics and the minimum roster.
- **Local simulation.** The simulator tracks only turns and points in memory. The test checks capabilities, route reordering, rejection without using a turn, wins for both participants, 2–2 and 0–0 draws, and the final state. The original T05A test covers neither the family engine nor the interface, server, saves, or replays. [T05B](t05b-adaptador.md) describes the later adapter and its recovery tests.

## Decisions for review

- Approve or adjust the two-glider minimum, local mode, shared visibility, turn order, actions, scoring, and draws. Always advancing yields the highest possible score. This is a deterministic acceptance case without a competitive balance goal.
- Keep shared identity (A1) separate from rules by family (A3). Midway's validation and engine are unaffected. This test prepares step 5. Demonstrating it with a real adapter is a separate step.
- Wait for T04B to close and for this case to be approved before integrating a production adapter, a public catalog, or selection in Play. Live rooms, permissions, persistence, commercial decisions, and scenario publication are outside the scope of this proposal.