# H03 · Local historical air rooms

Use a disposable local process with Library H01, the H02 adapter and the
H04 client. The Battle of Britain episode and game mechanics are proposals.
The default server does not load historical air rules. Keep the roster,
account store, session secret, catalog and saves outside public directories.

## Configuration

Follow the [T05H local setup](t05h-circuit-pilot.md) for the mock email
service, private session key and access store. Set `LIBRARY_DIR` to H01
and point `SCENARIO_CATALOG_FILE` at this JSON array.

```json
[
  { "id": "midway-1942", "launchBase": "./" },
  { "id": "battle-of-britain-1940", "launchBase": "britain/" }
]
```

Set `HISTORICAL_PILOT_PLAYERS_FILE` to a private JSON file with exactly
two different test identities from the mock service. For example,

```json
{
  "raf": "supabase:00000000-0000-4000-8000-000000000001",
  "lw": "supabase:00000000-0000-4000-8000-000000000002"
}
```

Enable each account in `MIDWAY_ACCESS_FILE` and grant each an approved
`subscriptions["battle-of-britain-1940"]` entry with a future `expiresAt`
in Unix milliseconds. The server reads the roster at boot and checks
individual grants on each request, including after the last byte of a
write. Revoking one grant keeps the other player's access intact. A Midway
invitation, reference cookie or developer session alone grants no pilot
seat. The two local pilots can run together with separate roster files
and catalog entries. Remove both the historical switch and its catalog
entry to disable this pilot.

Use direct HTTP on 127.0.0.1 with a matching origin and port. Production,
remote authentication, public demo mode, reference login and proxies are
incompatible. If testing P1 alongside the pilot, use only sandbox
developers with empty merchant, plan and subscription maps.

## HTTP and recovery

At `<PUBLIC_BASE_PATH>/britain`, use the [T05H routes](t05h-circuit-pilot.md#routing-and-recovery)
with `?scenarioId=battle-of-britain-1940` on pages and game API requests.
Send the session cookie and echo the `X-Midway-View` tag from
`GET api/access`. Send JSON and `X-Midway: 1` on writes. Creation takes
`{"scenarioId":"battle-of-britain-1940","mode":"local"}`. The server
assigns both seats from the roster. A state or successful order response
contains the room metadata, seat, epoch, seat revision and H02 game view.
Send only `{epoch,revision,order}`. A 409 requires a fresh read before a
new choice. Retrieve the combined list from the **account base** at
`GET api/partidas`. The child pilot routes do not serve this listing.

The lobby shell and allowlisted resources contain no room data. Room
pages require admission. The server replaces `{{HISTORICAL_BASE_PATH}}`
in `interface/historical-air/index.html` and serves only flat local
assets named in `assets.json`. A missing or invalid package leaves
the API usable and returns 503 for otherwise accessible pages.

Use one writer for `DATA_DIR`. The historical directory
`DATA_DIR/historical-air/` has a separate limit of 50 saves. Midway
retention and simulation clocks do not process them. The original
circuit directory and key derivation stay unchanged. Keep the private
session secret and roster across restarts. A new boot invalidates old
orders. The reader checks the scenario, exact definition, H02 replay,
seat bindings and per-seat revision counts. Missing fingerprints or
inconsistent files yield 404 and stay off the list without a rewrite.
To restore an older revision, add its complete Library root to the
historical entry's `previousLibraries` and restart. Every configured
root must be readable at startup.

## Checks with Node 24

Run `node --test tests/h03-pilot.test.cjs` with a Midway Library for
the independent opt-in checks. For the HTTP checks combine H02, H03 and
H04 in a disposable Core copy and set `LIBRARY_DIR` to H01. The command
below exercises the published rules and client package, disposable
accounts, isolated saves, all three routes and T06H.

```sh
node --test --test-concurrency=1 tests/h03-pilot.test.cjs tests/h03-rooms.cjs
```

Add H06 and set `WEBSITE_DIR` to H05 for the Play integration. Run
`tests/h06-browser.cjs` and `tests/t07-browser.cjs` with the Node test
runner, local Chrome and Playwright.
