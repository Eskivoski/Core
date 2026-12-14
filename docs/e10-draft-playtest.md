# E10 · Play a private historical draft

Use Node 24 and trusted local inputs. Run from Core with the root of an
E06 design copy and a Website export containing the historical staging
script. The draft must contain `units/`, `scenarios/midway-1942/` and
`scenarios/battle-of-britain-1940/`. Keep the original scenario and unit
IDs. Use a private temporary directory outside all three source trees.

```powershell
# Set $draft, $website and $scratch to existing directories.
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
node tests/e10-playtest.cjs "$draft" "$website"
```

The command loads both manifests through Core's adapter selector and builds
both simulations before starting a server. It copies the JSON and SVG data
into temporary storage, verifies both resolved definitions against the inputs
and runs Website's `scripts/stage-historical-pilot.cjs` there. Use a trusted
Website revision because that script executes locally. Only the two historical
scenarios enter the temporary catalog.

Compare both printed SHA-256 values with the design copy report. Each value
identifies the effective room definition, including resolved presentation
data. A duration change keeps the scenario ID and public version. E10 checks
playability. Establish provenance and review the exact differences separately.

## Play and recover a room

1. Open the printed loopback URL in a fresh browser profile. Use a second,
   separate profile for the guest. Two windows sharing cookies share the same
   session. The default prefix is `/design/pilot`. Set `E10_BASE_PATH` before
   launch to try another prefix such as `/review/private/pilot`.
2. Sign in with `host@example.test` and test code `123456`. For Midway select
   Two players and United States. Open the invitation in the guest profile
   and sign in with `one@example.test` and the same code. The guest plays
   Japan. Confirm readiness on both screens to start the clock.
3. From Play, open Battle of Britain as the host and create a local game.
   The guest can open this room from My Games. Luftwaffe moves first. The
   RAF player sees the pending turn without the guest's choice. Compare the
   round counter, history and final score with the draft.
4. Type `restart` in the terminal. Check the two fingerprints again. Open
   the new URL, sign in with a fresh host profile and reuse the guest
   profile. Reopen the rooms from My Games. Developer verification is
   process-local. Saved rooms and the pinned definitions survive the restart.
5. Type `quit` or press Ctrl+C to stop the pilot and delete its temporary
   data. Closing standard input also stops it. To play another revision,
   quit and launch again with the new directory.

The launcher reuses H06's local server fixture with dynamic loopback ports,
disposable accounts, a local OTP service and empty sandbox merchant, plan and
subscription maps. No live payments, public server or existing saves are
needed. The staged site is separate from the catalog, roster, Library and
saves. Keep design reports and screenshots outside the site. Use a single
session per pair of private profiles. Forced termination can bypass cleanup.

## Automated checks

Use a verified ninth-wave Library and Website as read-only inputs. The tests
create their own temporary copies and run the actual CLI. Only the browser
test needs Playwright and Chromium. Set `CHROME_BIN` to use local Chrome.
Set `E10_OUTPUT` to a separate private folder for optional screenshots.

```powershell
$env:LIBRARY_DIR = (Resolve-Path $library).Path
$env:WEBSITE_DIR = (Resolve-Path $website).Path
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path $scratch).Path
node --test --test-concurrency=1 tests/e10-checks.cjs
if ($LASTEXITCODE) { throw "E10 command checks failed" }
$env:NODE_PATH = (Resolve-Path $nodeModules).Path
node --test --test-concurrency=1 tests/e10-browser.cjs
if ($LASTEXITCODE) { throw "E10 Play checks failed" }
```

The command checks cover each family independently, invalid inputs, failed
staging, a source change between boots and shutdown on EOF. The browser test
combines a three-minute Midway game, a one-minute demo setting and a
three-round Battle of Britain. It checks both lobby estimates, plays through
the ordinary Midway clock at 4× and recovers a pending air turn and both
results under a nested prefix. A second air room remains untouched. H06's
turn checks validate the entire private response for each seat. The tests
compare the printed fingerprints with room metadata, check closed ports,
temporary cleanup and source bytes, and reject crossed rooms, perspectives
and stale commands.

Run [H06](h06-historical-pilot.md) and [T07](t07-family-pilot.md) separately
with their original reference Library. Their M04 assertions remain in force.
