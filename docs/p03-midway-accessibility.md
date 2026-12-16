# P03 Midway accessibility and locale playtest

## Run the browser checks

From Core, set absolute paths to a Library containing Midway, the matching Website source, an empty private temporary directory and Chrome. Add the directory or directories containing Playwright and axe-core to Node's module search path.

```powershell
$env:LIBRARY_DIR = '<Library with Midway>'
$env:WEBSITE_DIR = '<Website>'
$env:TEMP = $env:TMP = $env:TMPDIR = '<private temporary directory>'
$env:CHROME_BIN = '<Chrome executable>'
$env:NODE_PATH = '<node_modules with Playwright and axe-core>'
node --test --test-concurrency=1 tests/p03-midway-accessibility.cjs
```

Set `P03_OUTPUT` to an existing private directory for optional screenshots. The test starts Core on an assigned loopback port, stages Website locally, uses disposable test accounts and saves, and closes its profiles and servers. For the finished game it advances the real engine against a disposable save while the server is stopped and then reopens the room through Play. The native zoom case starts Chrome with a temporary profile configured for 200% page zoom.

The browser checks sample the lobby and deployment in all five locales at 1440, 320 and 390 CSS pixels. They inspect language tags, titles, headings, names and pressed or expanded states. They also exercise the roster's return to the chart, high chart contrast, the Help dialog and its return focus, and lobby re-entry. The Play case covers both seats, a finished room and read-only replay. Chrome's accessibility tree, scoped axe scans, keyboard events and emulated taps supply different evidence.

## Physical device and screen reader

Run on an isolated Midway test pilot reachable by the test device. Use separate host and guest profiles. Keep a private record of the browser and OS versions, screen reader and voices, viewport and zoom, selected language, input method, actual focus or spoken output, and outcome. Record unavailable configurations as pending. Do not copy invitation links, account details or room data into the record.

1. On a desktop with a screen reader, follow Play to Midway. Set each language from the lobby. Read the title, mode, side, speed and create action. Check that the selected language persists on entry and that the reader uses the appropriate pronunciation where a voice is installed. Include Spanish, English, German, Simplified Chinese and Brazilian Portuguese.
2. With Tab and Shift+Tab, inspect the Units roster. Expand and collapse a base, select an aircraft, read its name, count and status, and activate Back to map. Check the focus indicator and the spoken selection and expansion states. Wait for a few polls to detect repeated or interrupted announcements. Repeat for a damaged or unavailable unit when the test room has one.
3. Use heading navigation in Help, read the chart navigation instructions and close with Escape. Check focus returns to Help. At native browser zoom, repeat roster navigation and operate chart zoom, pan and contrast. Confirm that selection and critical states can be distinguished without relying solely on color.
4. On a physical phone, first repeat the route by tapping directly, including roster expansion, Back to map, chart zoom and pan buttons, contrast and closing Help. Check accidental activation, readability and clipping in portrait and landscape. Repeat with VoiceOver or TalkBack gestures. Record the gesture and the actual announcement separately.
5. In a finished test room, review the result, enter replay, change perspective or position, return to the result and re-enter from the lobby. Check that the reader follows the focus and announces the timeline value, that the return actions are reachable, and that replay offers inspection controls. Repeat from the other seat.

The P03 route starts from the default deployment. Manual ship repositioning, coordinate-based orders and the right-drag distance ruler need separate keyboard and touch evaluation. Screen reader speech and physical touch remain open until exercised on the device.
