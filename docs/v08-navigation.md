# V08 game navigation review

Use Node 24, trusted matching Website and Library source trees (including the historical scenario), and a private empty temporary directory outside Core. If using a pilot export, verify it first with the trusted V05 tool and its independently supplied digest. For automation, use an existing Playwright installation and Chrome. From Core in PowerShell, substitute local paths.

```powershell
$env:WEBSITE_DIR = '<Website>'
$env:LIBRARY_DIR = '<Library>'
$env:TEMP = $env:TMP = $env:TMPDIR = '<private temporary directory>'
$env:NODE_PATH = '<node_modules containing playwright>'
$env:CHROME_BIN = '<Chrome executable>'
node --test tests/v08-browser.cjs
```

To isolate the Midway regression, run `node --test --test-name-pattern="Midway keyboard split" tests/v08-browser.cjs`. The test checks the focused review region and the Aircraft strength table in Chrome's accessibility tree before and after editing the split and again before confirming the reunion. To repeat under a nested route, set `$env:H06_BASE_PATH = '/review/pilot'` before running the test. Clear it with `$env:H06_BASE_PATH = $null` to restore the default.

The test uses the real Core clients and local HTTP server on dynamic loopback ports. It stages the H06 pilot and enables Midway organization for the disposable child process. Setup uses the local authentication stub. Midway creation and invitation acceptance use HTTP, then the browser sends the organization orders. The air client creates its game. Two tests hold the outgoing order until the test changes access or moves focus. The server supplies the actual responses.

Chrome's accessibility tree, DOM focus, live region mutations and emulated taps are separate signals. The test samples accessible names, descriptions and state, observes unchanged polls and checks private information against the test roster. It cannot certify speech, every possible disclosure or physical usability.

## Manual session

Use a dedicated test desktop with an already available screen reader and separate temporary browser profiles. Never start a reader on a personal desktop. For touch, use a physical test phone or tablet only if the isolated setup already provides access to the same loopback pilot without exposing a port. Otherwise record that run as pending. Do not copy session data, raw URLs, invitation links or unsanitized output into the results.

1. With the same source and temporary paths, run `node tests/v08-pilot.cjs`. Keep the console open. Use the printed local URL, test identities and code. Use profile A for the host (US and RAF) and B for the guest (Japan and Luftwaffe). Record versions and input methods in a private copy of [the action sheet](v08-session.md). Use one copy per configuration and language. Run English, Spanish, German, Simplified Chinese and Brazilian Portuguese separately.
2. In Play, open Midway in A, sign in, select two players and the US side, and create a room. Open the private invitation in B and sign in. Stay in setup. If checking the standalone client, open the authorized room in its own tab from My games using the link in the game frame. Keep the two perspectives separate.
3. In A, use Tab or Shift+Tab to reach Units, expand Yorktown if needed and activate its 13-aircraft VF-3 row with Enter. Check the pressed state. Move back to Organize unit. Escape should return to the opener. Reopen, select Split, enter 6, review, edit and review again. Confirm only once. Check the two distinct part labels and the selected 6-aircraft part. Wait at least six seconds after each change and note any repeated speech.
4. Open the same authorized game in another visible host window. Select the new part there. In the first window choose Reunite parts with the 7-aircraft part as destination, review and confirm. Check the other window while focused on the retired part. Repeat the split and reunion with its dialog open instead. Check B for unintended disclosure. Keep this game for step 8.
5. In Play, start Battle of Britain from A. Open it from My games in B. In B, navigate the map and list separately. Compare the group, sector, pressed state and disabled controls before and after selection. Reselect the same group, toggle contrast, then zoom once. Confirm KG 76 and London. In A, check the turn change without moving away from contrast. Wait six seconds, reload and inspect the controls and empty log before choosing anything. Both sector names are public. The opponent's choice is private.
6. In A, choose 504 Sqn and London and confirm. Check both turn announcements and the RAF point. Reopen both views from My games, navigate by heading to the operations log and read the first entry. Finish the remaining three rounds, reopen again, and read the result and all entries in reverse round order. Check that the opposing base and aircraft type remain private.
7. For focus checks use the standalone game route in a visible window, since Play may remove the whole frame. To open it, use the browser's open-frame-in-new-tab command on the authorized game. In a second visible RAF window keep focus on contrast. Focus a chart control in the first. Type `revoke` in the pilot console. Check both views after two polls. Repeat with a fresh pilot and a pending RAF submission if an isolated delay control is available. Record a race as pending if the denial did not actually occur during the write.
8. With a Midway organization dialog open in A, type `disable`. Check that private content disappears. End the pilot with `quit`, close the test profiles and discard their data. Start a fresh pilot for subsequent runs.
9. On a physical test device repeat the same actions with taps, scrolling, zoom and screen reader exploration as available. Record reader gestures separately from direct touch. Keep keyboard, heard speech, accessibility tree, emulated touch and physical touch results in their own columns. Use pass, fail, pending or N/A and include the actual words heard, focus destination and repetition count. Report failures with an action ID and sanitized steps.
