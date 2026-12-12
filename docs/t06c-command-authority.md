# T06C · Paper Sky command authority

This experiment tests deliberate unit organization in the [Paper Sky fixture](../tests/fixtures/t06a/scenario.json).
It uses the [T06A lineage model](../tests/fixtures/t06a/lineage.cjs) and the
[T06B room adapter](../tests/fixtures/t06b/room.cjs) unchanged. It has no runtime entry point.

Run the isolated tests from the Core root with Node 24 and its built-in SQLite module.

```sh
node --test tests/t06c-*.test.cjs
node --test tests/t06*.test.cjs
```

## Trust and request identity

The [test supervisor](../tests/fixtures/t06c/exercise.cjs) creates a disposable room and keeps the private seat
grants. There is one human per side. Each call to `submit(actor, request)`, `view(actor)` or `replay(actor)`
must match the room, human player, side and random seat ID in the stored grant. The harness supplies
the actor separately. Identity fields inside a request are invalid. Real authentication, revocation and
end-of-game checks belong to the host. The fixture simulates post-game permission with an explicit
`replayFor` list, empty by default.

An example request separates two elements of Iris.

```json
{
  "requestId": "split-1",
  "revision": 0,
  "order": {
    "kind": "split",
    "from": {
      "roomId": "aaaaaaaaaaaaaaaaaaaaaaaa",
      "scenarioId": "paper-sky",
      "typeId": "kite",
      "instanceId": "iris"
    },
    "elements": ["e", "f"]
  }
}
```

The [authority](../tests/fixtures/t06c/authority.cjs) validates the JSON envelope and tries the order on a
disposable T06A model at the confirmed prefix. T06A checks the entire reference on both ends, including
the catalog type, active instance and side. Unknown, retired and foreign references all yield
`Invalid request`. A presentation change, zoom, part number or automatic diversion cannot issue a split.

| Explicit order | Confirmed change |
| --- | --- |
| `split(from, elements)` | Transfer a nonempty proper subset to a fresh child with the source assignment. Return the committed child ID. |
| `reorganize(from, to, elements)` | Transfer a proper subset between compatible parts of one entry. |
| `merge(from, to)` | Transfer the whole source and retire its ID. The destination survives. |
| `reassign(from, assignmentId)` | Record the order and its matching effective assignment together. Only this part changes assignment. |

Origin, affiliation, entry and parent continue to come from T06A. Fractions are derived when projecting.
These fixture constraints make no decision about costs, historical compatibility, distance or timing.

## Admission, decisions and retries

1. Authenticate before looking up an ID. The key is the room, seat and request ID. IDs use 1–80 lowercase
   ASCII letters, digits, dots or hyphens. An exact retry returns the saved outcome even if the seat has
   advanced or the source has retired. Compare the entire request, including revision and ordered arrays,
   ignoring object key order. Different content under the same key yields `Request ID conflict`.
2. A new request must carry the seat's current nonnegative integer revision, initially zero. Admission
   consumes exactly one revision and creates a pending ticket. Stale or future revisions, invalid orders
   and a second outstanding request for that seat reserve nothing. The other seat can proceed independently.
   The one-pending limit is a concurrency choice for this two-seat exercise.
3. Only the private adapter reads `pending()` and calls `settle(ticket, status)`. The full ticket binds a
   random token, room, player, side and original request. A confirmation applies the stored order through
   T06B and checks the exact new T06A events before committing. A rejection releases the seat without
   changing any counter or frame. Either decision is final. Duplicates return the original receipt,
   while an altered ticket or contradictory decision fails. A new attempt after a rejection needs a new ID
   and the current revision.
4. A receipt contains `requestId`, the revision **at admission**, `status` (`pending`, `confirmed` or
   `rejected`) and, for a confirmed split, `childId`. Use `view` for the latest revision. No retry
   generates a second committed child, transfer or effective assignment.

## Persistence and visibility

The [test store](../tests/fixtures/t06c/store.cjs) uses a separate temporary SQLite file per room.
`BEGIN IMMEDIATE` serializes access across Node processes before they read the checkpoint. One row
holds the T06B binary and the private T06C ledger. T06B works in a disposable directory. Admission and
rejection keep the binary byte-for-byte identical. Confirmation commits the new binary and decision
together before returning a receipt. A failed transaction leaves the previous checkpoint available.

Each operation reloads the T03-validated T06B binary, reconstructs seat revisions and outstanding tickets,
checks each admission against its historical prefix and compares the complete confirmed event sequence
with the lineage journal. Recovery errors are opaque to players. This design exercises atomic local
changes and retries across restarts. It does not cover external side effects, adversarial storage,
large histories, migration or distributed delivery. Prefix validation is quadratic in the length of a
fully confirmed history.

The player sees only their own revision, pending request ID or null, and authorized counters. Replay
contains only changes to that perspective. All T06C captures use the same synthetic time zero so a
global sequence number cannot reveal hidden activity. Private tickets, seat credentials, other players'
orders and the room cursor never appear in these projections.

The [authority tests](../tests/t06c-authority.test.cjs) compare receipts, private events, binaries and
permitted frames, including a forced write failure and inconsistent ledgers. The
[concurrency tests](../tests/t06c-concurrency.test.cjs) start independent Node processes at a barrier
and check competing requests, duplicate deliveries, opposing decisions and concurrent seats.
