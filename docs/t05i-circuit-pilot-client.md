# T05I glider circuit pilot client

`interface/circuit/index.html` serves the entry and room screens for the
fictional `t05a-circuit` pilot. The server substitutes
`{{CIRCUIT_BASE_PATH}}` with the circuit path without its trailing slash and
serves the flat file allowlist in `interface/circuit/assets.json`. The client
uses only local assets. The account base is the parent of the circuit base,
as defined by the Core catalog's single-segment launch routes.

Play establishes the account session. The client checks access on the
circuit route and loads saved circuits from the account base
(`GET /api/partidas`). Creation and room requests use the circuit base and
`?scenarioId=t05a-circuit`. The client keeps the server's
`X-Midway-View` tag in memory and sends `X-Midway: 1`. Within the Website
Play iframe, creation and room links update the parent `#play=` bookmark.
Website resolves that bookmark against its authorized list. Direct circuit
pages use the same validated room path through normal browser navigation.

Players can inspect either glider. The card for the signed-in seat shows
the server's enabled orders for that seat when it is active. The client
polls the visible room every two seconds after each response, including
during the other seat's turn and after the result. Refresh is available
from the keyboard and on touch. Automatic changes announce a new turn
without moving focus outside the current control. A submitted order moves
focus to the resulting turn or result. Selection, map zoom and horizontal
scroll survive in-place updates. The language selector shares Core's
`midway-language` preference for English, Spanish, German, Simplified
Chinese and Portuguese.

One write can be active per page. A conflict triggers a fresh GET before
the player can send another order. A lost write response triggers reads
only. Retired controls, superseded requests and responses for another
room cannot update the current view. An access error, failed check, hidden
page, or navigation away removes the current projection and controls.
Session changes require reopening the page with the current account.
The speed of revocation detection in a visible page depends on the next
request and its latency. Saved games, permissions and rule validation
remain server-owned.

## Browser checks

Set `LIBRARY_DIR` to an available Midway Library such as M04, set
`CHROME_BIN` to the local Chrome executable, and make Playwright and
axe-core available on `NODE_PATH`. The contract double listens on an
ephemeral loopback port and uses the real air-navigation projection, room
lifecycle and saved data. The Website frame, account session and HTTP
handlers are simulated.

```text
node --test --test-concurrency=1 tests/t05i-browser.cjs
```

Set `T05I_OUTPUT` to a directory outside the checkout to save the 1440,
390 and 320 px captures. The suite covers keyboard and emulated touch,
the complete match from both seats, saved room reentry, session binding,
revocation, lifecycle restart, rejected revisions, and late responses.
It checks touch target size, viewport overflow and sample views with
axe-core. Physical touch devices, other browser engines and manual
screen-reader use are outside this run.

For joint validation, combine the published T05H server with
`interface/circuit/`, stage the T04C Website with
`node scripts/stage-family-pilot.cjs NEW_DIRECTORY`, and serve the staged
copy with Core at `/pilot/web/`. Use the T05H local catalog, disposable
saves, fake T04B authentication and the two individually granted pilot
accounts. From Play create a circuit, open it as the second seat from My
Games, play both turns and confirm the parent bookmark. Restart Core with
the same account material and saves, reload the bookmark, then withdraw
one account's circuit grant and confirm the affected room view clears.
