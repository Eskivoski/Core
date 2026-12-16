# P02 · Midway perspectives, contacts and reports

Run from Core with Node 24, a local Midway Library, Playwright on the
Node module path and Chrome. No Website, payment settings or real accounts
are needed. The test starts Core on loopback with two disposable sessions.
Set `P02_OUTPUT` to an external directory to keep panel screenshots.

```sh
LIBRARY_DIR=/absolute/path/to/Library \
CHROME_BIN=/absolute/path/to/chrome \
NODE_PATH=/absolute/path/to/node_modules \
P02_OUTPUT=/absolute/path/to/evidence \
node --test tests/p02-browser.cjs
```

## How to read the test

[The fixture](../tests/p02-room.cjs) starts a standard PvP room and stops
the writer. It sets a seed, two carrier tracks and four airborne groups
in the disposable opening state, then recaptures minute zero. These are
test conditions. No opening orders or historical deployment are implied.
Core generates every sighting, assessment, event, loss and result. The
test advances the stopped save with the real engine, minute samples and
writer, then restarts the server for each observation.

[The browser test](../tests/p02-browser.cjs) loads the unmodified served
client in independent contexts. It checks each seat's HTTP state against
the controls and compares replay reports with earlier live responses.
No responses are intercepted. The test fails on browser writes. The
fixture separately tries an opposing course, a raw target ID and a contact
key borrowed from the other seat. All must be rejected. It also toggles a
resume vote to exercise a real poll while time stands still.

| Simulated minutes | What to check in both seats |
| --- | --- |
| 0 | **Contacts** remains available. The list is empty in all five languages. The public Midway landmark is separately selectable. Open the guide and inspect both aircraft models. |
| 1 and 3 | A visual naval contact starts unidentified. Its ship name and damage assessment appear only after identification. Locate the urgent report, try all four filters, then dismiss it. A new room revision must leave it dismissed in that view. |
| 6 | The ships have separated. Inspect the last position and assessment from minute 3.5. The note action uses the last sighting. The only Avenger and D4Y1-C groups have been lost out of view. Each seat retains its own report, loss and reference. The alert can no longer locate a flying unit. Reload and compare the log. |
| 12.25 and 12.5 | The alert from minute 0.25 is visible through the inclusive 12-minute window and gone on the next step. Dismissal is local to the current page. |
| 34 and 55 | The expired naval record still has the old position. Only the US side has the anonymous radar observation. Later observations update damage and position. Try the results and losses filters with a new urgent report. |
| End and rewind | Both seats can review the finished game. Change perspectives, rewind over the observations and losses, check the full view and return to the result. Inspecting the history must leave orders unavailable. |

## Visibility boundaries

- **I8, A07 and A11.** During play, the server supplies friendly units,
  the public island, the seat's contacts and its own event window. A lost
  track can retain prior evidence. A contact is not a live enemy unit.
  Use the last observed position and assessment time when checking it.
- **I9 and A10.** The existing public guide includes aircraft data and
  named ship silhouettes for both sides. A matching name there does not
  confirm a deployment, position, condition or survival. Compare the same
  list and model details before and after the losses. The editor's C01
  capability report stays private.
- **A15.** Before the result, replay requests return HTTP 403. After the
  result both participants can obtain the complete history, including
  both sides' losses and the full view. Side views filter this authorized
  history for the selected time. The full view has no Contacts tab.
  Replay buttons use local keys so an unidentified contact does not carry
  its deployment ID in the side panel. Rewinding from an identified ship
  to its anonymous sighting must also clear the inspection marker.

The existing [map test](../tests/midway-map-layout.test.cjs) covers dense
markers, map hit testing and the Japanese replay landmark. P02 focuses on
the information panels at 320, 390 and 1440 CSS pixels with keyboard,
pointer, emulated touch, chart zoom and contrast. The desktop check also
uses 2× visual viewport scaling via Chrome DevTools. Physical devices,
native browser zoom shortcuts, screen readers and production environments
are outside this run.
