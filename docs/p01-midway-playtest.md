# Two people playing Midway from Play

Run this rehearsal on **one trusted computer**. One person hosts and the other
joins by invitation. Keep a terminal open throughout. `restart` retains this
session. **`quit` discards every game in it.**

## Start

Use Node 24, a Core checkout including its tests, a trusted Website export
with Play support and a Library containing `units/` and only
`scenarios/midway-1942/`. The reference or an already prepared, validated
two-player draft works. Pass the Library directory itself. A proposal,
editor download or individual JSON file still needs preparation elsewhere.

From Core in PowerShell, substitute the three existing local directories.
Use a private scratch directory outside all source trees.

```powershell
$env:LIBRARY_DIR = (Resolve-Path 'C:\review\Library').Path
$env:WEBSITE_DIR = (Resolve-Path 'C:\review\Website').Path
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path 'C:\review\scratch').Path
node tests/p01-playtest.cjs "$env:LIBRARY_DIR" "$env:WEBSITE_DIR"
```

Record the Core, Website and Library revisions and any draft identifier.
Check the printed SHA-256 against the prepared definition report **before
playing**. The reference from Library `00ed36102` has the following hash.

```text
b13c4b3ee5d8a04b2936358969e1522d3e66ef6edf18ccc82bfa1110e7dad4de
```

The launcher validates the scenario through Core, checks the private copy and
reads the identity served by Core on each boot. This hash covers the resolved
definition. A draft can have the same version number with a different hash.
If the hash differs from the intended input, quit and check the paths.

Open the printed **Play** URL on `127.0.0.1` in a fresh browser profile.
Prepare a second temporary profile with separate cookies. Two tabs or two
private windows in one session can share the same identity. Keep each
player's view private when passing control. Do not forward ports, use a
proxy, send the invitation online or enter personal details.

## Run the session

| Profile | Local sign-in | Side | Test code |
| --- | --- | --- | --- |
| Host | `host@example.test` | United States | `123456` |
| Guest | `one@example.test` | Japan | `123456` |

1. Host selects **Keep Essential Only**, then **Play** on Midway. Enter the
   host address and the test code when asked. No email will arrive.
   Choose **Two players**, **United States**, a speed both players agree on
   and **Create game**. Speed is fixed for this game.
2. Select **Copy invitation** or copy the entire invitation field. Open
   it locally in the guest profile, including the final fragment. Sign in
   there using the guest address and code. Check that the invitation
   disappears, the guest sees Japan and the host sees one invitation used.
   Starting from the guest's Play card alone only gives demo access.
3. Review both deployments separately. Keep the defaults for a repeatable
   first pass. Check that each player can identify their own units and
   distinguish contacts from the other player's private roster. The host
   selects **Ready to start**. Confirm that the clock waits. The guest
   does the same. Check that both clocks advance.
4. Host selects **Request pause**. Guest selects **Accept pause**. Wait for
   both clocks to stop and all pending actions to finish. Record the time,
   side, invitation count and one recognizable detail per player. Avoid
   further orders while taking notes. Pausing still allows orders.
5. Host selects **Back to Scenarios**, then **My Games**. Guest opens the
   printed Website URL in the same guest profile and selects **My Games**.
   Look for the same Midway multiplayer game with each player's own side.
   The list can say **In progress** for a paused game. Sign out the guest
   and close both game tabs. Keep the launcher open.

## Resume and finish

Type `restart` and press Enter. Wait for the same hash and a new Play URL.
Use that URL in both profiles. Core restarts with the same private Library,
Website, accounts, invitation database and saves. The new path isolates old
cookies. Developer verification is local to the Core process.

1. **Host signs in first** using **Sign In** and the same test details.
   Open the existing entry in **My Games**. A disconnected opponent is
   expected until the guest returns.
2. Guest signs in on Website and opens the entry in **My Games**. No second
   invitation is needed. If the list was empty before host sign-in, refresh
   it. Check the sides, clock, paused state, unit details and invitation
   count against the notes. Stop and record a mismatch before issuing orders.
3. Host selects **Request resume**, guest selects **Accept resume**. Check
   that play continues. To re-enter without restarting, keep the host
   signed in and open **My Games** at the current Website URL.
4. To finish, close both profiles, type `quit` and wait for the command
   prompt. Ctrl+C and end of input also stop the rehearsal and delete the
   session. Remove the disposable browser profiles. A fresh invocation
   starts empty. Forced process termination can bypass cleanup.

Use the same profile for each person throughout. A sign-in expires after
about an hour. If prompted again, renew the host first. A repeated code
request can be rate limited for a minute. Use the same local code. If a
new pairing is needed after spending the Midway invitation, finish this
session and launch a fresh one.

## Optional pilot pass

Both features start off. Append `--organization` to enable organization, or
`--organization --grouping` for both. Grouping requires organization.
Keep the same options through restart. On the reference, use **Units** to
select the first Yorktown Wildcat group during deployment. Choose **Organize
unit**, split off two, review and confirm. Record the two counts and part
markers. Verify them after restart. Check that Japan cannot see the split.
For further observations, follow the [organization guide](b08-midway-organization.md)
and [operational group example](g01-operational-groups.md). Grouping depends
on live conditions. An empty list at deployment is normal.

## Observer notes

Ask each person to find Play, identify their side, agree on a pause and
recover the game without prompting. Record where help was needed, how long
re-entry took and whether they understood the invitation, clock and visible
information. Keep one private record per incident outside the site and
source trees.

```text
Run, date, three revisions, draft identifier, SHA-256, pilot options
Profile role, language, browser version, viewport, input method
Step, game time, before or after restart, last successful action
Actions to reproduce, expected result, observed result, frequency
Impact, help needed, workaround, redacted evidence location
```

Omit invitation links, cookies, codes and personal information. Keep private
perspectives separate. This local run uses Core's test account fixture,
loopback OTP and empty sandbox payment maps. It enables `midwayPilot` and
`scenarioPlay` only in the temporary site. Record these local revisions
separately from any publication or replica checks.

## Automated rehearsal

With the paths above, run the launcher checks and then the browser test
with Playwright available to Node. Set `CHROME_BIN` to use local Chrome.
Optional `P01_OUTPUT` names an existing private directory for screenshots.

```powershell
node --test --test-concurrency=1 tests/p01-checks.cjs
if ($LASTEXITCODE) { throw "P01 launcher checks failed" }
node --test --test-concurrency=1 tests/p01-browser.cjs
if ($LASTEXITCODE) { throw "P01 browser checks failed" }
```

The browser checks use the reference roster, two isolated contexts and
the real HTTP service. They exercise the default and combined pilot modes,
including a split in the latter. They check both saved perspectives, quota,
loss of access on logout, a separate private room and shutdown. Human
observations still require two participants.
