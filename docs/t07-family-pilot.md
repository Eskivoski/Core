# T07 · Local family pilot

Run this check explicitly during the combined Core and Website audit. The standard
`tests/*.test.cjs` glob does **not** run it. Missing components fail the command.
A green standalone Core suite is insufficient evidence for the combined pilot.

## Inputs

Use a separate local export of the exact reviewed commits. Record the base, each
PR head, the combined tree, Website and Library SHAs with the test log. Run from
the T07 checkout or from a combined tree that includes T07. The server and both
game clients always come from the selected Core root.

| Input | Required content |
| --- | --- |
| `T07_CORE_DIR` (defaults to this checkout) | T05H circuit service, T05I circuit client, T06H Midway organization, B08 controls and the T05A fixture |
| `WEBSITE_DIR` | Website **source** with T04C and `scripts/stage-family-pilot.cjs` |
| `LIBRARY_DIR` | Library M04, revision `86f72bd868ecfdadc4ac8a0956973a8e8dc2cc88`. The test checks the resolved Midway fingerprint. |
| `T07_BASE_PATH` | Optional account path, default `/pilot`. Website uses its `web/` child and the gliders use `circuit/`. |
| `T07_OUTPUT` | Optional new directory outside the checkout for ten PNGs. Use a fresh path for each run. |

Use Node 24, Playwright and Chromium. For example, from Core in PowerShell,
set the paths below to your local exports. Install Playwright in a separate
tools directory if it is not already available. Omit `CHROME_BIN` to use
Playwright's installed Chromium.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path ../sandbox).Path
$env:T07_CORE_DIR = (Resolve-Path ../combined/Core).Path
$env:WEBSITE_DIR = (Resolve-Path ../combined/Website).Path
$env:LIBRARY_DIR = (Resolve-Path ../Library-M04).Path
$env:NODE_PATH = (Resolve-Path ../tools/node_modules).Path
$env:CHROME_BIN = "C:/Program Files/Google/Chrome/Application/chrome.exe"
$env:T07_OUTPUT = Join-Path (Resolve-Path ..).Path ("t07-" + [guid]::NewGuid())
node --test --test-concurrency=1 tests/t07-browser.cjs
if ($LASTEXITCODE) { throw "T07 integration failed" }
```

Run separately from multi-version regressions that select an older
`LIBRARY_DIR`. The existing `tests/scenario-website.cjs` injects pilot settings
and a synthetic catalog for a different regression. T07 runs the Website staging
script into a new temporary directory. The regular Core HTTP server serves those
files and the clients, creates rooms, handles every order and stores the games.
Playwright blocks requests outside that origin. It supplies no Website, account
or game responses.

## What the browser must prove

1. Open Play, sign in with a test code, create a Midway PvP room and join by
   invitation in another browser profile. Check the initial 0/3 quota, the
   sponsored 1/3, the removed invite fragment and each side's private view.
2. Use Midway's deployment controls to split a group offered by Core. Check
   both fractions, their counts and origin, and the opposing projection.
3. Switch through Play to the circuit. Luna advances to Nube. Sol opens that
   room from My Games and flies a circle. Check both orders, the 1–0 score,
   the mixed list and the single-family lists. Reject crossed IDs and
   unauthorized reads. Check that the Midway view stayed unchanged.
4. Close the host profile and restart Core with the same private files.
   Sign in again as the host and reuse the other two profiles. Verify new
   epochs, the saved revisions, definitions, views and quota. Reject an order
   from the previous boot with HTTP 409. Reunite the recovered parts in
   Midway and check the restored count and removal of the fractions.
5. Revoke Luna's circuit grant while the room is visible. Check that the
   private view clears, Midway remains available and Sol retains the circuit.
   A second Midway sponsorship for this scenario must fail with HTTP 409.
6. Restart with only a different circuit definition in the temporary catalog.
   The original room must be absent from the list and return 404. Restore the
   original and compare Sol's recovered view. Sign out and check for HTTP 401.

## Interactive launcher

With the same inputs run `node tests/t07-run.cjs`. Open the printed loopback
URL in separate browser profiles. Use code `123456` for the local email form.

| Profile | Test address | Access |
| --- | --- | --- |
| Host | `host@example.test` | Midway host and Luna |
| Guest | `one@example.test` | Follow the Midway invitation link |
| Sol | `two@example.test` | Open the circuit from My Games |

The server uses ephemeral ports. Enter `restart` to reuse the private files
on a new port. Reopen the printed URL in the guest and Sol profiles. Use a
fresh profile to sign in as the host because P1 developer verification lives
in the server process. Enter `quit` to stop and discard the temporary files.

Only local OTP responses and test grants are provisioned. The P1 developer
configuration has empty merchant, plan and subscription maps. Core measures
actual sponsorships in a disposable SQLite database. The test never connects
to a deployed service, sends mail or initiates a payment. Use only disposable
browser profiles and these fictional accounts.
