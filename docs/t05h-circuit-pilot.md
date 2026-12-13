# Local glider circuit rooms

The test pilot serves Midway and the fictional T05A circuit from one Core
process. Run `node --test tests/t05h-circuit-pilot.test.cjs` with Node 24
and `LIBRARY_DIR` set to a compatible Midway Library. The test starts the
real server and an OTP stub on ephemeral loopback ports. It supplies
temporary accounts, grants, private files and a disposable client fixture.

## Enable the local pilot

Use the [account server](../server/README.md) with a private `DATA_DIR`,
`MIDWAY_ACCESS_FILE` and `MIDWAY_SESSION_SECRET_FILE`. Keep the account
files and saves outside all public asset roots. Set `HOST=127.0.0.1`,
`PUBLIC_ORIGIN=http://127.0.0.1:<port>` matching `PORT`, and for example
`PUBLIC_BASE_PATH=/pilot`. Use the T04B loopback mock for
`MIDWAY_SUPABASE_AUTH_URL` and its test key for
`MIDWAY_SUPABASE_PUBLISHABLE_KEY`.

The switch is `CIRCUIT_PILOT_PLAYERS_FILE`. Point it to a private JSON
object with the two distinct test accounts verified by the mock.

```json
{
  "luna": "supabase:00000000-0000-4000-8000-000000000001",
  "sol": "supabase:00000000-0000-4000-8000-000000000002"
}
```

In the schema 1 access store enable both accounts and give each an
approved `subscriptions["t05a-circuit"]` grant with a future `expiresAt`
in Unix milliseconds. Point `SCENARIO_CATALOG_FILE` to a private file
like the following. Replace the sample path with the actual fixture root.

```json
[
  { "id": "midway-1942", "launchBase": "./" },
  { "id": "t05a-circuit", "launchBase": "circuit/", "libraryDir": "/path/to/Core/tests/fixtures/t05a" }
]
```

Startup rejects production mode, remote origins or authentication, a
trusted proxy, public demo mode and reference login. Requests must come
directly through the loopback authority. Optional Midway P1 testing
accepts only sandbox developers with empty merchants, plans and
subscriptions. A sponsored Midway guest still needs a personal circuit
grant. Circuit play never consumes a Midway invitation.

## Routing and recovery

The T05I client supplies `interface/circuit/index.html` with
`{{CIRCUIT_BASE_PATH}}` and a flat `assets.json` array of public filenames.
Only named regular files with supported non-HTML asset types are served.
An absent or invalid package leaves the game API available and returns
503 for an otherwise accessible HTML page. T04C stages Website separately.

Use `?scenarioId=t05a-circuit` on circuit pages and game API requests.
The shared email form also accepts its usual unqualified requests.
Use the account session cookie and echo the `X-Midway-View` tag returned
by `GET api/access` to detect a changed session. Send JSON with
`X-Midway: 1` on writes.

| Route relative to the circuit base | Behavior |
| --- | --- |
| `GET /` and `GET /partida/<id>` | Lobby and authorized room shell |
| `GET /api/access` | Offers `local` to a verified, individually entitled participant |
| `POST /api/partidas` | Accepts `{"scenarioId":"t05a-circuit","mode":"local"}` and returns 201 with `id` and `scenario` |
| `GET /api/partida/<id>/estado` | Lifecycle projection with the participant's `seat` |
| `POST /api/partida/<id>/orden` | Accepts only `epoch`, `revision` and `order` and returns the new projection |

At the **account base**, `GET api/partidas` combines authorized games in
descending activity order. Circuit rows use the saved scenario identity,
`mode: "local"`, `side` equal to `luna` or `sol`, and phase `play` or
`finished`. Each player needs a current session and grant on every read
and after the complete body of a write. A 409 requires a fresh read
before the next choice. Never automatically repeat a rejected order.

Use one writer per private data directory. Circuit files live under
`DATA_DIR/circuit/`, outside Midway's clock, replay and expiry processing.
The pilot bounds creation at 50 saved circuit files. Use fresh disposable
data for another run. A successful turn flushes a new temporary file
before replacement. The server derives seat keys from a domain-separated
HMAC of the private session secret, room, seat and account. Only hashes
are saved. Keep the same secret and roster across restarts. A new boot
invalidates pending orders.

New rooms use the current definition. Add former roots to
`previousLibraries` on the circuit entry when replacing it, including
when the manifest version stays unchanged. On recovery Core checks the
exact definition, replays the history, and validates both bindings and
revision counts. A missing definition, changed roster or incomplete
save hides the room from both lists and returns 404 without rewriting
the file. Restore the original inputs to resume it. To disable the
pilot, remove the switch and the circuit catalog entry together.
