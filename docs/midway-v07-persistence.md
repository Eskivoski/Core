# Midway v.07 checkpoints and battle review

The replacement board and viewer run on the private loopback host. Creation still uses the installed catalog. See [room versions](midway-room-versions.md) for the existing readers and the separate recovery procedure for historical 5/4 files. The 6/5 reader used in these experiments exists only in test processes.

## Save and resume

**Save game** asks the server to write the current room. **Load game** lists the player's other saved rooms, with a confirmation before leaving the current one. Reopening a room always uses its latest authoritative state. There is no rewind, file upload or local simulation. **Save game** on the result screen uses the same checkpoint operation. The service already captures and persists the terminal tick even if the user never clicks it.

The shell sends `POST checkpoint` under the bound room API. The request names the room, scenario, side, epoch, order revision and private chart revision. Its only editable content is the chart.

- The regular account, seat, session, control and same-origin checks apply. The local host requires the exact identity, a current revision and no outstanding disconnect consent. Reject unknown keys, foreign bases and malformed chart entries. The request cannot carry state, history, a definition, orders, results or clock changes.
- A chart contains the seat's own base IDs in display order and up to 64 notes. Each note has a unique positive number, a location inside the map, a game minute no later than the room clock and up to 1,000 characters of text. The existing 16 KiB HTTP limit applies to the whole request. Editing remains local. Save explicitly before leaving. Confirming **Save and switch** also saves a changed chart before switching. An unfinished editor draft is not a note.
- The writer stages the seat change with the room in a temporary binary and replaces the file before acknowledging the time and new chart revision. A failed write leaves the previous chart and room intact. A stale revision cannot overwrite a later save. After an uncertain response reopen the room to check the stored chart. The operation has no effect on the order sequence, votes, RNG or simulation clock.
- The optional chart and its revision stay on the seat, outside the engine state and frame history. Only that seat receives them. A poll cannot overwrite local changes. Existing saves without these fields retain their original format. Invalid private data fails recovery before attaching the generator. The existing [room format](../server/room-format.cjs) still selects by complete saved identity and the Midway reader validates the contents. No conversion of distances, fuel, capacity or historical samples.

Room writes retain the engine's next random state, object references within engagements, routes, service and launch times, observation clocks, confusion allowance, AI preparation, reports, audit, chat and committed plans. The server reattaches the RNG. Real-time presence, the clock accumulator and control leases are re-established on startup. Downtime contributes no game ticks.

A solo decision stops at its deadline. Waiting extends from the decision time by five game minutes. PvP instead applies the stored private policy once at the game deadline. A separate absence beyond the 12-second real-time grace period interrupts the room. Restoring a playing PvP room also requires both votes. No remaining decision time elapses until both players resume. See the [planner](midway-board-actions.md#v07-orders).

## End and sample cadence

- Each step advances 0.25 game minutes from 04:30. The full scenario ends at 420 minutes, the service demo at 360. Destroying all Japanese carriers gives the US an immediate victory. Destroying all US carriers and the airfield gives Japan an immediate victory. Simultaneous objectives draw. Otherwise the engine compares scores, with a draw for a gap below five. The board displays the returned winner and points.
- Capture at start, every whole game minute and the terminal step, including an early non-integer end. An organized room can add samples for setup, roster, assignment or task force changes, including repeated times. Explicit checkpoints add no frame. A standard full-length room normally has 421 frames. The standalone v.07 writer captures each quarter minute, normally 1,681 frames.
- The viewer uses frame indices, including repeated times. Choose a 4, 8, 16 or 32 minute playback duration, play, pause, scrub or inspect final positions. The displayed clock uses the selected sample. Reports are filtered through its game time. Switching sides clears selection and uses only that perspective's roster, contacts, assessments and reports. The joint view shows both forces. Return to results to close the viewer. No alarm, chat, targeting or command port is active there.

## Replay interchange

The session checks the completed phase before requesting `GET repeticion`. The server independently checks access and returns 403 before end. The transport binds the entire identity. The shell checks the terminal time and creates a display recording for the viewer or download. It omits room and account identifiers, credentials, private charts, chat, simulation state, audit and hidden observation clocks. It substitutes recording-local contact handles. A completed recording contains **both sides**. CPU and human orders remain in the private room audit for deterministic comparisons.

In 6/5 each airborne sample can carry a boolean `returning`. A bomber may still have `kind: "attack"` on its way home. Combat takes priority on the card. Otherwise the card shows **Returning** when every airborne element is returning and a mission only when all elements explicitly report `false` and agree on the mission. Mixed or missing evidence gives **Airborne**, including older 6/5 and standalone v.07 samples. The field is optional so a restored room can keep its existing history and append new samples without changing file versions. E01 and earlier captures are unchanged.

| Input | Read-only behavior |
| --- | --- |
| `Midway-room-replay`, version 1 | Header carries scenario, definition, save and history versions, human side, result and terminal time. Supports scenario/rules 1/1, 2/1, 3/2, 4/3 and isolated 6/5 with matching 1/1 or 2/2 save/history. Map dimensions follow that family. |
| Standalone `Midway-Dec-24-12-v01`, version 1 | The replay written by the pinned v.07 page. Read the 385 × 280 NM frame sequence, reports and result. Ignore the standalone audit. Use the recorded group heading when the launch sample omits an individual one. |
| Prototype `-save`, binary room, 5/4 draft, unknown or malformed recording | Reject without replacing the displayed recording. No resume, conversion or upload. |

Open the local viewer in a separate tab. Load the private page and its assets before going offline. It has no room transport, account script, simulation or opener. File parsing stays in the browser. The embedded viewer accepts only the enclosing same-origin window's completed recording. The reader limits files to 64 MiB, 4,096 frames and 50,000 reports, checks every frame and rejects invalid identities, times, positions, units or reports before display. Validation cannot authenticate a file or prove the score. The definition digest is informational offline. It never grants access to a room.

## Verification

Run [binary and simulation tests](../tests/midway-v07-persistence.test.cjs) with the matching Library. The [browser and server suite](../tests/midway-v07-persistence.cjs) also needs the pinned Coordination object, its laboratory clock, the private single-scenario Library export, Playwright and Chrome. [Archived readers](../tests/midway-archive-readers.cjs) exercise the export against recovered final rooms. [Installed session checks](../tests/midway-v07-sessions.cjs) switch between 3/2 and 4/3 over local HTTPS. See [M07-24](https://github.com/Eskivoski/Coordination/issues/26) for the combined run.
