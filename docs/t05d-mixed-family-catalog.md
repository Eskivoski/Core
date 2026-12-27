# T05D mixed-family catalog

The test combines Midway, a synthetic Midway variant and the fictional T05A
circuit in one Core catalog. Production callers keep using
`createCatalog(options)`. Only test code supplies the second argument.

```js
const { createCatalog } = require("./server/scenario-catalog.cjs");
const catalog = createCatalog({ file, library, basePath: "/pilot" }, { enableTestCircuit: true });
const { engine, format } = catalog.resolve("/circuit/").route.current;
const room = { id, activeAt: Date.now(), ...format.metadata, ...engine.create("local") };
const view = engine.project(room, "luna");
```

In this excerpt `library` points to Midway, `id` is a new room ID and `file`
is a private test catalog. This example resolves paths from the Core root.

```json
[
  { "id": "midway-1942", "launchBase": "./" },
  { "id": "t05a-circuit", "launchBase": "circuit/", "libraryDir": "tests/fixtures/t05a" }
]
```

The tests build this configuration in a temporary directory with absolute
Library paths. The segment exercises the catalog resolver only. No HTTP
handler, environment setting or Play entry enables the experiment.

## Selection and recovery

The [reader](../server/scenario-content.cjs) validates the manifest once per
root. The [selector](../server/scenario-adapters.cjs) pairs its content
reader with its simulation before any deployment is read. Every current
and archived root goes through the same checks. Module paths and functions
are fixed in Core. Catalog entries and scenario JSON cannot supply code or
enable another family. Unsupported rules or versions stop catalog creation.
The existing `loadScenario(library, id, content)` API retains its Midway default.

| Rules | Accepted content | Per-revision behavior |
| --- | --- | --- |
| `aeronaval.midway` v1–3 | [Supported Midway revisions](midway-room-versions.md) and compatible variants with their declared modes | The Midway engine, sides, client configuration, artwork and counter projection use that revision. Recovery validates game state and replay frames and reattaches the random generator. |
| `test.air-navigation` v1 | Only `t05a-circuit` with the explicit test option and `local` mode | T05B supplies turn order, available actions, participant views and scoring. Recovery replays accepted orders and checks the resulting state. There are no naval sides, scripts or counters. |

Use the route's current revision for creation. For a saved T03 room call
`catalog.recover(room, expectedId)` first, then `catalog.context(room)`.
The latter checks the complete versioned header. Only recovery validates
the state and history. Use `catalog.definitionInfo(sha256)` for a digest-only
inventory without access to the reader.
The T03 envelope and version numbers are unchanged. Only the original
compatible Midway definition can accept unversioned IC 004 data.

## Reproduce with Node 24

Set `LIBRARY_DIR` to a complete Midway Library checkout (default
`../Library`). Set `MIDWAY_LEGACY_SERVER` to the original IC 004
`Server/server.cjs` to include the legacy binary test.

```sh
node --test tests/t05d-catalog.test.cjs
```

The suite uses disposable data and loopback servers to obtain authentic
Midway saves. A fresh Node process reads a Midway game and a two-turn
circuit from disk. The current circuit now has reversed beacons with the
same manifest version. Recovery requires the original fingerprint in
`previousLibraries`. Both games advance, the circuit finishes 2–1 and
the Midway file stays byte-for-byte identical. The test reopens the final
circuit and separately swaps fingerprints, state and histories in both
directions to verify rejection.

## Boundary with Play

The test writes V8 rooms directly. The [T05C browser fixture](t05c-air-circuit-ui.md)
still has its own session wrapper. Midway's `projectCounters` expects
already scoped inputs. Full player visibility and replay access remain
in the existing HTTP server. Play would need family-specific room creation,
turn or clock handling, authenticated seat-to-actor and viewer mappings,
authorized state and replay projections, and a client selected for the
recovered revision. Website discovery, access policy, invitations and
end-to-end re-entry would need separate decisions and tests. The circuit
remains a local exercise.
