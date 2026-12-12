# T06B · Lineage recovery and replay

12 December 2026 · Local Core test based on [b32354a](https://github.com/Eskivoski/Core/commit/b32354a5666b0bea8c7ed1031dfd7e59220664e7), with [Library e908087](https://github.com/Eskivoski/Library/commit/e908087c1b9ee622bcddb69b2dbc612216d1e383) and [Website e19f8ae](https://github.com/Eskivoski/Website/commit/e19f8aebec6da2062a932d391a1867b5c5b309f7) for regression testing.

**Result.** When the process stops with a reassignment pending, the next process preserves the previous assignment and accepts the matching confirmation only once. The part of Iris that goes from 3/3 to 2/2 retains its identity when it rejoins the rest and when it splits again. After each restart, the current counters and every authorized frame match for both perspectives.

## Reproducing the test

Run from the Core root with Node 24. T06B needs no network access or external dependencies.

```powershell
node --test tests/t06b-*.test.cjs
```

The [test](../tests/t06b-recovery.test.cjs) creates temporary directories and removes them when it finishes. It uses only [Paper Sky](../tests/fixtures/t06a/scenario.json) from [Core #14](https://github.com/Eskivoski/Core/pull/14). Both rooms start from the same deployment. In one room, Ada splits off element `b` and the test keeps the binary save. In the other, Ada and Bea interleave the following changes. A, B, C, and D stand for the instances of the `iris` entry.

| Simulated time | Changes in execution order | Visible result |
| --- | --- | --- |
| 0 | Deployment | Iris has no fraction. The second Iris and Elm are independent. Bea sees only Fern. |
| 1 | Ada splits d, e, and f from A to create B. | A is 1/2 and B is 2/2 in `orchard`. |
| 2 | Ada requests `harbour` for B. Bea splits element `y` from Fern. | B remains in `orchard`. Only Bea sees Fern split. |
| 3 | B's reassignment is confirmed. B splits off f to create C. | B first moves to `harbour`. C then appears as 3/3 in `harbour`. |
| 4 | B transfers e to C and then merges into C. | C contains f and e, then f, e, and d. C becomes 2/2. B is retired. |
| 5 | Ada requests `harbour` for A. Bea requests `spring` for her new part and Bea's reassignment is confirmed. | A remains in `orchard`. Only Bea sees the change to `spring`. |
| 6 | A's reassignment is confirmed. A merges into C. | C retains all six elements, the `iris` entry, parent B, and origin `orchard`. The fraction disappears. |
| 7 | After recovery from the full merge, C splits off c and f. | C is 1/2 and D is 2/2 in `harbour`. D receives a new ID. |

Each creation, each step, and each final read runs in a [fresh Node process](../tests/fixtures/t06b/process.cjs). The test supervisor compares the initial read with the previous output before advancing. It constructs the expected history from the submitted orders, confirmations, and IDs observed during execution. It verifies private data on disk and independently reconstructs both visible sequences from the live counters. It checks room, scenario, type, instance, entry, parent, designation, affiliation, scale, origin, assignment, numbering, and exact preservation of elements per entry. It checks that cross-room, retired, and unauthorized references are rejected. The other room's binary save stays byte-for-byte identical.

## Saved data and participant views

The [test adapter](../tests/fixtures/t06b/room.cjs) uses [T03's `createRoomFormat`](../server/room-format.cjs) and [T06A's `openRoom`](../tests/fixtures/t06a/lineage.cjs) as provided. The header includes `paper-sky` v1, the fictional rules `test.lineage` v1, and T03's `saveVersion` and `historyVersion` (both 1). The definition fingerprint includes the manifest, types, deployment, participants, assignments, and permission to reassign. Its SHA-256 at this revision is `38079125d4f3bb1975778fa321aea86b1a4b94b5cf5fb38acf1d26f40a49ef04`.

- **Test process.** The V8 binary contains `state.lineage` with the T06A JSON journal, `state.time`, and the private `history` list. Each snapshot records the time and the number of events applied (`at`). Deployment is at index zero. This index preserves order even when timestamps match. The test follows Core's pattern of writing to `.bin.tmp` and renaming it to `.bin`. Recovery validates the header, definition, transitions, snapshot continuity, and clock. Reads leave the file untouched.
- **Perspective.** The test obtains copies via `view(playerId, at)` and adds a frame with time and counters only when the view changes. The 14 private snapshots produce 9 frames for Ada and 3 for Bea. A hidden order or pending request creates no empty frame that would disclose its existence. Both views exclude the journal, global indexes, and definition. Only the test supervisor gathers both outputs. Requests from the automated actor and unknown people are rejected.
- **Incompatibility.** The test covered 20 cases, including a truncated binary, unknown or missing versions, a content change with the same manifest, the wrong room, reuse of a retired instance, duplicate elements, and inconsistent snapshots. Each case rejected opening or creating a room at the same path. The test compared all bytes after saving the neighboring room, then read the compatible original again. Paper Sky has no legacy format.

## Local verification

The original run used Windows, Node 24.22.3, Playwright 1.62.1, and Chrome 158.0.8127.108. Both IC 004 SHA-256 hashes were checked against the T01 results. The T04B regression used independent checkouts, isolated temporary directories, local services, and test data.

| Run | Passed | Skipped |
| --- | ---: | ---: |
| Core baseline before T06B | 62/62 | 0 |
| T06B in isolation | 3/3 | 0 |
| T06A and T06B together | 11/11 | 0 |
| Core with T06B, including 15 browser tests and the IC 004 regression | 65/65 | 0 |

Each row is a separate run. For the full regression, set `LIBRARY_DIR` and `WEBSITE_DIR` to the corresponding checkout roots, `MIDWAY_LEGACY_SERVER` to the original IC 004 `server.cjs`, `NODE_PATH` to the module directory containing Playwright, and `CHROME_BIN` to the Chrome executable. The original verification also ran these commands from the Core root.

```powershell
node --test tests/t06*.test.cjs
node --test tests/*.test.cjs tests/scenario-website.cjs
```

## Future integration

1. **Identity and rules (U1–U3, U9–U10).** Resolve elements and scale from the room's exact revision. Validate authority by seat, side, and instance. Link each request to an effect confirmed by the engine, distinguish deliberate splits from other deviations, and handle concurrency and retries. Costs are still pending.
2. **Recovery.** Define the relationship between engine snapshots and organizational changes, review versions and migrations, and test recovery of older games. The test replays from the beginning for each snapshot. Long histories will require measuring the cost and evaluating restore points. The private Paper Sky schema is used only in these tests.
3. **Replay and presentation (I3–I4, U11).** Keep replay access conditional on the end of the game and actual permissions. At each moment, project only authorized information, including applicable contacts. Compute Arabic numbering when displaying the parts. Positioning it in the upper-right corner of the counter is pending. Zoom does not trigger a split, and overlap does not determine grouping. Historical criteria are pending.

T06B simulates participants and confirmations. Its scope excludes live orders, routes, and scenarios. The regression ran the existing server while Paper Sky remained outside the catalog, the active Midway adapter, and the interface. A live migration, external providers, and deployment are outside the scope of the test.