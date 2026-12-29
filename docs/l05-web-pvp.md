# Midway web acceptance

For [M07-27](master/BOARD-RETIREMENT.md) use the reviewed E01 definition and a Library export containing the verified v.07 assets. The fixture enables these assets only in its isolated loopback child. Historical inputs without these assets need their original harness. Public media clearance and human acceptance remain separate.

Run [the test](../tests/l05-web-pvp.cjs) from a trusted Core checkout **outside**
the installation. Use Node 24, Playwright, Chrome and OpenSSL 3. Point
`NODE_PATH` at the directory containing Playwright if needed. Use a private
scratch directory outside Core, Website, Library and the runtime.

```powershell
$env:TMP = $env:TEMP = $env:TMPDIR = (Resolve-Path ../scratch).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:OPENSSL_BIN = "C:/Program Files/Git/usr/bin/openssl.exe"
$env:MIDWAY_REMOTE_ORGANIZATION = $env:MIDWAY_REMOTE_GROUPING = "0"
$env:L05_FAST = "0"
```

Choose one input. For the reference rehearsal use a Website export with
My Games host links and installed room bookmarks that accept invitation and
return fragments, and the Midway-only Library. The harness copies the
current Core client, engine and server and both inputs to scratch, selects
Website's installed settings in the copy and runs `server/midway-service.cjs`.

```powershell
$env:MIDWAY_RUNTIME_DIR = $null
$env:WEBSITE_DIR = (Resolve-Path ../reference/Website).Path
$env:LIBRARY_DIR = $env:M04_LIBRARY_DIR = (Resolve-Path ../midway-only/Library).Path
```

For installation acceptance use an absolute path to the **verified** runtime
containing `Core/`, `Website/`, `Library/` and `manifest.json`. First verify it
using the trusted release tool and the independently supplied SHA-256.
The test checks the file map before launching `Core/server/midway-service.cjs`
in place and compares the entire inventory after shutdown. It ignores the
source Website and Library variables. Each run creates new external data.

```powershell
$env:MIDWAY_RUNTIME_DIR = (Resolve-Path ../installed).Path
$env:MIDWAY_RUNTIME_SHA256 = $expected
node scripts/midway-release.cjs verify --dir "$env:MIDWAY_RUNTIME_DIR" --sha256 "$expected"
if ($LASTEXITCODE) { throw "Runtime verification failed" }
```

Run the same command for either input.

```powershell
node --test --test-concurrency=1 tests/l05-web-pvp.cjs
if ($LASTEXITCODE) { throw "Web acceptance failed" }
```

The normal run takes about 35 minutes of play at the selectable 4× speed.
Keep the machine awake. For a shorter regression set `L05_FAST=1`. Only the
restart then preloads [a scheduler helper](../tests/fixtures/l05/clock.cjs)
from the test checkout. It drives the 100 ms server timer with one second
of elapsed time every 10 ms. The initial votes, clock, orders, disconnect
grace and automatic pause use real time in both runs. The assisted finish
still goes through the normal server ticks, saves and replay endpoint. It
does not measure real-time performance. To check a combined runtime with
the optional features, repeat with both remote switches set to `1`. The
test checks their presence and ordinary play. With E01 4/3 set `L05_V17=1`
for both runs to check payloads, ammunition, altitude change and recovery.
The ordinary history contains 421 frames. Organization adds one deployment
frame. The opening invitation and account checks are identical in both runs.

## What to check

- One local HTTPS origin serves Website at `/` and proxies `/play/midway/`
  to the real server. Only the email identity provider and inbox are simulated.
  Both verified test hosts have P1 developer grants. Sandbox merchants, plans and
  subscriptions are empty. The guest has demo access before sponsorship.
- Play creates a Japanese-hosted room and a US-hosted room under separate accounts to exercise current and
  historical invitations with independent quotas. Both open the same Website game view for
  the host and the newly verified opposing guest. Only the host can delete
  the first save. For the second, the test captures two identical copies in
  memory through a clipboard stub. A third verified profile cannot reuse the
  invitation, list the game or read its replay. A tokenless direct room
  requires access through Website. The guest can reopen from the Core lobby.
  The invitation prompt is checked at 390 and 1440 CSS pixels in five languages.
  An incorrect code must leave the invitation usable for a second attempt.
- Both players ready up, see private views, agree to pause and give their own
  orders. The guest leaves during play, waits for automatic pause and returns
  through My Games. The same external configuration, SQLite database and room
  files survive a Core restart. The guest recovers before host verification.
  Check return links with and without a signed-in guest and reject a third
  account. The host signs in again and receives a different return link.
- Both players recover their own paused state and agree to resume. Check the
  same result at minute 420, all 421 regular frames, matching replay data,
  perspective changes and both finished listings. With organization enabled,
  expect one additional deployment frame at minute zero. The expected definition is
  `b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de`.

The test prints stages and a source location on failure. Keep browser debug
logging and traces off. Record only the revisions, manifest digest, scheduling
mode, browser version, last stage and outcome. Never save invitation URLs,
access codes, session data or private views. Normal cleanup removes the
temporary service data and browser profiles.

Run `node --test tests/l05-service-checks.cjs` to check rejection of a
relative runtime, scratch inside the installation, a mismatched external
digest and changed file bytes before starting any code in the example runtime.

## Later human check on two networks

Use an approved HTTPS test site and two authorized test accounts on separate
networks. Keep the loopback harness private. Ask each participant to follow
the interface unaided and record any step that needs explanation.

1. The host chooses **Play** on Midway, signs in, selects **Two players**,
   chooses a side and speed, and selects **Create game**. Follow **Invite
   from My Games** and copy the invitation privately for the other participant.
2. The signed-out guest opens the link, verifies their own email on that page
   and checks the opposite side. Confirm one invitation used and no opposing
   private roster. Review deployment and select **Ready to start** separately.
3. Check both clocks. Request and accept a pause, issue an order on each side
   and agree to resume. Have the guest close the game. Wait for automatic pause.
   Rejoin through **My Games** without using the invitation again.
4. If testing an authorized service restart, note the paused time and each
   player's own order. Reopen as the guest first, then as the host through
   **My Games**, compare the notes, resume together and play to the result.
   Both players open **Review battle**, change perspective and inspect the
   first and final times. Record timing, usability and connection issues
   separately from automated loopback results.
