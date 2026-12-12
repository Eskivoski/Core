# T05B · Experimental adapter for the two-beacon circuit

Run the [T05A](t05a-familia-aerea.md) example game and tests from the Core root with Node 24. They need no server, external Library checkout, or environment variables.

```sh
node tests/t05b-run.cjs
node --test tests/t05*.test.cjs
```

The [example](../tests/t05b-run.cjs) uses the orders offered by the adapter. Luna advances to Nube and Sol circles. At the end of the first round, the example serializes the room in memory with V8, reloads the definition, and recovers the room with Luna to act and the score at 1–0. Luna reaches Arco. Sol can still advance to Nube. Luna wins 2–1.

## Loading contract

The only test package is [`tests/fixtures/t05a`](../tests/fixtures/t05a/). The [adapter](../server/adapters/air-navigation/simulation.cjs) exposes `loadCircuit(library)` for the local exercise. The argument is the directory containing `scenarios/` and `units/`. It returns `{ engine, format }` after the following steps.

1. The [shared loader](../server/scenario-content.cjs) receives the [content extension](../server/adapters/air-navigation/content.cjs) explicitly as the third argument to `loadScenario`. The extension enumerates `deployment.aircraft` using `instances`, leaves `overrideFields` empty, and returns `{}` from `loadArtwork`. The loader resolves references, schema versions, and identities. It rejects unknown types, duplicate instances, and prohibited overrides.
2. `createSimulation(scenario)` checks the roster before returning `{ engine, modes, restore }`. It supports only `t05a-circuit`, `test.air-navigation` v1 rules, `local` mode, Luna and Sol in that order, and the shared `test.glider` type with both actions. The route must visit two distinct map beacons in the order specified by `objectives.route`. It requires two rounds and one point per beacon.
3. [`createRoomFormat(scenario, restore)`](../server/room-format.cjs) sets the scenario identity, the effective definition fingerprint, and the T03 save and history versions. The game uses this definition and its engine together throughout play.

## Turns and projection

```js
const { loadCircuit } = require("./server/adapters/air-navigation/simulation.cjs");
const { engine, format } = loadCircuit("./tests/fixtures/t05a");
const room = { id: "exercise", activeAt: 1, ...format.metadata, ...engine.create("local") };
const view = engine.project(room, "luna");
const luna = view.aircraft.find(unit => unit.id === "luna");
const option = luna.actions.find(item => item.enabled && item.order.action === "advance");
engine.act(room, "luna", option.order);
console.log(engine.project(room, "sol"));
```

- `create` returns a separate `{ mode, state, history }` for each game. Play begins directly in `play`, round 1, with Luna active. The turn alternates after each accepted action. `progress` counts the beacons visited by each instance.
- `act(room, actor, order)` validates the actor and the complete order before changing the state and appending `{ actor, order }` to the history. `{ action: "advance", target: "nube" }` is valid only when Nube is that glider's next beacon. `{ action: "circle" }` consumes a turn with no target or points. An invalid order throws an exception and leaves the room intact.
- `project(room, viewer)` returns a copy for `luna` or `sol`. Both can see the route, round, turn, accepted history, and both counters, even when they overlap. Each counter preserves the scenario's `id`, `typeId`, and `traceId`. It includes `visited`, `position` (initially `null`), `next` (`null` once the route is complete), and `score`.
- `capabilities.modules` lists the map, selection, orders, score, history, and result. `capabilities.actions` declares the two exercise actions. The interface should read `aircraft[].actions` to determine which actions to offer at that moment. Only the viewer's own counter offers `{ order, enabled, reason }` options. A temporary wait uses `waiting-for-turn`. Once the viewer has used all their turns, the options disappear even if a beacon remains.
- After the fourth order, the room moves to `finished` and `active` becomes `null`. The result records a win for visiting more beacons (`victory`, `winner` set to the ID, `more-beacons`) or a draw (`draw`, `winner: null`, `equal-beacons`), including a 0–0 draw. Before then, the result is `null`. The engine rejects further orders once the game ends.

## Recovery and future integration

Call `format.recover(room, expectedId)` to recover a copy. T03 checks the header and the exact revision. The adapter's `restore` function rejects unversioned data, replays the orders with `act`, and compares the full history and state, including the result. Reversing the route while keeping the same version numbers changes the fingerprint and prevents recovery with the wrong definition.

The [T05A tests](../tests/t05a-air.test.cjs) now use the adapter. The [T05B tests](../tests/t05b-air.test.cjs) compare all 16 possible sequences with uninterrupted execution, recovering after each turn. They also cover the roster, views, orders, modified history, and an incompatible revision.

For future integration, the catalog would have to select the extension and adapter explicitly by rules and version before interpreting the deployment. The server would have to resolve each room's revision, check permissions, and map the seat to an `actor` or `viewer`. The example's local identifiers do not authenticate participants. The interface would need to interpret the modules, translate the reasons, separate overlapping counters, and be tested with keyboard, mobile, screen readers, and all five languages.

The exercise remains outside Play, the production catalog, and the viewer. It has no continuous clock, AI, accounts, or disk persistence. The recovery test uses fictional data only. The second historical scenario and any commercial decisions are pending.