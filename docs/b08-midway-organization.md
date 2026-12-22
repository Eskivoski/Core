# Organizing Midway counters

In a local Midway room enabled by T06H, select a single eligible flight in
Units or on the chart. Choose **Organize unit** in Orders. Pick the action,
destination and quantity where offered. **Review order** shows the source
and the proposed movement. Edit, close with Escape, or confirm once.
Keyboard users can use Tab, arrow keys and Enter throughout.

The command uses the existing Midway order envelope, room revision, view
header and retry identity. The editor reads only the current seat's
`game.organization.units`, flights and bases. A changed revision, epoch,
phase, selected counter or set of choices invalidates the review. Clock
ticks alone do not. HTTP 409 refreshes the normal room view and requires
a new review. A rejected request never changes local counters.

Split selects the new child when identifiable in the response. Reunion
selects the surviving lower-numbered part. The tab remembers one live flight ID
per scenario, room and side when session storage is available. Reopening
requires a matching friendly flight in the new view. Orders are never
restored. A transfer request keeps the effective assignment on the face
until Core changes it. Origin remains in the details.

At counter scales, selecting a parked part can show its siblings at their
actual bases. Existing collision checks can omit a face when space runs
out. The Units list remains available at every scale. The chart never
groups units by proximity, designation or zoom. Replay uses its own frame
and offers no orders.

## Verification

Use Node 24, Playwright, Chrome via `CHROME_BIN` and Library M04 via
`LIBRARY_DIR`. Set `B08_OUTPUT` to an external directory for screenshots
and the contract measurements.

- `node --test tests/b08-browser.cjs` runs on the standalone branch. It
  opens Core with local test accounts, then supplies scripted state, order
  responses and replay using T06F data and its canvas observer. This covers
  five locales, two emulated touch widths, desktop keyboard use, empty
  offers, invalid quantities, stale reviews, conflicts, rejection, delayed
  confirmation, selection, zoom, contrast, parked counters and replay.
- `node --test tests/b08-pilot.cjs` requires Core with T06H. It starts
  the local pilot with disposable storage and simulated authentication.
  The unmodified browser client sends all four commands to Core. For
  transfer completion and end of play, the test stops the HTTP server,
  advances its save using the engine and server capture functions, and
  restarts the server. No game responses are intercepted or synthesized.
- Run `tests/t07-browser.cjs` separately on the combined pilot to cover
  Website navigation, the opposing seat and reunion after a restart.

These tests do not establish physical device behavior, manual screen
reader usability, historical grouping rules or reorganization costs.
