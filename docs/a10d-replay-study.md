# A10D · First replay response with a Node worker

This is an isolated measurement of JSON and UTF-8 encoding on a worker.
The live server, storage, replay format, client and A10–A10C remain unchanged.

## Reproduce

Use Node 24, a local Midway Library and a private scratch directory outside
Core. Run from Core with no other workload if possible. Record both commits,
the host load and the JSON. Use a fresh output name for each run.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$env:LIBRARY_DIR = $library
node --test tests/a10d-replay-study.test.cjs
node scripts/a10d-replay-study.cjs --library $library --profile standard > "$scratch/a10d-standard.json"
```

- `standard` runs four pairs of fresh server processes, alternating order.
  `local` uses two pairs for a shared machine. Each server handles two
  measured requests in sequence. Both repeat the entire projection and
  encoding for the same recipient. The worker starts inside the first
  request and stays alive for the second. There is no response cache.
- `smoke` (default) runs one pair. It samples the first, middle and last
  frames of each finished room **before** saving and computing the reference
  response. The test checks behavior and accounting without speed targets.
  Timeouts guard against hangs.
- Each profile runs one additional validation process outside the summaries.
  Only full profiles include the extra pair of simultaneous replay reads.
  All servers use ephemeral loopback ports and a restricted environment.
  No browser, external identity provider or real save directory is involved.

## Workload and boundaries

The driver loads the fixture portion of [A10C](a10c-replay-study.md) in
memory and calls its private builders. A10 creates three saves once. Each
child recovers the same files. The paused room (seed 1642, minute 2) warms
both connections with a rejected replay and a successful state read.
The timed AI replay uses seed 1645 and 421 frames in the full profiles.
The finished PvP room (seed 1643) has two accounts with separate seats.

The probe compiles a private copy of the checked-out server. A single
source match after the finish gate wraps the original projection in a
function. Dispatch, seat resolution, current access policy, room metadata
and counter projection come from Core. The control calls the server's
`json` with that projection. The experiment posts the projected graph
by structured clone on the main thread. The worker stringifies it,
measures its UTF-8 length, checks A10C's 24 MiB output limit, allocates
an exact buffer and writes it. It transfers the backing store and sends
a separate timed receipt confirming detachment. The main thread matches
the job ID, rechecks access and binding, then sends the bytes with the
original JSON content type and no-store policy.

Only one job can run, including HTTP delivery through server response
close. One more request can wait without projecting. Excess work gets
503. The output cap excludes the input graph, string, worker heap and
transport queues. The input bound comes from the fixed synthetic workload.
The probe assumes finished history is immutable within a room revision.
It checks room object identity, ID, revision, scenario, rules and content
versions, save and history formats, side, account and seat hash and revision.
Only the job ID and projection go to the encoder along with a test control.

### Verification

Every successful replay must match the byte count and streaming SHA-256
of A10's original projection. Denials must match the expected status and
error body. The validation process exercises missing credentials, account
mismatch and unfinished play. Deterministic IPC barriers hold a worker
after input delivery to exercise both HTTP cancellations, overflow,
an uncaught worker exception with a queued guest, access revocation at
entry, in the queue and during encoding, restoration and a revision bump
in memory. A queued job rechecks access before projection. A stale result
is discarded. Host and guest currently receive identical PvP bytes, so
the test also verifies side and distinct job sequence numbers.

After each process the driver compares file names, modification times
and hashes. It destroys client agents, closes the listener without the
normal save-on-signal handler, checks worker exits and empty queues, waits
for a clean child exit and removes the private temporary tree. The driver
kills an unresponsive child on timeout. A cancelled active job retires
the worker. Failure returns 503 and the next job starts a new worker.

## Interpreting the JSON

All intervals use the host monotonic clock in milliseconds. The parent
checks the child startup timestamp and HTTP entry times. Each summary
reports sample count, median, nearest-rank p90 and p95 and maximum. At
two or four replay samples per row, both tail ranks equal the maximum.

- `responseMs` spans client start through full uncompressed receipt,
  including streaming hashing. `endMs` times the synchronous HTTP call.
  `flushMs` and `receiveMs` run from that call through server finish
  and client completion respectively. The control performs UTF-8 work
  inside the call. These intervals overlap.
- `startupMs` in the summary spans worker construction to script readiness.
  It overlaps input submission. Trial-level startup includes server recovery.
  `postMs` measures synchronous submission, including serialization.
  `inputMs` runs from the same start through worker callback entry,
  including clone reconstruction, scheduling and any remaining startup.
  Neither isolates pure copy time. `transferCallMs`, `transferMs` and
  `receiptMs` start at the outgoing worker post and end at its return,
  main-thread body arrival and receipt arrival. Do not sum nested intervals.
- `mainBusyMs` estimates main-thread wall time from server entry through
  return from string send or input submission, plus the worker path's
  body callback and receipt through return from buffer send. It includes
  instrumentation, access and scheduling, excludes asynchronous waits and
  omits callback dispatch overhead. `longestBlockMs` takes the largest of
  these sections. `maxDelayMs` is the maximum excess over a nominal 10 ms
  heartbeat through the first tick after server finish and driver drain,
  including the final outstanding poll. These measures answer different
  questions. Neither measures CPU time.
- The server signals replay entry over IPC. The driver immediately polls
  the paused room on a separate keep-alive connection and tries every
  20 ms until replay receipt, up to 32 opportunities. Busy slots are
  skipped. Each reply must have the expected ID, version, minute and pause.
  `pollMs` pools complete reads whose client intervals intersect the replay.
  `maxPollMs` summarizes the worst such read per replay. A missing overlap
  yields no latency sample. Slow replays can permit more polls. Read the
  counts, starts, skips and maxima alongside the pooled percentiles.
- Timed replay reads have no competing replay. See `validation.burst` for
  actual queue wait after authorization in an unforced concurrent pair,
  separated from client start to server entry. Other queue observations
  contain artificial holds and serve only to check behavior.
- RSS covers the whole server process, including the worker. Other memory
  fields are per isolate, in bytes. Worker and main RSS must not be added.
  `sampledPeakRss` uses phase boundaries and can miss peaks.
  `highWaterKiB` is the cumulative process maximum in KiB. Snapshots after
  drain include two forced collections per live isolate, main first.
  Shutdown samples follow worker exit. Collections occur outside latency
  windows and can affect later allocations. RSS can stay high after release.
  The environment and each trial include free memory and aggregate CPU
  counters from the OS. They include other activity on the machine.

## Local result and recommendation

Keep the current delivery path. The worker shortened the largest measured
main-thread block and let more state requests finish, but copying this graph
still blocked the server. Even with a reused worker, response time was
about twice the corresponding control and RSS grew substantially.

Core base `23b5a35e41046be0713ee439fdf4f732a8f90ef9` plus A10D, Library
`86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88`, Node 24.22.3, Windows x64,
i9-13900H. The shared-machine `local` run took 43.2 s. Chrome process
counts were 86 before and 69 after. Aggregate CPU counters showed about
44% busy time including this run. These figures cannot isolate competition.

Each row contains two observations. Times are independent medians in ms.
Delay and slowest poll are medians of the two per-request maxima.

| Method | Read | Full response | Main busy | Longest block | Delay | Slowest poll | Overlapping polls | Skipped slots |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | First | 688.1 | 496.6 | 496.6 | 487.3 | 613.7 | 3 | 33 |
| Worker | Cold | 1579.8 | 349.6 | 343.0 | 333.7 | 349.3 | 42 | 22 |
| Current | Repeat | 750.6 | 572.1 | 572.1 | 562.7 | 748.8 | 2 | 38 |
| Worker | Reused | 1495.4 | 357.7 | 348.2 | 338.3 | 354.8 | 42 | 22 |

All eight timed responses matched the reference of 21,027,720 bytes and
SHA-256 `8ff50cd1190e5df95dd45f7fa513cb2435e56e609f5695241d3ca7427758e2b5`.
First response ranges were 618–758 ms current and 1524–1636 ms worker.
The worker took 274.0 ms to start. The input interval, including that
overlap, dominated the cost of returning the transferred buffer.

| Method | Read | Project | Post | Input | JSON | UTF-8 prep | Transfer to arrival | end |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | First | 38.3 | — | — | 298.1 | in end | — | 157.6 |
| Worker | Cold | 51.3 | 276.8 | 891.2 | 318.7 | 149.1 | 0.74 | 5.8 |
| Current | Repeat | 29.8 | — | — | 342.3 | in end | — | 197.3 |
| Worker | Reused | 57.7 | 289.2 | 784.4 | 339.0 | 155.9 | 0.64 | 8.8 |

In the separate burst, the host finished in 1592.6 ms. The guest spent
311.9 ms before server entry and 989.2 ms in the queue, finishing in
2815.3 ms. One pair cannot establish a typical queue delay.

| Median server RSS in MiB | Warm connections | First after GC | Repeat after GC | Lifetime peak through repeat | After shutdown GC |
| --- | ---: | ---: | ---: | ---: | ---: |
| Current | 123.3 | 138.8 | 139.3 | 220.6 | 138.8 |
| Worker | 117.8 | 201.2 | 278.9 | 360.0 | 273.3 |

The worker's first heap sample after encoding was 77.7 MiB and fell to
6.2 MiB after collection. Both worker runs still showed high process
RSS after thread exit. All five children exited cleanly with unchanged
saves. These samples cannot distinguish allocator retention from other
sources of RSS growth. They cover neither slow clients nor live writes,
production capacity or long-running memory behavior. A follow-up should
test a smaller input representation and repeated load under controlled
conditions before considering any change to the server.
