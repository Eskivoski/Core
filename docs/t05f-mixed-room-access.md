# T05F local access to two room families

The [HTTP tests](../tests/t05f-mixed-room-access.test.cjs) exercise a Midway
PvP room and a local glider circuit through independent Node clients. Only
the fixture enables the test circuit. No product route or Play card changes.

## Reproduce

Use Node 24, a private temporary directory outside the checkout and a
complete Midway Library checkout. From Core in PowerShell, run

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
node --test --test-concurrency=1 tests/t05f-mixed-room-access.test.cjs
```

The circuit comes from [T05A](../tests/fixtures/t05a). The test owns its
temporary copies, pilot store, saves and child processes. The [server
guide](../server/README.md#full-regression-with-three-library-releases)
covers the wider regression, including legacy access and browser checks.

## Who decides access

The [supervisor](../tests/fixtures/t05f/supervisor.cjs) uses the real
[catalog](../server/scenario-catalog.cjs) and [T05E lifecycle](t05e-room-lifecycle.md)
to create one room per route. It preassigns two fictional accounts to
different roles in the two rooms. It gives the child the admission records
with seat hashes over private IPC. It supplies each simulated client with a
separate random pilot reference and its own room keys out of band. Two
sessions share one account. A third account has grants but no seat.

The [fixture server](../tests/fixtures/t05f/server.cjs) binds to
`127.0.0.1` on port zero. Midway uses the root route and the circuit uses
`/circuit`. Each route accepts only `GET /rooms/<id>` and
`POST /rooms/<id>/orders` for its assigned room. Only the supervisor can
step the Midway clock, over IPC. There is no HTTP creation, login, room
listing, replay, asset or administrative endpoint.

1. The server checks the host and requires a matching origin for orders.
   It finishes reading the bounded JSON body before checking access.
2. Core's [pilot policy](../server/authorization/policy.cjs) reads the live
   private store on every request. It checks the reference cookie and
   enabled account. The server matches the separate `X-T05F-Seat` header
   against that room's seat hashes. No account or actor comes from JSON.
3. Midway uses `policy.room` for the bound seat and host grant. The
   hostless circuit uses `policy.create` in local mode as an individual
   grant check on every read and order. The latter is a test convention.
   No invitations, payment provider or quota records are involved.
4. T05E independently checks the account and key against the recovered
   room. It selects the actor and returns the seat projection. Orders
   supply exactly `{ epoch, revision, order }`. The epoch belongs to the
   boot, room and actor. A seat revision counts that seat's accepted
   orders. Neither value grants access.

Responses are non-cacheable. Denials contain only `{ "error": "denied" }`.
A missing or invalid session returns 401, a failed grant or seat check
403, an unknown route or unavailable room 404 and a rejected order 409.
A client must read the room again before deciding whether to resubmit.
The tests check response bodies and headers for private values. They
compare the entire circuit view with a projection reconstructed from its
public turn history and reject Midway fields and resources.

## Re-entry and isolation

- The clients alternate readiness, circuit turns and server clock steps.
  Crossed keys, routes, account bindings, epochs, revisions and family
  orders fail. The tests compare save bytes, file identities and modification
  times across denials and check the other room across accepted transitions.
- A new child loads a shorter Midway game and a reversed circuit as the
  active definitions. The manifest versions stay fixed. Existing rooms
  recover their original fingerprints through `previousLibraries`. A
  queued circuit order fails with 409 despite a matching seat revision.
  Reopening changes only the epoch in each sampled view. The same choice
  then succeeds once with the current epoch. Midway remains in play at
  minute one and the original circuit finishes 2–1.
- With the circuit archive missing, Midway still accepts an order. Restoring
  the archive lets the player resume the untouched circuit.
- Revoking a reference stops both reads and orders for that session in
  both rooms. A second session for the same account still works. Revoking
  one circuit grant blocks that pilot across sessions. Revoking the Midway
  host grant denies both Midway seats. The other room remains playable.

## Before real Play

The supervisor simulates identity issuance, roster assignment, grants,
key delivery and scheduling. It survives the HTTP restart. Production
would need verified sessions and account changes, durable admission and
seat recovery, invitation and sponsorship checks, entitlement refresh,
quota handling and IC 004 migration. Define access for a hostless family
before enabling one. Preserve request IDs and retry behavior, presence,
pause and clock rules, retention and the product save cadence.

This is a single-writer exercise with synchronous recovery. Midway uses
the reduced T05E view and orders. Complete the player and replay permission
checks, contact filtering and revision-specific client and asset selection.
Exercise Website entry, re-entry and removal of private views on denial
with real Play clients before connecting either path.
