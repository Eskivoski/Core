# H04 · Battle of Britain air client

The optional pilot mounts `interface/historical-air/index.html` at the
configured family base. H03 replaces `{{HISTORICAL_BASE_PATH}}` and serves
the flat allowlist in `assets.json`. This package does not activate the
catalog, change the normal Midway path or provide authentication.

## Reading the board

The briefing date follows [H01's proposed episode](https://github.com/Eskivoski/Library/blob/521a0d6f36713e9b3682e82d516c79b86b4d6143/scenarios/battle-of-britain-1940/README.md).
The [RAF Museum plotting table account](https://www.rafmuseum.org.uk/documents/LargePrintGuides/BoB_Guides/LPG_15_August_1940_London_web.pdf#page=5)
informs the use of movable blocks over a light geographic sheet. The
coastline, Thames, reference towns, graticule and colours of the sheet
are an original schematic reconstruction. Coast and town coordinates
are approximate. The grid uses degrees and longitude scaled at 51° N.
This is a game illustration with no claim to surveyed accuracy, a
specific wartime chart, historical sector boundaries or historical basing.
In particular, Calais is a game anchor. Scores describe the proposed game.

The chart and list use the same seat projection. A dot marks the projected
coordinate and a leader connects it to the nearest free label or counter.
At 1× the chart shows the silhouette alone. At 2× and 3× the group
designation, silhouette and assignment share a single counter face and
profile ink. The list and accessible name retain the model at every
scale. The grid and reference towns become more
detailed. Narrow overview sectors use numbers matching the list. The
roster and sector list remain available independently of panning. This
layout targets H01's two sectors and one group per seat. Test denser
definitions before expanding the pilot.

Choose a group and then a sector on either surface. Only a combination
present in `game.actions` enables confirmation. Keyboard users can Tab
through the controls, activate them with Enter or Space and use arrows
in the enlarged chart. High contrast changes the sheet and controls
while preserving Library counter colours. Silhouettes are image sources
on img elements. The selection mark, text summary and live announcements
supplement colour. English, Spanish, German, Simplified Chinese and
Brazilian Portuguese use the shared `midway-language` preference.

## Session and data handling

The client follows the T05I session and polling pattern. Each family
page and API request carries the scenario query. The account-level
games list is filtered by scenario, rules version, mode and side.
From Website, creating a game changes the parent Play bookmark and
My games returns to `#my-games`. Standalone pages return to the filtered
lobby. Every request uses the session cookie and `X-Midway: 1`. After
access, the session tag is echoed in `X-Midway-View` and held in memory.

The visible client checks the room two seconds after each response.
Revocation takes effect on the next server check. Hidden pages and failed
reads clear the projection. A single write locks the controls. Conflicts
refresh the state and a lost response leads only to reads. Changed views
clear selection. The log reads both designations from resolved rounds.
For older views the player's own roster can supply their designation.
Missing opponent labels use a localized neutral description. Internal
IDs stay out of the log. No opponent roster is reconstructed.

## Reproduction

Use Node 24, Chrome via `CHROME_BIN` and Playwright and axe-core on
`NODE_PATH`. Optionally point `H04_OUTPUT` outside the checkout for PNGs.
Run on the H04 branch alone for a deterministic browser contract test.

```sh
node --test tests/h04-browser.cjs
```

For the additional HTTP match, combine H02, H03 and H04 in a disposable
Core copy. Set `LIBRARY_DIR` to H01 and `H04_JOINT=1`. Add H06 and set
`WEBSITE_DIR` to H05 for the Play traversal. Use isolated temporary folders
and the loopback fixtures' disposable accounts.

```sh
node --test --test-concurrency=1 tests/h04-browser.cjs tests/h06-browser.cjs
```

The contract case covers restricted choices, repeated clicks, 409 recovery,
lost and late responses, session denial, invalid projections, zoom, languages
and overlapping locations. The HTTP case covers keyboard, emulated touch,
restart after one choice, the full four-round draw, reentry and withdrawal.
Sampled views check tap dimensions, marker separation, page overflow and
axe-core findings. These checks do not cover manual screen reader use,
physical devices or other browser engines.
