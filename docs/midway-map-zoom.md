# Midway map zoom and deadlines

The map uses the same continuous camera in play and replay. Zoom changes the drawing only. The server projection supplies the designation, current assignment, formation, part numbers, colors and silhouette. A contact keeps its existing sighting symbol at every scale.

| Zoom | Map presentation | Minimum face size in CSS pixels |
| --- | --- | --- |
| Below 3× | Icons, including the selected unit | — |
| From 3× up to the detail threshold | Board counters | 68 × 62 |
| From 6× on canvases at least 600 px wide | Detailed counters | 112 × 108 |
| From 7× on narrower canvases | Detailed counters | 104 × 100 |

The canvas width accounts for the space taken by the surrounding panels. At 6.01× the dense play fixture on a 304 px canvas retained 20 full markers with compact counters, compared with 18 when detail was forced. A 697 px canvas could already fit three detailed counters and two compact ones in that scene. With the existing 1.35× buttons, the sixth increase reaches desktop detail and the seventh reaches narrow detail.

The map measures each line before placement, including the gap between designation and part on the same baseline. The face can widen for translations. The hit rectangle includes the rim and the neutral 3 px relief. Edge candidates slide along the margin and undergo the same collision checks as other placements. The true chart point remains the guide anchor. Selection and engagement take priority, followed by deadlines and labels.

When space runs out, ordinary units fall back to compact counters, icons with or without captions, then points. The fixed island remains in place. A selected ground operation can show a timed counter at its base. If the timed counter cannot fit, the island or base remains and the flight does not get an airborne symbol. Unit buttons and the selection title include localized remaining time in their accessible counter labels, independent of map space.

## Clock and perspective

Use only the active view's time and a finite future deadline from the same view. The face shows minutes and seconds rounded up to the next second. A paused room stops changing, and scrubbing replay uses the recorded frame even if live play ended much later.

| Projected field | Meaning | Conditions |
| --- | --- | --- |
| `disabledUntil` | Deck or runway reopening | Surviving facility with a temporary closure. Enemy Midway never receives a counter in the Japanese view. |
| `until` during service | Service completion | The base still exists and service is not suspended. |
| `until` during launch | Scheduled departure, including a runway queue | The departure facility is operational. |
| `firstLaunchAt` | Initial availability | A ready flight with zero sorties and a recorded availability time. Normal replay frames omit these fields. |

An airborne flight has no return countdown. A previous launch deadline, fuel, speed, route length, engagement flag or contact age cannot supply one. A new snapshot can revise a deadline. An expired or missing deadline removes the clock line.

## Reproduction

Use Node 24, Playwright and a local Chrome executable. Set `LIBRARY_DIR` to a complete Midway Library checkout, `CHROME_BIN` to Chrome and `NODE_PATH` if needed. Set `B03_OUTPUT` to a separate absolute directory for each Library revision to save map screenshots and `zoom.json`. Set `B02_OUTPUT` for the dense scene. Run from Core.

```sh
node --test tests/midway-map-layout.test.cjs tests/midway-map-zoom.test.cjs
```

The tests use isolated local rooms and synthetic saves, including a diversion, a timed closure and an old launch deadline on an airborne flight. The zoom test probes canvas drawing and hit rectangles at 320, 390 and 1440 px, at 2.99× and 3.01×, and 0.01× either side of the applicable detail threshold. It also checks live pause and resume, replay navigation, side changes, blocked operations, localized text and keyboard focus. Without `CHROME_BIN` the browser tests are skipped.

Mobile input and screen sizes are emulated. Glyph and collision checks cover the sampled views. Guide lines can cross and map grid coordinates may be obscured. Physical phones, screen reader speech and other browser engines still require separate testing.
