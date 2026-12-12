# T05E room lifecycle for two families

The [local lifecycle](../server/rooms/lifecycle.cjs) uses the [T05D catalog](t05d-mixed-family-catalog.md)
and [T03 room format](../server/room-format.cjs). Only test code supplies
`{ enableTestCircuit: true }` to the catalog. The HTTP server does not import
the lifecycle. Use a disposable private directory with one writer.

## Server responsibilities

1. Resolve the route in the trusted catalog. Call `create(route, options)`
   with a declared mode and a complete `players` mapping from actor to
   distinct test account. Midway also needs `hostSide`. Creation uses the
   route's current revision. The supervisor receives `{ roomId, keys }` once
   and gives each account only its own seat key. Only hashes go into `seats`.
2. Call `open(roomId, principal)` with the verified `accountId` and private
   `seatKey` supplied separately from the player's input. Both must match
   the same saved actor. That actor selects the viewer and issues orders.
   The returned copy includes the T03 identity, mode, seat revision, epoch
   and the family's game view.
3. Call `submit(roomId, principal, { epoch, revision, order })` using the
   latest view. The epoch binds the request to a lifecycle instance, room
   and actor. Reopen after a restart. Each successful submission advances
   that seat's revision and returns its updated view. Rejected requests
   give a generic error without a snapshot or adapter diagnostics.
4. Only the server scheduler calls `tick(roomId)`. One call advances a
   running Midway game by one engine step. The circuit has no clock.

For example, with an enabled test catalog and an empty directory, the
supervisor can start the circuit and submit the first offered action.

```js
const { createRoomLifecycle } = require("./server/rooms/lifecycle.cjs");
const rooms = createRoomLifecycle(catalog, directory);
const { route } = catalog.resolve("/circuit/");
const players = { luna: "test-blair", sol: "test-alex" };
const { roomId, keys } = rooms.create(route, { mode: "local", players });
const principal = { accountId: players.luna, seatKey: keys.luna };
const { epoch, revision, game } = rooms.open(roomId, principal);
const { order } = game.aircraft.flatMap(unit => unit.actions).find(choice => choice.enabled);
rooms.submit(roomId, principal, { epoch, revision, order });
```

Every operation on an existing room reads its V8 file, calls
`catalog.recover(room, expectedId)` and then resolves `catalog.context(room)`.
The catalog validates the saved header, state and history against the
matching definition, including archived revisions. Missing revisions
preserve the original bytes. Creation and accepted transitions write a
temporary file and rename it over the destination. Midway's runtime RNG
is omitted and reattached on recovery. The format versions stay at 1.

## Family boundaries

- [Midway](../server/rooms/midway.cjs) accepts both seats in PvP and only
  the host in demo or AI. It handles readiness and delegates start, course
  commands and clock steps to the recovered engine. It records private
  frames at start, whole minutes and finish. The view selects friendly
  bases and flights before requesting counters from the revision. It omits
  enemy units, intelligence, reports, audit, private frames and credentials.
- The [circuit](t05b-adaptador.md) starts immediately. The adapter owns
  action validation, turn order, scores and the result. Its projection
  shares the route, both gliders and accepted history. Only the viewer's
  glider offers actions.

## Local verification

With Node 24, set `LIBRARY_DIR` to a complete Midway Library checkout and
`MIDWAY_LEGACY_SERVER` to the original IC 004 server for legacy regression.

```sh
node --test --test-concurrency=1 tests/t05e-room-lifecycle.test.cjs tests/t05d-catalog.test.cjs tests/room-format.test.cjs tests/midway-pilot.test.cjs
```

The [integration tests](../tests/t05e-room-lifecycle.test.cjs) create all
rooms through the lifecycle. They reuse accounts across seats and rooms,
check unchanged files on rejection and compare solo frames with the
server capture routine via the existing A10 test helper. Temporary copies
shorten Midway and reverse the circuit without changing manifest versions.
A [fresh process](../tests/fixtures/t05e/resume.cjs) needs both original
definitions in `previousLibraries` to advance Midway past the new finish
condition and complete the original circuit 2–1. See the [server guide](../server/README.md)
for the full multi-release regression.

## Before HTTP integration

The test supervisor stands in for session verification, admission and
private key delivery. HTTP integration still needs per-request access
and revocation checks, invitations, quota handling, legacy bindings and
authorized recovery errors. Keep the existing request IDs, retry behavior,
connection tracking, pause votes, scheduler, retention and save cadence.
The synchronous read and validation on every operation here serve the
local test. They have no production throughput guarantee.

Share Midway capture code with the server before connecting the two paths.
Complete command handling, contact filtering, player and replay permissions,
and client selection for each recovered revision. Test re-entry through
Play and Website separately. This exercise adds no HTTP endpoint, client,
commercial scenario or access grant.
