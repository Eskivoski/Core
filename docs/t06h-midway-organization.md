# T06H · Midway organization pilot

Enable `MIDWAY_PILOT_ORGANIZATION=1` on a local Midway test server. Use
`HOST=127.0.0.1`, no trusted proxy, no public demo and only loopback
origins and sign-in services. Production mode and forwarded room requests
are rejected. Use disposable accounts and storage. The
optional P1 developer fixture must use sandbox mode with empty merchants,
plans and subscriptions. No Website, scenario or Library edits are needed.

## Eligibility

Only new `midway-1942` rooms with eligible counters use this feature.
In demo, AI and PvP the engine selects the roster, including demo counts.
A pilot entry needs a historical counter, a carrier origin, a fighter type
without scouting, at least two aircraft in the deployment and no opening
patrol, opening search or first-launch restriction. With M04 this covers
the embarked Wildcat and Zero groups. Both Yorktown VF-3 entries remain
independent. Users can organize their own groups during setup before
marking themselves ready and during play, including while paused. Orders
stop at the end of the game.

A part must be ready at its effective home, with positive current strength,
an operational base, no mission, pending transfer, wave or active elements.
Native diversions are ineligible. A split needs a free group slot on the
current deck. Redistribution and reunion require different ready instances
of the same deployment entry at the same effective home. These are pilot
constraints. Historical grouping criteria and organization costs remain open.

## HTTP and counters

Use the usual authenticated Midway room endpoints, session check and order
envelope `{id, epoch, revision, cmd}`. The room supplies the scenario, side
and instance namespace. Read `game.organization.units` when present. Each
offer has `id`, `actions`, `targets.merge`, `targets.reorganize` and
`assignments`. Match the ID in `game.flights`. An empty list or a missing
offer disables the corresponding action. The server recomputes eligibility
on submission. Each command includes `kind: "organization"` and `from`.

| Action | Additional fields | Result |
| --- | --- | --- |
| `split` | `count` | Create one server-assigned UUID with the selected strength. |
| `reorganize` | `count`, `to` | Move survivors to a compatible part. |
| `reassign` | `assignmentId` | Issue the engine's normal transfer order during play. |
| `merge` | `to` | Combine both parts under the lower-numbered instance and retire the other one. |

Both counts select a positive integer strictly below the current strength.
The model uses the game's aggregate aircraft counts. It preserves the sum
of current and initial strengths separately. Earlier losses stay with the
source on a partial move and follow the source on a whole reunion. A lost
group remains in the engine's roster and history. The pilot makes no
individual airframe identities.

The friendly counter carries the scenario, type, instance, original
`entryId`, origin, effective assignment, profile and designation. A
user-created child also carries `parentId` and gets its own group number
in the engine's reports. Part ordinals are allocated in split order within
each deployment entry. A reunion retains the lower participating ordinal.
Retired ordinals stay reserved and other parts keep their numbers. A complete
sequence can display its size as a fraction. If there are gaps, every badge
in the family shows its ordinal alone. Native diversions retain their
historical reference and effective assignment without a part badge.

Transfers require a friendly operational destination with space at
submission and a valid engine transfer. There is no slot reservation.
Launch, cancellation, changes of orders, recovery, capacity checks and
service use the normal engine. `transferDestination` expresses intent.
Only a change of `home` changes the counter. A request can result in a
different landing or no landing.

## Persistence and visibility

The pilot uses save and history versions 2 with the same resolved Library
fingerprint. Version 1 rooms keep their ordinary reader even when the flag
is enabled. A server lacking support rejects the new format before retention
or writes. Keep the matching Library and flag for re-entry. Standard
version 1 tools such as the scenario inventory cannot validate these files.

Each seat keeps private request receipts for the life of the room. A
duplicate returns the current view with the original status. A reused ID
with changed input, a stale revision or an unknown request from a previous
boot returns 409. A rejected operation returns 422 and consumes a seat
revision like other Midway orders. Refresh after conflicts. An organization
order advances only the issuing seat's view version. Receipts, the activity
timestamp and the staged simulation are saved together by the ordinary
single-writer atomic rename. Each accepted operation adds an audit entry
and a replay frame. This increases save size with the number of operations.

Recovery checks the allocation history, identities, surviving counts and
retirements against the deployment and recorded frames. Replay includes
the initial roster, setup edits, order frames, normal samples and effective
home changes. Several frames may share one game time. Only authorized
participants in a finished game may retrieve the full Midway replay,
including both sides. No extra live intelligence is sent to opponents.
Live and replay ordinals come from the existing organization journal.
Reunions recorded by older versions keep their saved surviving instance,
which takes the lower ordinal from that frame onward.

## Verification

Run `node --test tests/t06h-midway-organization.test.cjs` with Node 24 and
`LIBRARY_DIR` pointing to Library M04, or set `M04_LIBRARY_DIR` separately
when using the multi-version suite. The tests use the regular HTTP server,
loopback sign-in and temporary files. To avoid waiting for a full match,
the long replay test stops the listener, runs the engine and server capture
functions against the same binary and restarts the server. A separate
diversion test supplies synthetic landed elements and a loss. It checks a
boundary case outside normal single-element fighter missions.
