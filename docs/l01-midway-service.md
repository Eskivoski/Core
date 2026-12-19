# Single Midway service

Use Node 24 and run `node Core/server/midway-service.cjs` from the verified
installation root. Only serve `Website/` as static content. The entry point
checks the service settings and starts Core with installed session links.
The existing scenario, session, P1, quota and authorization readers run
before Core creates the save directory or opens SQLite. Verification of
package bytes and the canonical scenario belongs to the release process.

## Listener and routes

| Setting | Value |
| --- | --- |
| `PUBLIC_ORIGIN` | Required canonical HTTPS origin of Website, including any non-default port, without a trailing slash, credentials, path, query or fragment |
| `PUBLIC_BASE_PATH` | Required, exactly `/play/midway` |
| `HOST` | `127.0.0.1` (default and only listener) |
| `PORT` | Required decimal TCP port, 1–65535 for the service. Zero selects a dynamic test port |
| `TRUSTED_PROXY_IP` | Required, `127.0.0.1`, the local proxy's peer address |
| `LIBRARY_DIR` | Omit or set to the absolute path of this installation's `Library/` |
| `SCENARIO_ID` | Omit or set to `midway-1942` |

Terminate HTTPS at the local proxy. Forward the prefix, including the bare
prefix redirect, unchanged to the listener. Preserve Origin and replace
`X-Midway-Client-IP` with the actual client IP. Restrict backend access to
the proxy. The trusted address is used for rate limiting, never for grants.
Serve both applications on the same origin. Keep request bodies, cookies,
authorization headers and invitation links out of logs.

Leave `PREVIOUS_BASE_PATHS`, `SCENARIO_CATALOG_FILE`,
`MIDWAY_WEBSITE_PREVIEW_DIR`, `CIRCUIT_PILOT_PLAYERS_FILE` and
`HISTORICAL_PILOT_PLAYERS_FILE` unset. Leave `MIDWAY_PUBLIC_DEMO_ONLY`,
`MIDWAY_PILOT_LOGIN`, `MIDWAY_PILOT_ORGANIZATION` and
`MIDWAY_PILOT_GROUPING` unset or zero. The basic service requires no
remote organization options. For local pilots use the full source tree and
[development entry point](../server/README.md).

## Identity and private files

| Setting | Value |
| --- | --- |
| `MIDWAY_SUPABASE_AUTH_URL` | Required HTTPS Auth base, e.g. the project's `/auth/v1`. Only the local mock may use HTTP on `127.0.0.1` |
| `MIDWAY_SUPABASE_PUBLISHABLE_KEY` | Required publishable API key for that environment |
| `MIDWAY_AUTH_EMAIL_DOMAIN` | Optional existing email restriction, omit for unrestricted domains |
| `MIDWAY_SESSION_SECRET_FILE` | Required private file with 32 random bytes encoded as 64 lowercase hex characters |
| `MIDWAY_ACCESS_FILE` | Required schema 1 authorization store, initially `{"schemaVersion":1,"accounts":{},"references":{}}`. Keep references empty. Core rereads account revocations on each check |
| `MIDWAY_PAYMENTS_FILE` | Required private [P1 version 2 configuration](../server/README.md#p1-paypal-subscription-access). Each configured merchant needs an external absolute `credentialsFile` |
| `DATA_DIR` | Required dedicated private save directory. Core may create it under a writable parent |
| `MIDWAY_INVITATIONS_DB` | Optional private SQLite file, defaults to `profiles-and-invitations.sqlite` in `DATA_DIR`. Pre-create a separate parent directory if used |
| `MIDWAY_INVITATIONS_LIMIT` | Optional non-negative integer, default 3. Existing P1 quota and scenario rules apply |

Use independent providers, accounts, secrets, logs, sessions and storage
per environment. For rehearsal use P1 sandbox with empty `merchants`,
`plans` and `subscriptions` objects. Bind a fictitious host's verified
account ID and matching email in `developers`. Use a second verified account
as guest. Developers must verify again after restart to recover full access.
Keep OTP delivery and verification in a local mock for automated tests.

Use absolute paths outside the whole package. Use dedicated local storage,
regular files without links, and separate paths for settings, rooms, SQLite
and its sidecars. Keep the installation read-only for the service account.
Give it read access to private inputs and read/write access to its save and
database directories, including create, rename and delete. Use private
directories (0700), read-only secrets (0400), mutable files (0600) and
umask 0077 or equivalent ACLs. Allow only trusted operators to change
configuration or parent directories. Replace authorization data atomically.
Startup checks paths and configuration structure. The operator must enforce
ownership, ACLs and exclusive use of storage throughout service life.

## Switching between saved Midway rooms

Use **My Games** inside the active board to select another saved Midway room
and review the source and destination. The confirmation checks access and
control before saving the source. It pauses a running battle, clears any
pending pause vote, records the departure for the opponent, and releases
the source view. A denied destination or failed save leaves the source
under the current view's control. Cancel closes the dialog without sending
a switch request.

An account controls at most one installed Midway room. A new tab or
private link to another room cannot take control while that account still
holds the active room. To move control between views of the same room,
use that room's transfer prompt. Voluntary release or 12 seconds without
a valid signal frees the account to enter another room.

The source save is committed before the browser opens the destination
through the regular Website launch path. Core reserves the destination
for the account for up to 12 seconds while its new view loads. If navigation
fails after the commit, go to **My Games** and open the destination again.
If the destination stays unavailable, wait for the reservation to expire,
then reopen the source from **My Games** as the same account. Its seat and
progress remain available. In a paused PvP battle, both players
must reconnect and each accept resuming. An old open board cannot resume
just by regaining focus. Following a restart in the developer lab, verify
the account again before reopening either room.

## My Games and private links

Installed access advertises `savedRoomSwitch: true` when Website can check
a saved game before loading its board. The verified session posts
`{ destination }` to `api/switch-room` with its current `X-Midway-View`
and the usual same-origin JSON headers. If the destination can open directly,
Core returns `{ open: destination }`. Otherwise it returns the authorized
source summary, the destination ID and an opaque confirmation ID. The
confirmation expires after 30 seconds and is scoped to the requesting
session, the current source controller and both rooms. Ignoring the review
or cancelling it has no effect on either room.

On explicit confirmation, Website posts `{ destination, confirmation }`.
Core checks the session, access and source lease again, then uses the same
save, pause and departure transaction as the in-board switch. Repeat
confirmation after a committed switch can acknowledge that result without
saving again. Website opens the destination only after `{ switched: destination }`.
A changed or expired selection needs a new review. A failed save can be
retried within the confirmation window. Neither request uses the source
document's control identifier.

Deploy with the Website version that supports host links in My Games.
The installed board links a waiting host to `/#my-games`. The development
entry point retains its separate invitation flow for older pilots.

* Midway rows in `GET api/partidas` include `role` (`host` or `guest`),
  `joined` and `paused`. They never carry a link. The host of an unfinished
  PvP game requests one using `POST api/partida/<id>/link`, JSON
  `{"scenarioId":"midway-1942"}`, `X-Midway: 1` and the current
  `X-Midway-View` from authenticated access. A successful response is
  uncached JSON containing `kind` and a 64-character lowercase hex `token`.
* Website appends `#invite=<token>` or `#return=<token>` to the direct
  room URL. Core removes the fragment, handles email verification if needed
  and posts the corresponding field to `entrar`. Keep tokens out of query
  strings, parent pages, logs, traces and storage.
* Copies for the same host session, room and kind are stable across renewal.
  Signing out, replacing that session, expiry or restart invalidates its
  links. Opening a seat requires a live invitation. Only a successful
  sponsored admission charges quota. Occupied rooms allow only their
  assigned accounts to return. Finished rooms have no links.
* Keep existing saves and the quota database in place. Old permanent
  invitations are ignored. Both players can reopen the game in My Games
  without a link. In the installed developer-only sandbox, an already
  seated guest may return before the configured host signs in again.
  A disabled host or removed developer grant still blocks access.
  Both players must be present to agree to resume play.
* To permanently delete a listed game, the host confirms in My Games.
  Website sends `POST api/partida/<id>/delete` with the same view and
  request headers as link creation and JSON
  `{"scenarioId":"midway-1942","confirm":true}`. Success returns HTTP 200
  with `{"deleted":true}`. This removes the save and replay for both
  players in any mode or phase, including finished games. Existing links
  stop working and open boards return to My Games on the next state poll.
  Profiles, past invitation usage and other games are unchanged.

## Source checks

`scripts/midway-runtime-files.json` lists the exact Core paths to install.
Keep the inventory, development clients, rosters and test tooling outside
the package. From Core, set `LIBRARY_DIR` to an absolute path for the
reviewed Midway Library (or set `M04_LIBRARY_DIR` for the L01 fixture).
Set temporary paths to disposable local storage and run

```sh
node --test tests/l01-midway-service.test.cjs
node --test tests/midway-session-renewal.test.cjs
node --test tests/t05h-circuit-pilot.test.cjs tests/h03-pilot.test.cjs
```

Set `MIDWAY_PREVIOUS_CORE` to an absolute path to the exported earlier Core
tree (tested with `b1a2fc8a4`) for cross-version v1 and v2 save checks.
Otherwise the upgrade tests use the development server as the writer.
The first suite copies only the inventory and selected Library data, checks
the lobby and canonical definition, verifies P1 access and restart, compares
installation bytes, and exercises failed startup without writes. It uses
direct loopback requests with HTTPS Origin and a local identity stub.
Test the actual HTTPS proxy and Website separately against the packaged
release. With the full reviewed Library including Britain, also run
`node --test tests/h03-rooms.cjs` for both pilots together.
