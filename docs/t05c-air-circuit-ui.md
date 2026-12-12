# T05C Glider Circuit browser fixture

The fixture runs the fictional Luna and Sol beacon circuit as a local pass-and-play exercise. It loads the T05A content through T05B’s `loadCircuit` and uses `engine.project` for the active perspective, `engine.act` for orders, and the T03 room format for recovery. A finished circuit uses the opening pilot’s perspective. T05B gives both pilots the same accepted flight log and positions and exposes no orders after the finish.

The browser renders the route, scorer, selection, orders, flight log, and result according to the projected modules. When there is no sidebar content, the map takes the full workspace. Gliders at the same station keep separate, named markers and share the station’s connector. Zoom changes the view of the diagram while keeping each marker bound to its projected station. Selecting the waiting glider lets players inspect its progress. The server hands control to the active glider and checks the submitted order against the adapter. The browser sends the selected order object back as projected.

## Run locally

From Core, use Node 24. The server binds to `127.0.0.1` and prints its URL. Port `0` lets the OS allocate an available port. Use the printed numeric address in the browser.

```powershell
node tests/t05c-run.cjs 0 ../circuit-saves
```

Each browser profile or private context receives its own session. Tabs in the same profile share the cookie, and an outdated tab refreshes if it tries to issue an order against an earlier revision. A reload resumes the session. To verify process recovery, play Luna’s first advance and Sol’s first circle, stop the process, and rerun the same command with the printed port in place of `0`. Keep the same save directory and browser context. Reload to resume at round two with Luna ahead 1–0. Then advance Luna to Arch and Sol to Cloud for a 2–1 victory. Restart from the confirmation dialog, and fly a circle on every turn for a 0–0 draw.

The save directory belongs to one test process at a time. If omitted, the launcher creates a temporary directory and prints its path. Keep it outside the checkout. The fixture uses V8 files and T03’s version and definition checks. An incompatible save fails to open and is kept for inspection. The browser cookie is for local session selection. The fixture sits outside accounts, public scenario selection, and production routes.

## Browser checks

Install the test tools outside the checkout. The Playwright install command can be skipped if `CHROME_BIN` points to a compatible Chrome executable.

```powershell
npm install --prefix ../t05c-tools --no-save playwright@1.62.1 axe-core@4.11.1
node ../t05c-tools/node_modules/playwright/cli.js install chromium
$env:NODE_PATH = (Resolve-Path ../t05c-tools/node_modules).Path
$env:T05C_OUTPUT = Join-Path (Resolve-Path ../../..) 'output/T05C'
node --test tests/t05c-browser.cjs
```

Set `T05C_OUTPUT` to any writable directory for the six PNGs, or leave it unset to run without captures. The path above assumes the task checkout sits at `tmp/T05C/Core` under the project root. Each case starts the launcher on a newly assigned loopback port and uses temporary saves. Core and the T05A fixture supply all content. Browser checks cover desktop keyboard play and focus, mobile Chromium touch and zoom, two sessions across a process restart, rejected and stale orders, modal cancellation and reset, and English, Spanish, German, Simplified Chinese, and Portuguese at 320 CSS pixels. axe-core scans the opening, result, and confirmation states. The capability probe starts from a real projection and removes the sidebar capabilities in the test response to check that the map fills the available width.

The checks cover Chromium with an emulated phone profile. Physical devices, other browser engines, and a manual screen reader pass remain for follow-up if the experimental interface is adopted.
