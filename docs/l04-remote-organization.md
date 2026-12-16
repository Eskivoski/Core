# Midway PvP organization over HTTPS

The normal web game needs neither switch. Set these server environment
variables before starting Core. Values are `0` (default) or `1`.

| MIDWAY_REMOTE_ORGANIZATION | MIDWAY_REMOTE_GROUPING | New Midway PvP rooms |
| --- | --- | --- |
| 0 | 0 | Standard v1 |
| 1 | 0 | [T06H organization](t06h-midway-organization.md), v2 |
| 1 | 1 | T06H plus [G01 operational groups](g01-operational-groups.md), v2 |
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
The host still needs current P1 access and the second account must join
through the normal invitation flow. Seat, side, revocation, sponsorship and
quota checks are unchanged.

## Recovery and visibility

- Existing v1 rooms stay v1. New demo and AI rooms remain standard.
- Keep organization enabled to recover PvP v2 saves. Otherwise Core preserves
  their bytes before retention and returns `409 incompatible_room` to an
  authorized participant. Remote mode also leaves organized local demo and
  AI saves unavailable. Keep development and service data separate.
- Turning only grouping off hides earlier groups and stops recording new
  membership. Re-enabling it shows stored evidence. Each live seat sees its
  own groups. Both participants can review both sides after the game ends.
- Use the existing commands and review dialog. Organization costs (U2) and
  grouping criteria (U11) remain provisional. No rules or formats change.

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
