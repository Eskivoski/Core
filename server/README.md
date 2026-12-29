# Midway authorization pilot

**M07-27 private client.** The [single Midway board](../docs/master/BOARD-RETIREMENT.md) requires verified Library reference assets. For authorized local play set `MIDWAY_V07_REFERENCE_ASSETS=1`, `HOST=127.0.0.1` and an exact loopback `PUBLIC_ORIGIN` such as `http://127.0.0.1:8080`. Use the default empty base path for the example below. Without media the service keeps the API and shows an unavailable lobby. Do not expose this candidate through a public proxy.

By default the server runs one Midway application from `Library/scenarios/midway-1942/scenario.json`. The loader resolves unit types by the IDs inside `Library/units/`. Rules run on the server. The web client receives the preview module and fields needed to draw the game. Change scenario data in Library and restart the pilot to validate and load it.

## Local setup

Use Node.js 22 or later. Check out the matching Library worktree next to Core, or set `LIBRARY_DIR` to its absolute path. Run these PowerShell commands from Core:

```powershell
$pilot = Join-Path $env:TEMP ('midway-access-' + [guid]::NewGuid().ToString('N'))
node scripts/create-pilot-access.cjs $pilot
$env:MIDWAY_ACCESS_FILE = Join-Path $pilot 'access.json'
$env:DATA_DIR = Join-Path $pilot 'saves'
$env:MIDWAY_PILOT_LOGIN = '1'
node server/server.cjs
```

Open [the local lobby](http://127.0.0.1:8080/). Use the host, free player, or guest reference from `references.json` in a separate browser profile for each player. Start and reopen games with the same profile or sign in again as the same account. The test references expire after 24 hours. Keep the two JSON files outside Git and any shared directories. The local sign-in form is explicitly enabled for an unproxied loopback server and accepts pre-issued test references.

### Regression with one Library checkout

Run from Core in a clean PowerShell session with Node 24, Playwright and Chrome.
Use Library M04 (`93a0511`) and the original IC 004 ZIP server (`af72f4a`).
Leave `M04_LIBRARY_DIR`, `M04_B01_SERVER` and `M05_ORIGINAL_LIBRARY` unset.

```powershell
$env:LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:MIDWAY_LEGACY_SERVER = (Resolve-Path ../IC004/Server/server.cjs).Path
$env:CHROME_BIN = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
node --test --test-concurrency=3 tests/*.test.cjs
```

The three-release activation and rollback test and the two-release fingerprint
test in the [scenario validation guide](../docs/validate-scenario.md) both
require additional Library roots.
The IC 004 migration and simulation parity tests run here. The parity comparison
uses seed 1642 for both perspectives in demo and AI, plus PvP.

M04 alone must return HTTP 409 for authorized participants in unversioned
IC 004 rooms and preserve their saves byte for byte. For positive recovery
tests only, the fixture verifies the M04 fingerprint, copies the scenario
and units to a temporary directory, removes the chart from that copy and
verifies the exact `e908087` fingerprint. Deployed catalogs still need
complete compatible archives. Never strip a chart from a deployed root.

### Full regression with three Library releases

Keep the IC 004 and Chrome settings above. Make Playwright and axe-core
available to Node. Use Website `e19f8ae` and Core `2d7a57d` for the B01
comparison. Supply separate, complete Library releases as in the
[revision check guide](../docs/check-scenario-revisions.md). Expect zero skips.

```powershell
$env:WEBSITE_DIR = (Resolve-Path ../Website).Path
$env:LIBRARY_DIR = (Resolve-Path ../Library-e908087).Path
$env:M04_LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:M04_B01_SERVER = (Resolve-Path ../Core-2d7a57d/server/server.cjs).Path
$env:M05_ORIGINAL_LIBRARY = (Resolve-Path ../Library-db385da).Path
node --test --test-concurrency=3 tests/*.test.cjs tests/map-revisions.cjs tests/scenario-website.cjs tests/t05c-browser.cjs
```

The original IC 004 baseline used Node 24.24.0, Core `69535524aeaf1adedb35543068a12fa4b6bf33cc`
and Library `db385dacc897f311608f9561144e351da6751307`.

### Midway deployment checks

The Midway v1 adapter checks the full and demo deployments before the server listens.
Each side needs a carrier for victory and scoring and at least one aircraft group.
Groups inherit the side of their base. Only bases marked `demo` and groups with
`demoCount` participate in the demo. Both deployments need the fixed US island
`midway` as the airfield objective. These checks are specific to Midway.

The optional Library counter catalog and each entry's historical reference
resolve at startup. Core adds counters to the friendly roster and the finished
replay. Aircraft counters keep the original affiliation and designation while
using the aircraft group's assigned home after recovery. Contact reports use
their existing intelligence fields. Legacy Library releases use the existing
icons, and legacy saves can resolve counters from their original instance IDs.

## Optional room catalog

With no `SCENARIO_CATALOG_FILE`, `SCENARIO_ID` still selects a single scenario
(default `midway-1942`). To serve more than one definition in the same process,
set `SCENARIO_CATALOG_FILE` to a private JSON file like this test example.
The second entry exists only in temporary test fixtures.

```json
[
  { "id": "midway-1942", "launchBase": "./" },
  { "id": "test-aeronaval", "launchBase": "test/", "libraryDir": "new", "previousLibraries": ["old"] }
]
```

Each directory is a complete local Library root. Explicit paths resolve relative
to the catalog file. The default root is `LIBRARY_DIR`. The catalog must match
Website's connected IDs and relative bases. Keep Midway at the account base
(`PUBLIC_BASE_PATH`). Use one unique child segment with a trailing slash for
each additional entry. API, login, demo, room and preview paths are reserved.
The default server accepts the Midway v1 rules adapter. The
[local circuit pilot](../docs/t05h-circuit-pilot.md) and
[historical air pilot](../docs/h03-historical-rooms.md) each require a
separate loopback-only opt-in and private roster. Startup validates all
configured releases. Omit an unavailable archive to keep unrelated rooms running.

Use `?scenarioId=<id>` on Play, demo and room links and include `scenarioId` in
creation requests. Legacy Midway paths still work. A new game uses the active
definition. Restored rooms select an exact fingerprint from the active and
archived definitions and pass the T03 reader. IC 004 uses the first compatible
original Midway definition, checking the active one first.

One verified session covers all child routes. An explicit scenario ID in
a sign-in or logout request must match the route. Embedded links back to a
lobby update Website's Play bookmark. A sponsored guest with demo access can
start a demo. The first denied state poll hides the previous view. A direct
room link keeps the room URL for sign-in after the session expires. Revoking
the room permission returns that player to the scenario lobby. Transient
network errors keep the retry behavior.

With email sign-in, `GET api/access` returns an opaque `X-Midway-View`
response header for a signed-in player. Core echoes it to the current
base to detect a changed or expired session before an old tab can issue
requests as a different player. A mismatch returns HTTP 401. The header
is optional for older clients and never grants access. The lobby checks
the session, modes and game list on returning to a tab. Signing in or out
inside the Play or original Midway lobby also refreshes the Website account.

Two windows can stay visible when the player signs out in one of them.
A visible, signed-in email lobby checks its current view every two seconds
with `GET api/access/view`. A matching view returns an empty JSON object.
The check skips payment refreshes and game listings. A changed or expired
session closes the old view. An interrupted request retries on the next
check. Hidden lobbies skip this request and active rooms use their state poll.

The account endpoint
`GET api/partidas` returns the authorized rows with their scenario identities.
Configuration and art for a room go through its seat-scoped API. While waiting
for login or invitation acceptance, the HTML requests a public lobby preview.
After admission it reloads with the room's resources. The common scripts and
Midway UI remain shared. P1 alone grants no extra scenarios. Testing another
entry with P1 also requires an explicit local grant for its ID. Sponsorship
uses the existing SQLite store and the host's period across the process.

Run `node --test tests/*.test.cjs` with the matching Library checkout.
To exercise Website #22 against Core, also run
`node --test tests/scenario-website.cjs` with Playwright available,
`CHROME_BIN` set to Chrome and Website next to Core (or set `WEBSITE_DIR`).
Set `MIDWAY_LEGACY_SERVER` as above for the browser migration check.
Browser integration uses test pilot settings and two temporary card definitions.
The connectivity test also drops one poll and simulates a non-JSON denial.
It uses loopback authentication, a test developer account and no merchant.

## Public demo deployment

Run a separate service bound to loopback with `PUBLIC_ORIGIN=https://eskivoski.infotec.cc`, `PUBLIC_BASE_PATH=/play/midway`, `MIDWAY_PUBLIC_DEMO_ONLY=1` and `MIDWAY_PILOT_LOGIN=0`. Use a separate `DATA_DIR` and set `MIDWAY_ACCESS_FILE` to an authorization store with schema version 1 and empty `accounts` and `references`.

Set `MIDWAY_SUPABASE_AUTH_URL` to the separate Supabase project’s `/auth/v1` URL or to a private standalone Auth endpoint. Set `MIDWAY_SUPABASE_PUBLISHABLE_KEY` to the project’s publishable key. Store a 32-byte random secret encoded as 64 hex characters outside the release and point `MIDWAY_SESSION_SECRET_FILE` at that file. Enable email confirmation and configure the signup and sign-in templates to include the one-time token. Verify delivery through the transactional sender. Leave `MIDWAY_AUTH_EMAIL_DOMAIN` unset for public accounts.

Forward only the dedicated path from the HTTPS Website origin to Core. For per-client limits through a local reverse proxy, set `TRUSTED_PROXY_IP` to the backend socket's actual proxy peer and have that proxy overwrite `X-Midway-Client-IP` with the client's address. Core applies deployment-wide, per-client and per-email limits to code requests and verification when public demo mode is enabled. Keep the provider's mail and verification limits enabled as well.

Public demo mode ignores pilot references and premium grants. `GET /api/access` reports `publicDemo: true`, which Website uses to present signup and saved demos. Anonymous and other-account requests cannot list or open a player's demos. The separate public demo deployment can use its own save directory without importing guest or pilot saves.

## Access contract

`authorization/policy.cjs` resolves a random opaque reference to an enabled account. The store keeps reference hashes, expiry and revocation. A new approved entitlement grants AI and multiplayer for its scenario. A signed-in account without an entitlement can start a demo. Multiplayer invitations grant an unpaid account a seat in one room while that room's host remains entitled. The invite is single-use, and subsequent requests require both the seat cookie and an active reference belonging to that seat's account. A guest cannot use that seat to start premium games. Revoking a reference ends that session on its next request. Revoking the host entitlement closes access to both seats of the sponsored room without deleting the save.

The pilot re-reads the private store on each authorization check. To exercise revocation, set `revoked: true` on a reference entry or set the relevant subscription status to `revoked`. Publish updates to that store with an atomic replacement. Keep its ownership and filesystem permissions restricted to the operating account and the trusted identity service.

When Supabase Auth is configured, Core accepts verified email accounts and provides their saved-game list to Website. Core associates a room with the provider's verified account ID. Scenario data, client requests and game AI have no authority to issue references or approve paid access.

## P1 PayPal subscription access

Test on a separate service, base path, save directory and Supabase project. Set
MIDWAY_PUBLIC_DEMO_ONLY to 0 and MIDWAY_PILOT_LOGIN to 0. Point MIDWAY_PAYMENTS_FILE
at the private version 2 configuration. The public demo uses its existing settings.

```json
{
  "version": 2,
  "environment": "sandbox",
  "merchants": { "primary": { "credentialsFile": "/run/credentials/paypal-primary" } },
  "plans": {
    "monthly": { "merchant": "primary", "id": "P-MONTHLY01", "intervalUnit": "MONTH", "intervalCount": 1, "amount": "12.00", "currency": "EUR" },
    "quarterly": { "merchant": "primary", "id": "P-QUARTER01", "intervalUnit": "MONTH", "intervalCount": 3, "amount": "30.00", "currency": "EUR" }
  },
  "subscriptions": {
    "supabase:e49e5801-504e-4d60-bf93-d62b7a0747fe": { "plan": "quarterly", "id": "I-SUBSCRIPTION1" }
  },
  "developers": {
    "supabase:a61a9042-e2b8-4b99-83f3-f0e111a08851": "developer@example.test"
  }
}
```

Use a PayPal Subscriptions plan with a fixed price, one regular cycle, a quantity of
one, a zero setup fee and automatic collection of outstanding balances disabled.
Use an operator or trusted enrollment service to set the verified Supabase account
key as PayPal custom_id when creating the subscription. Record the subscription ID
and plan against that same key. Checkout stays in the enrollment service.
Supported interval units are DAY, WEEK, MONTH and YEAR. Calendar cycles use UTC
and end on the final day of the destination month when needed.

Core reads the subscription, plan and payment history using the configured merchant's
app. The latest settled charge must be completed and match the configured plan amount
and currency. Access lasts one plan interval from the completed payment. Renewal
requires a new completed charge. Cancellation preserves time already paid. Refunds
and reversals on the latest settled charge deny premium access. A pending or failed
renewal leaves access available through any current paid period. Provider failures
leave demo access available. Positive results are cached for at most 30 seconds.

Keep the configuration outside the repository and web root, with one protected
client_id:secret file per merchant app. Keep an existing merchant profile while its
subscriptions need verification and use a separate profile for a new merchant.
Restart after a configuration change. To migrate a version 1 developer-only file,
retain developers, set version to 2, replace purchases with subscriptions, and add
plans. Link only actual PayPal subscriptions.

A developer entry requires an exact match between the configured account key and
the provider-confirmed email for the current sign-in session. It grants the same
game modes and skips PayPal calls. Sign in again after a restart to restore the
grant. Remove the entry and restart to revoke access. P1 requires current access
for the host. A guest needs a verified player profile and a valid invitation.
Email verification creates the profile. Existing verified accounts keep their
account IDs. The host can sponsor a guest for that game while the host's access
remains active. An invitation used with the guest's own premium access does not
use the host's quota.

Set `MIDWAY_INVITATIONS_LIMIT` to change the default of three sponsored games per
host per month. Each sponsored game in the period must use a different scenario.
The period starts at the monthly UTC anniversary of the subscription's start
time in PayPal. For developer-only access it starts at the monthly anniversary
of the profile's creation. The first accepted invitation uses one slot. Reopening
the game or retrying the same invitation does not use another slot.

Core stores profile IDs, scenario IDs, room IDs and accepted invitation times in
SQLite. It does not store emails or PayPal credentials there. By default the DB
is `profiles-and-invitations.sqlite` in `DATA_DIR`. For multiple scenario services,
set `MIDWAY_INVITATIONS_DB` to the same absolute path on a local disk for every
service, with a private parent directory writable by those services. Include that
database in backups. This P1 store requires Node.js 22.13 or later. Existing rooms
keep their seats, and the quota counts invitations accepted with the new store.

### Active P1 sessions and recovery

When email verification returns a refresh token, Core keeps it only in
process memory. The browser receives a random HttpOnly session handle
scoped to the existing base. Keep this service on one process. A process
restart requires fresh email verification for these players. Older signed
cookies and providers without refresh tokens retain their original expiry.

Existing same-origin reads of access, view, game listings and room state
trigger renewal within the last two minutes (one third for short sessions).
The provider must accept the [Supabase refresh grant](https://supabase.com/docs/guides/auth/sessions)
at `/token?grant_type=refresh_token` under the configured Auth base and
return the same confirmed user ID and email with fresh credentials.
Concurrent reads share a single exchange. A successful rotation keeps
`X-Midway-View` stable. No response to a poll replaces a login cookie.
Sign-out, a replacement login or expiry prevents a late response from
restoring the old session. A transient failure allows retries after 15
seconds within the verified lifetime. There is no expiry grace period.

Only the developer-only sandbox (no merchants, plans or subscriptions)
retains the verified host grant after natural expiry for a guest already
seated in Midway PvP. That guest still needs a current session, an enabled
account and any own entitlement required at admission. This grants no
new seats, host actions or other games. Host account revocation blocks
the room. In development, explicit logout or a provider rejection such as HTTP 400 ends
the test grant when its last active verification is lost. After this or a
restart, verify the original host again before refreshing the guest list.
Keep the existing invitation and quota records.

The [installed service](../docs/l01-midway-service.md#my-games-and-private-links)
uses session-bound links and allows a seated guest in a developer-only sandbox
to recover after host logout or restart using the saved binding and current
developer allowlist. Provider rejection still withdraws the last verification
in the running service. Commercial entitlement checks remain unchanged.

Lost presence stops active play. An agreed pause keeps its reason and
game time. Once both original players are present, request and accept
resume again. The session, presence and provider state stay outside the
room and replay formats.

### Midway play sessions

The validated scenario objectives define a real-time duration for each player
when they enter a room. Core converts the demo or full limit using the ruleset
clock scale and room speed at entry. The player can issue orders for twice that
duration. Pausing and changing speed do not move the deadlines. Set
`MIDWAY_PLAY_SESSION_WARNING_PERCENT` to a positive percentage to change the
warning window from its default of 10 percent of the entry duration.

The warning blocks live orders and lets the seated player renew their own
session explicitly. Email verification and entitlement still follow normal
account rules. Exit or warning timeout closes the play session. Seats, invitation
usage, and saved games follow existing rules. A fresh entry can open a new
session. A server restart also ends all live sessions. An interrupted PvP game
requires both players to be present and approve resuming.

Run `node --test tests/midway-session-renewal.test.cjs` with the reviewed
Midway Library and OpenSSL 3. This uses a local HTTPS proxy, a rotating
Auth stub and simulated wall time with the real game clock.

## Room and replay versions

The V8 room file, authorized state and finished replay share four fields.

| Field | Current meaning |
|---|---|
| `scenario` | Manifest identity with `id`, `version`, `ruleset` and `rulesVersion`. |
| `definition` | Schema version 1 and SHA-256 of the resolved manifest, deployment, map, objectives, balance, unit types, artwork and any resolved counters. |
| `saveVersion` | Room container format 1, independent of the live room version and seat revision. |
| `historyVersion` | Format 1 for the ordered snapshots, reports and audit. New captures include the group's original and assigned base. Older captures may only have the base at that instant. |

The service loads its configured definitions at startup. Keep matching Core and Library
releases for existing rooms. Recovery checks the complete identity, format,
state and history before the seven-day expiry policy applies. Incompatible
files stay on disk, outside the active room list. Check the recovery log for
the mismatch. An authorized participant requesting that room receives HTTP
409 with `incompatible_room`. Other callers receive 404. To investigate,
use a copy of the saves with the matching release and a separate data
directory. Never run two writers against the same directory.

## Legacy saves

Files without any format markers use the IC 004 / early pilot reader.
It requires the original Midway definition, verified against Library
`db385da` without later historical labels and counter styling. A pilot room
with player bindings must also carry its original four-field scenario identity.
After validation the server upgrades the room in memory and writes the new
metadata on the next ordinary save. Partial version headers are rejected.

A save from the previous server may have seat hashes but no verified account IDs. Before migrating live saves, an operator needs to establish the mapping from existing room and side to verified account through a trusted process. During the pilot that mapping can be supplied as `legacyRooms[roomId][side] = accountId` in the private store. The browser still needs the original seat cookie. A premium legacy room still requires the bound host's entitlement. An unbound room is preserved and access is denied. Retain the original room IDs, seat credentials and runtime group IDs. The offline AI 015 JSON format is outside this migration.

When moving an IC 004 room between base paths, keep the old path listed in
`PREVIOUS_BASE_PATHS`. The reference pilot can migrate in one request. For
email sign-in the original seat and verified session have distinct cookie
paths. The old path issues a single-use random code in an HttpOnly cookie
scoped to the new room's migration endpoint. Only the server holds the
pending seat key. It keeps one pending code per seat for at most 60 seconds.
Restarting or requesting a fresh code invalidates the previous one. An
authenticated confirmation consumes the code even if the private seat
binding or entitlement check fails. Only a successful check issues the
usual seat cookie. The account cookie stays on the current base. P1 uses
the same private host binding for quotas.
