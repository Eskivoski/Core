# Midway organization over HTTPS

The normal web game needs neither switch. Set these server environment
variables before starting Core. Values are `0` (default) or `1`.

| MIDWAY_REMOTE_ORGANIZATION | MIDWAY_REMOTE_GROUPING | New Midway rooms (`pvp`, `ai`, `demo`) |
| --- | --- | --- |
| 0 | 0 | Standard v1 |
| 1 | 0 | [T06H organization](t06h-midway-organization.md), v2 |
| 1 | 1 | T06H plus [G01 operational groups](g01-operational-groups.md) and Task Forces, v2 |
| 0 | 1 | Startup fails |

Keep the [P1 configuration](../server/README.md#p1-paypal-subscription-access),
verified email sign-in, session key, authorization store and invitation database
outside the package. Bind Core to `HOST=127.0.0.1`. Set `PUBLIC_ORIGIN` to the
HTTPS origin alone and `PUBLIC_BASE_PATH=/play/midway`. Leave reference login,
public demo-only mode and both local pilot switches off. Local pilots retain
their existing loopback, authentication and payment restrictions.

Set `TRUSTED_PROXY_IP` to the actual peer of the backend socket. Restrict
backend access to the proxy. Forward only HTTPS traffic and **overwrite**
`X-Midway-Client-IP` with the client address. If forwarding
`X-Forwarded-Proto`, overwrite it with `https`. With remote organization
enabled, Midway room requests require the configured peer and a valid client
IP and reject a conflicting protocol. These transport checks grant no access.

## Modes and permissions

- **PvP (`pvp`).** The host needs current P1 access. The second player must
  join through the invitation flow. Seat, side, revocation, sponsorship and
  quota checks still apply.
- **Full game against the computer (`ai`).** The human needs current P1 access
  and can organize eligible units on the chosen side.
- **Authenticated demo (`demo`).** A verified account can start a demo on the
  P1 service without a subscription. The human can organize eligible units on
  the chosen side. The separate public demo-only deployment
  (`MIDWAY_PUBLIC_DEMO_ONLY=1`) also uses verified sign-in and cannot enable
  either remote organization switch. Its new rooms use the standard v1 format.

Task Force creation requires at least two operational ships from the player's
side. The demo uses its existing roster. In the Edition 1 US demo, Yorktown
is the only eligible ship and Midway is an installation, so the player can
split eligible fighters but cannot form a Task Force. The Japanese demo has
enough ships for a Task Force.

## Recovery and visibility

- Existing v1 rooms stay v1. New organized rooms use v2 for both saves and
  history. New organized AI and demo saves carry the
  `remoteSoloOrganization: true` marker so the remote policy can distinguish
  them from organized local pilot saves.
- Recover a remote v2 save with remote organization enabled, a matching
  scenario definition and the normal room permissions. Core preserves files
  it cannot recover before applying retention and returns
  `409 incompatible_room` to an authorized participant. Organized local
  AI and demo saves stay outside remote recovery and retention. Keep
  development and service data separate.
- Turning only grouping off disables Task Force commands, hides the stored
  grouping and Task Force projections, and stops recording new operational
  group membership. Re-enabling it shows stored evidence. Each live seat sees
  its own groups. Authorized players can review both sides after the game ends.
- Use the existing commands and review dialog. Organization costs (U2) and
  grouping criteria (U11) remain provisional.

## Reproduce from Core

Use Node 24, an absolute `LIBRARY_DIR` (or `M04_LIBRARY_DIR`) pointing at
the reviewed Midway Library and a private temporary directory. Put OpenSSL 3
on PATH or set `OPENSSL_BIN` to its executable. The separate browser run
requires Playwright and `CHROME_BIN` pointing to Chrome.

```sh
node --test --test-concurrency=1 tests/l04-remote-organization.test.cjs tests/t06h-midway-organization.test.cjs tests/g01-operational-groups.test.cjs
node --test --test-concurrency=1 tests/l04-remote-browser.cjs tests/b08-browser.cjs tests/b08-pilot.cjs
```

The L04 tests run `server/server.cjs` behind a temporary HTTPS proxy on
loopback. They use a mock email provider, disposable accounts, an empty
sandbox merchant configuration and a P1 developer host. The server clock
forms the live group at 4×. After a pause, restart and host reauthentication,
the test stops Core and advances the same save with the real engine and
server capture routines to finish. Both accounts retrieve the replay over
HTTPS. The browser test opens two authenticated contexts after API admission
and checks private splits with keyboard and emulated touch. Repeat the web
flow with the packaged service and two human players on separate networks
during integration.
