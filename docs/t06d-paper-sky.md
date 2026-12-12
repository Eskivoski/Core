# T06D · Paper Sky in the browser

Use this two-seat exercise to try deliberate splits, reassignment, reorganization and reunion in the fictional [Paper Sky deployment](../tests/fixtures/t06a/scenario.json). The board is a roster. Its layout has no spatial meaning. It has no connection to Play, accounts, the scenario catalog, Midway or the active game server.

## Start a local exercise

Run from the Core root with Node 24, including its built-in SQLite module. The launcher needs no packages.

```powershell
node tests/t06d-run.cjs 0 ../paper-sky-room
```

The [launcher](../tests/t06d-run.cjs) binds to `127.0.0.1` on an OS-assigned port and prints two private links and the save directory. Open Ada and Bea in separate tabs. Keep the links private. Each link grants control of one seat. The page removes the fragment and keeps that key in tab session storage. Reload in the same tab to resume. The interface offers English and Spanish.

Use one server at a time per directory. Supply an empty directory outside the checkout for a new exercise, or omit the directory for a fresh temporary one. To restart, stop the process and rerun the command with the same directory. Reopen the links printed for the new port. To test a retry in the original tab, substitute the previous port for `0` and reload that tab. Keep the entire directory together. It contains the private launcher grants in `exercise.json` and the T06C SQLite checkpoint. Both are disposable test data.

## Walk through Ada's orders

1. Choose **Iris** with entry `iris`. The other Iris has a separate entry, `irisd1`. Change the zoom, then select **Split**, check D, E and F and press **Submit order**. Only confirmation produces the two fractions. Inspect the new part under **Unit identity**.
2. With **Iris 2/2** selected, choose **Reassign** to Harbour. The adapter deliberately rejects the second admitted order on each seat. Orchard remains visible while pending and after rejection. Submit a new reassignment. Only its confirmation changes the lower label to Harbour. Origin remains Orchard.
3. Reassign **Iris 1/2** to Harbour as well. Choose **Reorganize**, pick **Iris 2/2** as recipient and transfer C. Select **Iris 1/2** again and **Merge** into **Iris 2/2**. The surviving instance retains its ID, entry, parent, origin and six elements. Its fraction disappears.
4. Choose **Replay**. Step back to frame 3 of 6 to see the two assignments. The earlier frame has both parts at Orchard. **Go live** reloads the latest projection. Bea sees only Fern. Splitting Fern adds no frame to Ada's replay.
5. For a partial reunion, split a part again and merge the second part into the third. The third instance becomes 2/2 with its original ID. The browser uses full references from the projection for orders.

The private adapter normally waits 2.2 seconds. Set `T06D_DELAY_MS` to an integer from 100 to 60000 for a shorter check or a longer restart window. An exact retry uses **Retry same request**. This returns the original receipt without making a new attempt. A rejection is final for that request ID.

## Authority boundary

- The [loopback server](../tests/fixtures/t06d/server.cjs) maps random link keys to private T06C grants. The browser cannot supply an actor, choose a decision or read the adapter queue. Only the listed static files are served. API requests require the seat key and orders require the matching origin.
- `GET /view` returns the seat's [T06C view](t06c-command-authority.md), its own label, replay availability and menu hints. The hints use visible counters and the seat's assignment options from Paper Sky. The browser renders these choices and assembles the requested fields. T06C validates the untrusted envelope through T06A. Invalid selections and stale revisions never reserve an order.
- `POST /orders` passes the envelope to `submit` and returns the receipt and a fresh projection. Only the private timer calls `adapter.pending` and `adapter.settle`. Restarting schedules pending tickets again. The second admission uses the seat's revision, independent of the other participant. This is a scripted outcome for the demonstration. It establishes no gameplay cost, timing rule or historical grouping policy.
- The [client](../tests/fixtures/t06d/sky.js) retains an unanswered envelope in the tab before sending. It polls the seat view while pending and resends the exact envelope to retrieve the terminal receipt. A lost response offers the same retry. A fresh tab with only the link can see the pending state and resulting counters. It lacks the original envelope to retrieve an earlier receipt.
- `GET /replay` calls T06C's authorized replay. Both demo participants receive explicit replay permission at launch. The underlying server defaults to no grants. The frame selector indexes only this participant's filtered changes. A real host would have to enforce authentication, seat revocation and end-of-game policy.

## Verify

The HTTP test needs Node alone. Browser checks use Playwright and axe-core outside the checkout. Skip the browser download if `CHROME_BIN` already points to a compatible Chrome executable.

```powershell
node --test tests/t06d-server.test.cjs
npm install --prefix ../t06d-tools --no-save playwright@1.62.1 axe-core@4.11.1
node ../t06d-tools/node_modules/playwright/cli.js install chromium
$env:NODE_PATH = (Resolve-Path ../t06d-tools/node_modules).Path
$env:T06D_OUTPUT = Join-Path (Resolve-Path ..) 'paper-sky-captures'
node --test tests/t06*.test.cjs tests/t06d-browser.cjs
```

Leave `T06D_OUTPUT` unset to skip PNGs. Keep it and the OS temporary directory outside Core. The [browser checks](../tests/t06d-browser.cjs) run the launcher on ephemeral ports with isolated saves, inspect keyboard navigation and focus, touch, accessible names, fractions and zoom, and run automated accessibility checks on live, pending, rejected and replay states. They also drop an admitted response, restart the process with a pending order, compare exact deliveries and replay, and exercise a stale tab. The [HTTP checks](../tests/t06d-server.test.cjs) cover missing and forged authority, denied replay, invalid orders and isolation.

The results apply to Chromium with desktop and emulated mobile viewports. Physical phones, manual screen reader review, other engines and long histories remain outside this exercise.
