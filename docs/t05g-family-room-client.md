# T05G browser rehearsal for two room families

Use the [T05F supervisor and HTTP server](t05f-mixed-room-access.md) with two
isolated Chrome contexts. Both contexts can choose, leave and reopen the same
two synthetic sessions. The glider circuit is a test scenario. The Midway room
uses the [reduced T05E projection](t05e-room-lifecycle.md).

## Run locally

Use Node 24, Chrome and a complete Midway Library checkout at M04
(`86f72bd`), `e908087` or `db385da`. Install the test tools outside Core
if needed. From the Core checkout in PowerShell, run

```powershell
npm install --prefix ../t05g-tools --no-save playwright@1.62.1 axe-core@4.11.1
$env:NODE_PATH = (Resolve-Path ../t05g-tools/node_modules).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:TEMP = $env:TMP = $env:TMPDIR = (New-Item -ItemType Directory -Force ../sandbox).FullName
node tests/t05g-run.cjs
```

The [launcher](../tests/t05g-run.cjs) opens both contexts on one loopback
origin. Only these contexts have a bridge session. Copying the URL into a
different profile does not sign it in. Closing either window ends the
exercise and discards both rooms. The local grants expire after one hour.

1. In the window marked **Luna / JP** by its room choices, open Glider
   Circuit and advance to Cloud. Inspect Sol's marker. It offers no actions
   to Luna. Switch through **My rooms** to Midway and mark JP ready.
2. In the **Sol / US** window, open Midway and mark US ready. The setup
   control disappears. Return to the circuit and fly a circle.
3. Refresh Midway in the first window. Both seats are now in play. Open
   the circuit, advance to Arch and refresh the second window. Advance Sol
   to Cloud. Refresh the first window to see Luna win 2–1. Reload either
   page and choose a room to recover its current projection.

The manual run has no clock scheduler. The browser test steps the clock
over private supervisor IPC and restarts the **T05F child** while the
bridge, admissions and browser contexts stay alive.

## Which view is allowed

The [bridge](../tests/fixtures/t05g/bridge.cjs) and T05F bind only to
`127.0.0.1` on separate ephemeral ports. The bridge provisions an opaque
HttpOnly, SameSite=Strict cookie under `/api` in each disposable context.
T05F's pilot references, seat keys and hashes stay behind the bridge.
There is no HTTP login, participant switch, grant management, restart or
clock route. Use dedicated local contexts. Cookies on a loopback host are
not isolated by port.

- The bridge asks T05F to open each assigned room before listing its
  title and seat. A fresh request checks access again when selecting a room
  or sending an order. The supervisor's narrow `request(room, input)`
  returns a checked status and optional view without exposing test overrides.
  The circuit label uses T05F's fixed roster because both pilots can have
  empty action lists. Midway uses the projected human side.
- The room ID selects a known admission. Only a recovered family, scenario,
  rules version, manifest version, save and history versions, definition
  schema and fingerprint in the server allowlist can select a renderer.
  A missing archive or unknown release cannot fall back to today's client.
  The page accepts two module names from the bridge and verifies the returned
  room ID. It ignores browser hints. The epoch and seat revision are opaque
  concurrency values. The client sends them back with the selected order.
- The [shared shell](../tests/fixtures/t05g/shell.js) discards the previous
  DOM, stylesheet, feedback and title immediately on navigation. It reads
  the response body and checks the current selection before applying results,
  errors or imported code. A 409 causes one read without replaying the order.
  A denial leaves only generic navigation and a message. Reopening always
  requests a fresh view. There is no polling or push invalidation.
- The [circuit](../tests/fixtures/t05g/circuit.js) reuses the [T05C](t05c-air-circuit-ui.md)
  translations and route CSS. It fills the workspace width and places enabled
  panels below the diagram. Only the assigned glider's enabled projected
  choices become buttons. The [Midway module](../tests/fixtures/t05g/roster.js)
  shows the friendly roster, flight group totals, phase, elapsed time during
  play and readiness during setup. Neither module stores room state in browser
  storage. Previously imported code may remain in Chrome's module cache.

## Automated checks

```powershell
$env:T05G_OUTPUT = Join-Path (Resolve-Path ..) "views"
node --test --test-concurrency=1 tests/t05g-bridge.test.cjs tests/t05g-browser.cjs
node --test --test-concurrency=1 tests/t05c-browser.cjs tests/t05d-catalog.test.cjs tests/t05e-room-lifecycle.test.cjs tests/t05f-mixed-room-access.test.cjs
```

For legacy coverage set `MIDWAY_LEGACY_SERVER` to IC 004 as described in
the [server guide](../server/README.md#full-regression-with-three-library-releases).
Append `tests/t05g-browser.cjs` to its multi-release command. Omit
`T05G_OUTPUT` to skip the ten PNG files.

The [revision test](../tests/t05g-bridge.test.cjs) checks mismatched and
archived identities. The [browser suite](../tests/t05g-browser.cjs) checks
keyboard play at 1440 px, Spanish touch emulation at 390 px, the result at
320 px, zoom, focus, button sizes and axe-core samples. It holds a Midway
read and an accepted glider order until the other family is visible, then
releases each real response. Leaving a room does not undo an accepted
command. The suite also checks revoked grants, invalidated sessions, missing
archives, crossed orders, rejected origins and unchanged saves on denial.

## Before Play

This fixture uses test admissions, a static revision list and an in-memory
bridge. Play needs verified account binding, durable seat recovery, invitations,
commercial access and quota handling, production session and revocation
behavior, and Website entry. Define automatic updates, retries, presence,
pause, scheduling and asset compatibility per release. Complete Midway
commands, map and replay authorization separately. The shell selects Spanish
for Spanish browser locales and English otherwise. Full localization,
physical devices, other browser engines and manual screen reader review
remain open. No product routes, policies or save formats change here.
