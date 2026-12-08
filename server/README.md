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

## Access contract

`authorization/policy.cjs` resolves a random opaque reference to an enabled account. The store keeps reference hashes, expiry and revocation. A new approved entitlement grants AI and multiplayer for its scenario. A signed-in account without an entitlement can start a demo. Multiplayer invitations grant an unpaid account a seat in one room while that room's host remains entitled. The invite is single-use, and subsequent requests require both the seat cookie and an active reference belonging to that seat's account. A guest cannot use that seat to start premium games. Revoking a reference ends that session on its next request. Revoking the host entitlement closes access to both seats of the sponsored room without deleting the save.

The pilot re-reads the private store on each authorization check. To exercise revocation, set `revoked: true` on a reference entry or set the relevant subscription status to `revoked`. Publish updates to that store with an atomic replacement. Keep its ownership and filesystem permissions restricted to the operating account and the trusted identity service.

A future Website adapter will verify unique email accounts and issue these session references after sign-in. An independently reviewed payments adapter will reconcile confirmed PayPal subscriptions and update entitlements. Core receives account IDs, scenario IDs and entitlement status. PayPal credentials, code that approves payments and email records belong outside the game process. Website integration is outside this pilot. Scenario data, client requests and game AI have no authority to issue references or approve subscriptions.

## Legacy saves

A save from the previous server may have seat hashes but no verified account IDs. Before migrating live saves, an operator needs to establish the mapping from existing room and side to verified account through a trusted process. During the pilot that mapping can be supplied as `legacyRooms[roomId][side] = accountId` in the private store. The browser still needs the original seat cookie. A premium legacy room still requires the bound host's entitlement. An unbound room is preserved and access is denied. Retain the original room IDs, seat credentials and runtime group IDs. The offline AI 015 JSON format is outside this migration.
