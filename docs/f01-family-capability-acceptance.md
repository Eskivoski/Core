# F01 · Family and permission acceptance

Use Node 24, Playwright and Chrome or Chromium. Run from Core with a Midway-only
Library export matching [T07](t07-family-pilot.md) and a Website export with
`scripts/stage-family-pilot.cjs`. Set `LIBRARY_DIR`, `WEBSITE_DIR` and, if needed,
`NODE_PATH` and `CHROME_BIN` to absolute paths. Leave `T07_CORE_DIR` and
`T07_OUTPUT` unset. Use a disposable temporary directory outside Core.

```powershell
$env:TEMP = $env:TMP = $env:TMPDIR = (Resolve-Path ../scratch).Path
node --test --test-concurrency=1 tests/f01-capabilities.test.cjs tests/f01-browser.cjs
node --test --test-concurrency=1 tests/midway-roster.test.cjs tests/t05a-air.test.cjs tests/t05b-air.test.cjs tests/t05h-circuit-pilot.test.cjs tests/t07-browser.cjs
```

Run browser files explicitly. The standard test glob only includes the isolated
F01 check. Set `T07_BASE_PATH=/review/pilot` to repeat under a nested path.

| Master document | Evidence | Boundary |
| --- | --- | --- |
| pp. 3, 17 · Observe and command | [Isolated F01](../tests/f01-capabilities.test.cjs) moves Akagi under an opening patrol in the full simulation. Core reports a visual contact while Kaga remains unknown. With only island-based US flights, the planner offers no naval route, the order handler rejects courses and accepts a patrol. Japan can set the same route. | Only the order and query inputs are narrowed after detection. No reduced game is launched, scored or saved. This checks engine capabilities, without claiming a mixed-family UI or a playable air-only Midway side. |
| pp. 16, 17 · Family requirements | T05A loads gliders without artwork or surface units. T05B validates the beacon objectives and all 16 paths. T05H finishes a real local circuit. The Midway roster suite rejects the shipless variant before startup. | The circuit is fictional and uses its own rules. |
| p. 17 · Play without manual deployment | [Browser F01](../tests/f01-browser.cjs) checks the circuit frame's resource requests, modules, markers, selection and orders. Both rooms open in play. Inspecting the other glider offers no orders. One Midway ready vote leaves setup pending. | Checks the English UI and both server projections. Website and Midway may load their own art outside the circuit frame. |
| pp. 3, 17 · Consult without commanding | Browser F01 opens opposing model details and checks public ship names for both Midway seats. Private bases stay out of the roster, intelligence remains empty and no order is posted. | Setup only. A guide entry establishes no live contact. |
| pp. 16, 17 · Room and account isolation | Browser F01 switches host/Luna → Sol → sponsored Japan → host in one profile. It checks My Games, bookmarks, stale sessions, seats, equal-revision rooms, foreign commands, history and quota. T07 separately covers restart, re-entry and revocation. | No race harness from V01 is required for this sequential switch. Midway records a rejected current command (422) but leaves the game unchanged. |

The browser uses the staged Website and real Core on loopback. Test accounts
use T07's local OTP service. Returning accounts verify the fixture code through
Core in the same browser context. Signing out the last local developer session
suspends guest access until a separate host verification restores sponsorship.
No real payment or email is involved.
