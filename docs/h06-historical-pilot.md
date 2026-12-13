# H06 · Two historical scenarios from Play

Run explicitly with Node 24, Playwright and Chromium. These checks stay outside
`tests/*.test.cjs`. An incomplete combined checkout fails the browser test.
The Midway baseline is a separate command and cannot satisfy the joint audit.

## Reproduce the combined run

Use disposable exports of published commits. Record the full SHAs of Library
(H01), Website (H05), Core main and each Core head (H02, H03, H04 and H06).
Apply each Core diff against the common base in a new copy only. Record the
combined tree with `git write-tree` after staging those diffs. The server,
clients, tests and clock helper must come from the same combined Core.
Do not enable the pilot on a deployed service.

From that Core root, with sibling source exports named Library and Website,
an empty scratch directory named sandbox and Playwright installed in tools:

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path ../sandbox).Path
$env:LIBRARY_DIR = (Resolve-Path ../Library).Path
$env:WEBSITE_DIR = (Resolve-Path ../Website).Path
$env:NODE_PATH = (Resolve-Path ../tools/node_modules).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:H06_OUTPUT = Join-Path (Resolve-Path ..).Path ("h06-" + [guid]::NewGuid())
node --test --test-concurrency=1 tests/h06-browser.cjs
if ($LASTEXITCODE) { throw "Historical pilot failed" }
```

Omit `CHROME_BIN` to use Playwright's Chromium. Omit `H06_OUTPUT` to run
without screenshots. The optional `H06_BASE_PATH` defaults to `/pilot`.
Leave T07 variables unset. To check the existing circuit independently,
run `node --test --test-concurrency=1 tests/t07-browser.cjs`.

## What to verify

1. A desktop host (US and RAF) and a touch-emulated guest (Japan and
   Luftwaffe) sign in with local OTP and join the same Midway game through
   the real sponsorship flow. The US player confirms readiness.
2. Launch Battle of Britain from the staged Website. Create a local room.
   Join from My Games. Keep the first Luftwaffe choice private across a
   switch to Midway and a Core restart. Check both players' saved views,
   version metadata, quota, new epochs, rejected crossed IDs and stale order.
3. Select groups and sectors in the actual clients. Resolve all rounds,
   testing both matching and different choices. Independently compare
   scores and resolved history to the orders sent, using the round count
   and point value from Library. Return to My Games from each result.
4. Japan confirms readiness in Midway. Stop Core and advance only this
   temporary Midway save through its normal engine ticks to the end. Use
   Core recovery, frame capture and persistence as in B08. No manual score,
   phase, time or Library edits. This bypasses real-time scheduling after
   both ready commands. Check both results on both screens, reopen the
   rooms and restart again with both completed saves.
5. Revoke RAF access while viewing the result. Check private content clears,
   reads and writes fail and the authorized Midway and Luftwaffe views remain.

The harness uses the existing local server fixture, loopback ports, random
identities, private files and empty P1 merchant and plan maps. The browser
allows only the active Core origin. No gameplay or Website responses are
stubbed. Browser profiles and server data are disposable. The host signs in
again after each restart because developer verification is process-local.

## Other commands

- `node tests/h06-run.cjs` starts the two-scenario pilot interactively.
  Use separate profiles for `host@example.test` and `one@example.test`,
  code `123456`. Use the host's invitation for Midway. Enter `restart`
  for a new URL with the same saves, then sign in with a fresh host profile.
  Enter `quit` to discard the private files.
- `node --test --test-concurrency=1 tests/h06-midway.cjs` needs only the
  H06 branch, Library M04 and Website T04C. It stages the earlier Website,
  enables only Midway and checks both players, restarts and the clock helper.
  It never exercises the historical air scenario.
