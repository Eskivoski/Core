# Measure Midway request latency during saves and replays

A10B follows the offline [A10 measurement](measure-midway-rooms.md) with
authorized requests against the normal Core server. Use Node.js 24 and a
complete local Midway Library. Use Library M04 at
`86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88` to reproduce the original
comparison. Record the Core revision alongside each report. The report
includes the resolved Library definition fingerprint.

Run from Core in PowerShell. Set `$library` to the local Library and
`$scratch` to an existing private temporary directory outside the checkout.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
node scripts/measure-midway-latency.cjs --library $library --profile standard > "$scratch/a10b-standard.json"
$env:LIBRARY_DIR = $library
node --test tests/a10b-room-latency.test.cjs
```

The script defaults to `--profile smoke`. Both profiles write JSON to
stdout, bind to `127.0.0.1` on an OS-assigned port, use disposable
synthetic accounts and saves, and remove their temporary files. The child
receives only local server settings and the temporary directory settings.
It uses no external services. Run one measurement at a time and record
other known activity on the host. The scheduled waits in a standard
run account for about a minute. Allow additional time for fixture
preparation, recovery, requests, and host activity. The final run on
the shared test machine took 145 seconds including those steps.

## Workloads

The driver repeats four cases in fresh processes. All have a small
paused AI room for probes, a finished room for replay, and the same
set of background rooms. A10 generates each room and captures its
history, using seed 1642 plus its index. The test restores disposable
copies of the same original files for every trial.

| Case | Background rooms after warm-up | Finished replay requests in the window |
| --- | --- | ---: |
| Baseline | Paused | 0 |
| Saves | Active | 0 |
| Replay | Paused | 1 |
| Combined | Active | 1 |

The driver uses authorized commands during warm-up to set each
background room to half speed and resume it in the saves and combined
cases. At half speed, the engine needs ten seconds of elapsed play to
reach its first quarter-minute step. Trials end around the first normal
five-second save pass and check that all background rooms retain their
original game time after restart. The server keeps its ordinary
maintenance timer and save selection. No injected stalls hold a request
or a save open.

The measured clients issue `GET estado` and `POST orden` from separate
keep-alive connections. The latter sets the paused probe room's speed to
its current value and verifies acceptance through the returned seat
revision. That command writes the probe room synchronously in all four
cases. The baseline includes this ordinary write. A third connection
drains `GET repeticion` and hashes the complete response without parsing
its JSON. Each restart probes all rooms via HTTP, checks the saved
versions and revisions of the live rooms, and verifies that the complete
finished replay matches the original A10 projection byte for byte by
length and SHA-256. Startup, warm-up, restart and post-restart replay
checks are outside the measured windows.

| Profile | Background rooms and simulated minute | Trials per case | Planned state and order starts per trial |
| --- | --- | ---: | --- |
| Smoke | 1 at minute 2 | 1 | 12 state and 5 order |
| Standard | 2 at minute 360 | 3 | 48 state and 15 order |

Standard trials use a 950 ms window around the estimated first save
time. The case order changes between rounds. Replay starts are planned
at −15, +55 and +120 ms from the estimate. Smoke uses shorter windows and
starts the two cases with paused background rooms early. The timer
estimate schedules load. The actual recorded timestamps determine
overlap. The driver allows one pending request per kind and counts slots
missed while busy or after the window. It does not extrapolate latencies
for missed slots. The test checks the four workloads, telemetry,
authorization, recovery and replay integrity with no latency or
overlap target. Child startup, requests and the test runner have
watchdog timeouts.

## Read the report

- `comparison` pools completed observations by case. It gives sample
  counts, medians, nearest-rank p90 and p95, and maxima in milliseconds.
  At three observations both upper percentiles equal the maximum.
  These are descriptive statistics. Probes from one trial share the
  same save and replay, so the probe count does not describe the number
  of independent load events.
- `trials[].probes` records planned start, actual start, request flush,
  response headers, body completion, and the corresponding server
  request timestamps. Latency runs from the client request start to
  complete body receipt, with streaming replay hashing in the client.
  Request-to-server-entry time includes the relevant client and socket
  work in addition to server queueing. The flush timestamp is when
  Node hands off the request, rather than a packet capture.
- The child records each background save from V8 serialization through
  temporary-file write and rename. It records the probe-room writes
  separately as `orderSaves`. Per-phase wall time includes operating
  system scheduling and file cache effects. It cannot isolate physical
  storage wait or guarantee physical durability.
- Replay timestamps distinguish entry through headers setup
  (including authorization and projection), JSON encoding, the
  synchronous call to `res.end`, and the server's response finish
  event. `saveDuringReplay` gives the milliseconds of each periodic save
  that intersect the replay's wait before server entry, its server span
  through `res.end` return, and its remaining client-side transfer. The latter
  may include bytes already handed off by the server.
- For state and order probes, `pendingDuringSave` and
  `pendingDuringReplay` count intersections from request flush through
  full receipt. `beforeServerEntryDuringSave` and
  `beforeServerEntryDuringReplayWork` narrow the probe span to flush
  through server entry. A synchronous save and synchronous replay
  serialization share one JavaScript thread. They can contend while
  requests wait or a response drains. Timestamp intersections show
  exposure, while latency summaries show what the particular probes
  experienced. They do not assign causality to each request.
- `heartbeats` records the excess over a nominal 10 ms server timer
  interval, including ticks whose intervals cross a window boundary.
  `resources` gives process CPU time and event-loop active and idle
  times between two IPC snapshots bracketing the window and in-flight
  work. The save observations include the first scheduled pass even
  if a replay delays that pass beyond the last probe slot. `gc` records
  GC events intersecting the window. The raw timeline uses milliseconds
  on the host monotonic clock. The driver verifies the common clock
  against the bounds of IPC round trips. GC durations and phase times
  may overlap and are not additive.

The data describes a small local synthetic workload with warm files,
one finished replay request at a time, no browser and no remote
authentication. Client scheduling, instrumentation, filesystem
activity, GC and other work on the host can affect results. Use the raw
trials to check scheduling slips and measured overlap before comparing
percentiles. The results do not establish production capacity.
