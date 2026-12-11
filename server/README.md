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

When Supabase Auth is configured, Core accepts verified email accounts and provides their saved-game list to Website. Core associates a room with the provider's verified account ID. Scenario data, client requests and game AI have no authority to issue references or approve paid access.

## Welcome Pack checkout

The checkout uses the existing PayPal Subscriptions integration. The selected plan determines the price and paid period. A manual renewal plan has one regular cycle, and players approve a new subscription to renew after expiry. Core grants the signed-in player access only after a completed charge.

Add a `welcomePack` object to the existing private payments configuration. For the public deployment use the verified seller’s Live merchant and app. Keep `enabled` set to `false` until the included scenarios are playable and the checkout, seller details and terms have been verified. This example leaves sales closed and uses Midway to illustrate the scenario format:

```json
{
  "enabled": false,
  "plan": "current",
  "databaseFile": "/var/lib/eskivoski/payments/welcome-pack.sqlite",
  "returnPage": "https://eskivoski.infotec.cc/",
  "scenarios": [{ "id": "midway-1942", "title": "Midway" }],
  "seller": { "name": "", "address": "", "email": "" }
}
```

Set `plan` to an existing key in `plans`. Set `totalCycles: 1` on that plan for manual renewal or `totalCycles: 0` for automatic renewal. A plan with no explicit `totalCycles` is validated as an automatically renewing offer. Set `productId` to verify the associated PayPal product. Core checks that the plan is active and matches the configured price, billing cycle, setup fee and total before opening checkout. Set `returnPage` to the Website URL on `PUBLIC_ORIGIN`. Specify the exact set of playable scenario IDs sold by the pack and use the same IDs in Website. New enrollments store the selected plan, merchant and scenario IDs. To offer different terms to new customers later, add a new plan entry and change the selected key. Keep earlier plan entries and merchant credentials while existing enrollments depend on them.

Every included scenario service on the public host uses the same Supabase project, session secret and parent cookie path, for example `MIDWAY_SHARED_SESSION_PATH=/play` for routes below `/play/`. Share the payments configuration, checkout DB and invitation DB across those services. Keep the DB paths outside the web root on a local disk and include them in backups. A new shared login uses a separate cookie name. Existing players can sign in once with their original email to recover their account.

Website reads the offer from `GET /api/welcome-pack/offer`. Creating a subscription and checking the PayPal return both require a verified account and a same-origin JSON POST. Core stores the enrollment against the verified account and reuses the same PayPal request ID on retries. An account with an operator-provisioned binding continues to use that subscription. If checkout reports an existing enrollment after a plan change or a long interruption, reconcile that enrollment in PayPal before provisioning another. With sales disabled, existing paid access can still be checked.

Before enabling sales, point `MIDWAY_PAYMENTS_FILE` at the private Live configuration with `welcomePack.enabled: false`
and run `node scripts/verify-paypal-live.cjs`. This checks the merchant credentials and selected plan's status and
terms in Live. It reports PayPal's plan status, including `CREATED` for a draft. The check leaves the running
service and the enrollment database alone.

Run a first charge, expiry, manual renewal and refund in Sandbox with the launch configuration. Check that the signed-in
player can open each included scenario, a different player cannot use the enrollment, and paid access survives a restart.
Confirm the final legal and seller copy before an authorized production test purchase.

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

## Legacy saves

A save from the previous server may have seat hashes but no verified account IDs. Before migrating live saves, an operator needs to establish the mapping from existing room and side to verified account through a trusted process. During the pilot that mapping can be supplied as `legacyRooms[roomId][side] = accountId` in the private store. The browser still needs the original seat cookie. A premium legacy room still requires the bound host's entitlement. An unbound room is preserved and access is denied. Retain the original room IDs, seat credentials and runtime group IDs. The offline AI 015 JSON format is outside this migration.
