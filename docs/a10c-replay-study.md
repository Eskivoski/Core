# A10C · Finished replay delivery

Keep the server unchanged. A single retained UTF-8 body helped a second
request by the same participant in this local experiment. The first
request still blocked the event loop, and the body occupied 20.05 MiB
between requests. We do not know how often a second request would hit
before another participant, room or revision displaced it.

[A10](measure-midway-rooms.md) found that generating JSON took much
longer than projecting the frames. [A10B](measure-midway-latency.md)
also found substantial time inside `res.end` with a string. Reusing the
encoded bytes tests both costs without moving a large object graph to a
worker. This experiment targets repeated reads only.

## Reproduce in isolation

Run from Core with Node 24 and a complete local Midway Library. Use a
private scratch directory outside the checkout. Run one command at a
time on an otherwise idle machine. Record the Core and Library commits
and any competing load alongside the JSON.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
$env:LIBRARY_DIR = $library
node --test tests/a10c-replay-study.test.cjs
node scripts/a10c-replay-study.cjs --library $library --profile standard > "$scratch/a10c-standard.json"
```

`smoke` (default) runs one pair of processes. `standard` runs four
pairs, alternating which method goes first. Both run an additional
validation process outside the summaries. The test checks behavior,
accounting and cleanup without speed targets. Timeouts guard against hangs.

### Controls and access

- A10 creates three synthetic saves once. Each child recovers the same
  files. The paused room at minute 2 (seed 1642) warms the connection
  and policy read with a denied request. The timed room matches A10B's
  standard finished AI room (seed 1645, 421 frames). A second finished
  room uses the A10 loop with two human seats (seed 1643).
- Each fresh child binds an ephemeral loopback port. Its environment
  contains only local paths and listener settings. The parent issues
  two sequential requests on a keep-alive agent and hashes the entire
  uncompressed response as it arrives. There are no concurrent orders,
  periodic writes, browser parsing, external identity providers or remote
  clients in this workload.
- The probe compiles the checked-out server in memory and inserts one
  hook after the finished-game check. It requires a unique source anchor.
  Both paths use the server's ordinary route, seat and current access
  checks on **every request**. The control executes the original projection,
  `json` and string send. On a miss the experiment also executes that
  projection and JSON encoding, measures the UTF-8 byte length, allocates
  and fills one exact-size buffer and passes it to `res.end`. Only a hit
  skips projection and encoding. Both return the same JSON content type
  and `Cache-Control: no-store`.
- One slot holds at most 24 MiB of **body bytes**, chosen to fit the
  roughly 20 MiB reference with limited headroom. A mismatch evicts the
  previous entry before encoding. Larger bodies take the ordinary string
  path without retention. This limit excludes metadata, heap temporaries,
  HTTP queues and other process memory. Only one transfer is in flight.
  The experiment assumes replay data is fixed for a recovered room and
  revision. A weak reference checks object identity. The key also includes
  room ID, scenario and rules versions, definition, save and history
  versions, room revision, side, account and seat binding. A denied request
  never consults or changes the slot. There is no expiry timer.
- The driver requires full receipt and matching length and SHA-256 against
  A10's original server projection on each success. The validation process
  exercises missing credentials, a mismatched account, actual reference
  revocation and restoration, an unfinished game and switches between
  rooms and participants. Both PvP participants currently receive identical
  bytes, so it also requires a miss when the recipient changes. Unit tests
  vary versions and identities independently and exercise the byte limit.
- After every process the driver compares save names, modification times
  and SHA-256 values. It destroys the client agent, closes the listener,
  clears the slot, waits for clean exit and removes the temporary directory.
  The probe avoids the server's normal signal handler that rewrites saves
  during shutdown.

### Reading the report

`summary` groups `trials` by method and request position. The median
averages the middle two of four observations in the standard run.
Nearest-rank p90 and p95 both equal the maximum at this sample size.
`validation` is separate. All durations use monotonic milliseconds.
The driver checks the child clock against its startup interval.

- `responseMs` runs from client start through complete body receipt,
  including streaming hashing. `headersMs` ends at the response headers.
  Server phases separate routing and authorization, lookup, projection
  through entry to `writeHead`, JSON from headers setup to entry to
  `end`, buffer preparation, and the synchronous `endMs` call. Skipped
  steps count as zero. `synchronousMs` measures server entry through
  return from `end`, including instrumentation and local scheduling.
- `flushMs` and `receiveMs` both start at the call to `end`. They end at
  the server finish event and full client receipt respectively. Both
  include `endMs`. The string path can perform UTF-8 work in that call.
  These intervals overlap and cannot be summed or interpreted as pure
  network time.
- `maxDelayMs` is the largest excess over a nominal 10 ms interval in
  that request. The server starts the timer at entry and includes the
  first tick after both finish and the client's drain acknowledgement.
  Short requests can include timer noise and IPC. This measures a delay
  observed by a timer, with no inference about command latency.
- Memory snapshots are server-process bytes except `highWaterKiB`, the
  cumulative maximum RSS in KiB. Sampled RSS and heap growth use the
  largest observed increase over request entry across phase boundaries.
  Transient peaks can fall between samples. Array buffers are included
  in external memory. `retainedBytes` counts only the slot's body.
- The child runs two explicit collections at startup, after **each**
  drained request and after clearing the slot. These make retained memory
  easier to inspect and affect subsequent allocation behavior. They occur
  outside response and delay windows. `gcMs` records their cost. `fixtureMs`
  includes original projections and hashes, `startupMs` includes recovery
  and initial collections, and `shutdownMs` includes closing the listener,
  clearing, final collections, IPC and exit.

## Local reference

Core base `b55d57334aef99f2724e8bb4a7896be98ad13247` with A10C,
Library `86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88`, Node 24.22.3,
Windows x64, i9-13900H, shared machine. Four observations per row.
Values are independent medians in milliseconds. Delay is the median
of per-request maxima.

| Method | Read | Projection | JSON | Buffer prep | end | Through receipt from end call | Full response | Delay |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | First | 12.6 | 97.1 | 0 | 37.1 | 75.2 | 185.2 | 138.2 |
| Slot | First | 12.2 | 98.3 | 33.5 | 2.0 | 40.0 | 185.8 | 137.3 |
| Current | Repeat | 8.6 | 107.3 | 0 | 46.3 | 90.1 | 207.8 | 153.4 |
| Slot | Repeat | 0 | 0 | 0 | 2.3 | 43.5 | 45.2 | 9.4 |

Every timed body measured 21,027,720 bytes with SHA-256
`8ff50cd1190e5df95dd45f7fa513cb2435e56e609f5695241d3ca7427758e2b5`.
First-response ranges overlapped (179–230 ms current, 181–195 ms slot).
Repeat ranges were 185–248 and 40–59 ms. The median of the two response
times added within each process was 393.0 ms current and 234.2 ms with
the slot, excluding the gap and forced collections.

Median post-collection RSS after the second request was 135.2 MiB
current and 155.4 MiB with the slot. Clearing took about 0.01 ms.
Final collections took 25.5 ms in the experiment. Array buffers fell
from 20.25 to 0.20 MiB and RSS to 135.3 MiB. Both median lifetime
RSS peaks were near 215 MiB. Dropping the reference does not guarantee
immediate return of memory to the OS.

The machine was shared and competing activity was uncontrolled. The
fixed same-recipient pair favors reuse. These samples establish neither
a hit rate nor production capacity. Before considering a server change,
measure actual repeat frequency and competing working sets. If first
reads dominate, separately test off-thread preparation including input
copy, queueing, worker memory and output transfer.
