# V01 · Concurrent pilot rooms

Run both integration tests explicitly from Core with Node 24, a Library
export containing both historical scenarios (H01), Website with the
historical staging script (H05), Playwright and Chrome or Chromium.
The tests use H06's loopback server and throwaway email identities, the
local P1 developer fixture and T07's sponsored Midway flow. They do not
use external authentication, merchants or live saves.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (New-Item -Force -ItemType Directory ../sandbox).FullName
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
$env:WEBSITE_DIR = (Resolve-Path ../Website).Path
$env:NODE_PATH = (Resolve-Path ../tools/node_modules).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
node --test --test-concurrency=1 tests/v01-concurrent-rooms.cjs tests/v01-browser.cjs
if ($LASTEXITCODE) { throw "V01 failed" }
```

Adjust the paths to the installed dependencies. Omit `CHROME_BIN` to use
Playwright's Chromium. Leave the H06 and T07 screenshot variables unset.
The default base is `/pilot`. Repeat with `H06_BASE_PATH=/review/pilot`
to check a nested prefix. Missing pilot inputs fail the run. The HTTP
test can run separately without a browser. Neither file is part of the
ordinary `tests/*.test.cjs` suite.

## What the tests establish

- **HTTP overlap.** Each batch waits for Core's `100 Continue` on separate
  connections and writes all but the last byte of each body. Only then
  does the test release all writes. In one batch it revokes RAF access
  before release. Both RAF orders must fail while both Midway rooms
  accept commands. The clock must advance before and after the agreed
  pause. Withdrawing Midway sponsorship must still allow a Luftwaffe turn.
- **Room boundaries.** Two Midway invitations compete for the same
  scenario allowance. Either may win. The other room stays unjoined.
  Crossed invitations, rooms and seats cannot change the saves. The two
  air rooms contain opposite private choices. Their complete projections
  for the same seat must agree apart from room ID and epoch until RAF
  responds. Identical RAF choices must then yield different round winners.
- **Restart.** Stop and restart Core with the same private directory,
  both air rounds pending, RAF access revoked and Midway paused. Compare
  SHA-256 digests of the four files and grant store, read-only SQLite
  profile and invitation rows, account lists and participant projections.
  Re-establish process-local host verification and presence. Check fresh
  epochs, rejection of stale commands and an exact Midway retry that
  returns success without a second transition.
- **Browser overlap.** Two isolated profiles keep six Play tabs open.
  Hold five actual client POSTs until all five arrive at the browser
  barrier. Release the unchanged requests together. Two US tabs submit
  different request IDs and two Luftwaffe tabs choose different sectors.
  Each pair must yield one success and one conflict for the same seat
  revision. Japan advances independently. Both pause votes then race
  the RAF reply. Check the resolved choice, rejection of a stale order
  when Luftwaffe is active again and agreement across tabs.

The file concurrency flag serializes test files only. Each test exercises
one Core process with its own disposable data. HTTP timing starts at the
common release and ends after parsing each JSON response. Diagnostics
separate successful replies from refusals and conflicts. Browser marks
are elapsed times from test start, including setup and UI waits. These
are local observations with no production capacity or latency target.
