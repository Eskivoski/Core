# Measure Midway room saves and replays

Use Node.js 24 and a complete local Midway Library checkout. For comparison with
the A10 baseline, use Library M04 at
`86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88`. Its resolved definition SHA-256 is
`b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de`.
Record the Core commit with the report. The definition fingerprint covers content
and does not identify the Core code.

Run from Core in PowerShell, with `$library` pointing to the local Library and
`$scratch` pointing to an existing private temporary directory.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = $scratch
node scripts/measure-midway-rooms.cjs --library $library --profile smoke --seed 1642 > "$scratch/a10-smoke.json"
node scripts/measure-midway-rooms.cjs --library $library --profile standard --seed 1642 > "$scratch/a10-standard.json"
$env:LIBRARY_DIR = $library
node --test tests/a10-room-performance.test.cjs
```

Each command should exit successfully. The benchmark writes its JSON report to
stdout. Each case creates and removes a separate directory under the OS temp
path. It only reads Library. It takes no room directory, opens no listener and
makes no requests. The integration test starts the unmodified server on an
ephemeral loopback port with synthetic credentials and its own temporary saves.

## Workload

The script runs the full Midway AI mode with the US host and the Japanese
computer, normal opening behavior and no host orders. Each room uses the
requested unsigned 32-bit seed plus its zero-based index, wrapping at 32 bits.
It advances the real engine by its quarter-minute step and captures the opening,
each simulated minute and the final tick, as the server does. The same seeds
repeat across cases so that room counts share comparable histories. The save
header's activity timestamp comes from the run clock.

| Profile | Stop points in simulated minutes | Room counts | Samples per case |
|---|---|---|---:|
| `smoke` (default) | 2, 8 | 1, 2 | 3 |
| `standard` | 30, 120, 360, natural finish | 1, 4, 8 | 11 |

A match that finishes early stops there. Use the actual frame count and end
minute from `fixtures`. Each case prepares its original rooms once and verifies
an unreported warm-up batch. It then measures repeated saves over existing files,
one sequential startup recovery pass, and one offline replay per recovered
room. Batches run serially and recovery holds the batch in its room map.

The script uses the current catalog, engine, binary format and replay
projection. It binds the server's private capture, persistence, startup
recovery and replay routines to local benchmark inputs. The source anchors
depend on the current server layout. If a block changes, review its semantics
and update the anchors where needed. The test compares the benchmark's
finished-replay JSON with the real endpoint. Earlier checkpoints use the same
projection offline to measure shorter histories. The HTTP route still denies
live replays.

## Report fields

- `preparation` is one observation per case for fixture creation and start,
  engine ticks, captures and total preparation. `catalogLoadMs` is a single
  observation before the cases.
- `raw` contains each measured batch. `v8Bytes` counts the complete binary
  saves. `replayBytes` counts the uncompressed UTF-8 JSON. Both are totals
  across the rooms in the batch.
- `saveMs` includes V8 serialization, the temporary-file write and the atomic
  rename. `savePreparationAndOverheadMs` is the residual after those phases.
- `startupRecoveryMs` includes file listing, disk reads, deserialization,
  catalog resolution and validation, RNG attachment and room admission.
  `resolveAndValidateMs` is the catalog time after deducting attachment.
  `startupOtherMs` holds the remaining time, including clock and presence
  resets, the normal disconnect pause for live rooms, and map insertion.
- `replayProjectMs`, `replayStringifyMs` and `replayParseMs` cover server
  projection from saved snapshots, JSON encoding to a JavaScript string, and
  parsing that string. There is no simulation rerun for replay. JSON byte
  counting, HTTP, transport and browser rendering are outside these durations.
- `verificationMs` tracks comparison of the full restored room, including
  ordered frames, reports, audit, version fields and expected startup
  changes, plus four RNG draws and a SHA-256 comparison of the complete replay
  JSON against the original. Verification has its own timing.
- `summary` gives sample count, median, and nearest-rank p90 and p95. With 11
  observations p95 is the maximum. With three observations both percentiles
  are the maximum. Use raw observations to investigate individual spikes.

Disk timings include synchronous calls and can benefit from the OS file cache.
The persistence code does not flush storage. Batch duration reflects this
machine and its background activity. The workload excludes concurrent clients,
request latency, network traffic, auth and SQLite costs, and browser behavior.
Keep the same Node build, Library fingerprint, profile, seeds and filesystem
when repeating a comparison. Record any other jobs running on the host. The
profiles serve local measurement and have no capacity or CI latency threshold.
