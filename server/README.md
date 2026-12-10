# Midway authorization pilot

The server runs one Midway application from `Library/scenarios/midway-1942/scenario.json`. The loader resolves unit types by the IDs inside `Library/units/`. Rules run on the server. The web client receives the preview module and fields needed to draw the game. Change scenario data in Library and restart the pilot to validate and load it.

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

Run `node --test tests/*.test.cjs` to check IDs, overrides, the authorization matrix, invitations, recovery and base-path migration.
Set `MIDWAY_LEGACY_SERVER` to the absolute path of the original ZIP's `Server/server.cjs`
to include the binary-save migration and simulation parity checks.

## Public demo deployment

Run a separate service bound to loopback with `PUBLIC_ORIGIN=https://eskivoski.infotec.cc`, `PUBLIC_BASE_PATH=/play/midway`, `MIDWAY_PUBLIC_DEMO_ONLY=1` and `MIDWAY_PILOT_LOGIN=0`. Use a separate `DATA_DIR` and set `MIDWAY_ACCESS_FILE` to an authorization store with schema version 1 and empty `accounts` and `references`.

Set `MIDWAY_SUPABASE_AUTH_URL` to the separate Supabase project’s `/auth/v1` URL or to a private standalone Auth endpoint. Set `MIDWAY_SUPABASE_PUBLISHABLE_KEY` to the project’s publishable key. Store a 32-byte random secret encoded as 64 hex characters outside the release and point `MIDWAY_SESSION_SECRET_FILE` at that file. Enable email confirmation and configure the signup and sign-in templates to include the one-time token. Verify delivery through the transactional sender. Leave `MIDWAY_AUTH_EMAIL_DOMAIN` unset for public accounts.

Forward only the dedicated path from the HTTPS Website origin to Core. For per-client limits through a local reverse proxy, set `TRUSTED_PROXY_IP` to the backend socket's actual proxy peer and have that proxy overwrite `X-Midway-Client-IP` with the client's address. Core applies deployment-wide, per-client and per-email limits to code requests and verification when public demo mode is enabled. Keep the provider's mail and verification limits enabled as well.

Public demo mode ignores pilot references and premium grants. `GET /api/access` reports `publicDemo: true`, which Website uses to present signup and saved demos. Anonymous and other-account requests cannot list or open a player's demos. The separate public demo deployment can use its own save directory without importing guest or pilot saves.

## Access contract

`authorization/policy.cjs` resolves a random opaque reference to an enabled account. The store keeps reference hashes, expiry and revocation. A new approved entitlement grants AI and multiplayer for its scenario. A signed-in account without an entitlement can start a demo. Multiplayer invitations grant an unpaid account a seat in one room while that room's host remains entitled. The invite is single-use, and subsequent requests require both the seat cookie and an active reference belonging to that seat's account. A guest cannot use that seat to start premium games. Revoking a reference ends that session on its next request. Revoking the host entitlement closes access to both seats of the sponsored room without deleting the save.

The pilot re-reads the private store on each authorization check. To exercise revocation, set `revoked: true` on a reference entry or set the relevant subscription status to `revoked`. Publish updates to that store with an atomic replacement. Keep its ownership and filesystem permissions restricted to the operating account and the trusted identity service.

When Supabase Auth is configured, Core accepts verified email accounts and provides their saved-game list to Website. Core associates a room with the provider's verified account ID. A future payments adapter can reconcile confirmed PayPal subscriptions and update entitlements. PayPal credentials, code that approves payments and email records belong outside the game process. Scenario data, client requests and game AI have no authority to issue references or approve subscriptions.

## Legacy saves

A save from the previous server may have seat hashes but no verified account IDs. Before migrating live saves, an operator needs to establish the mapping from existing room and side to verified account through a trusted process. During the pilot that mapping can be supplied as `legacyRooms[roomId][side] = accountId` in the private store. The browser still needs the original seat cookie. A premium legacy room still requires the bound host's entitlement. An unbound room is preserved and access is denied. Retain the original room IDs, seat credentials and runtime group IDs. The offline AI 015 JSON format is outside this migration.
