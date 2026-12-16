# Inspecting Midway unit parts

In a [T06H organization room](t06h-midway-organization.md), split a Yorktown
VF-3 during setup. Select a single part and open **Unit parts** in the unit
panel with Enter, Space or a tap. The summary shows current and initial
aircraft across the displayed parts. Each row gives the counter fraction,
current and initial strength, historical origin and effective base. The
selected instance has a text marker and `aria-current`. A lost part remains
in the list while Core still projects it. A retired part disappears.

Try redistributing one aircraft and requesting Midway for just one part
after play starts. Inspect both parts from either selection. Yorktown stays
effective until Core reports the new assignment. The requested destination
appears separately while present. Move the other part, wait for both to be
ready and reunite them. The surviving counter keeps its origin and current
base. The list disappears when the unit no longer has multiple parts.
The [order review](r01-organization-review.md) remains separate.

The list uses the fleet roster for the current perspective and instant.
It matches the side and deployment entry, checks each counter against its
flight instance and reads numbering directly from Core. The second VF-3
is a separate entry. Automatic diversions stay outside the split. No order
offers, past selections or future replay samples supply missing rows.
In a finished game, step across the split, transfer request, landing and
reunion in both directions. Check the perspective selector too.

## Reproduce

Use Node 24, Playwright, Chrome via `CHROME_BIN` and an absolute
`LIBRARY_DIR` pointing to Library with Midway and its chart. If set,
`M04_LIBRARY_DIR` should point to the same directory. To collect screenshots
and an axe-core scan of the open list, make axe-core resolvable and set
`R02_OUTPUT` to an external directory.

```sh
node --test --test-concurrency=2 tests/r02-unit-parts.cjs tests/b08-browser.cjs tests/b08-pilot.cjs tests/t06h-midway-organization.test.cjs
git diff --check
```

R02 uses disposable loopback rooms and sends orders from the test driver.
The browser only inspects the room. It checks keyboard and pointer access
at 1440 px, emulated touch at 320 and 390 px, five languages, map contrast
and map zoom. It compares replay rows with earlier live views, including
different frames at the same time. As in T06H, the listener stops for
accelerated engine ticks and restarts for recovery. A controlled fuel
depletion after launch triggers the engine's loss handling. The test
does not intercept room responses.

For manual review, repeat at 200% browser zoom with a narrow panel. Verify
that text wraps, the list scrolls into view and focus remains visible.
Check the disclosure, list, selected part and aircraft counts with a screen
reader and on a physical phone.
