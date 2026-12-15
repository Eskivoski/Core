# C01 · Scenario capabilities in the private editor

Generate the [E11 editor](e11-scenario-editor.md) with Node 24 and open
the HTML locally. Choose a new file in an existing private directory.
The editor shows both sides and must stay outside any served site.

```sh
node scripts/scenario-editor.cjs ../Library midway-1942 ../design/midway.html
node scripts/scenario-editor.cjs ../Library battle-of-britain-1940 ../design/air.html
```

**Capabilities** links to a read-only summary of the source. Follow the
short SHA-256 link to compare the complete digest with a verified revision.
Expand a mode, then a function, to see what the room still checks and
which deployed instances support it. Each count refers to distinct groups
or ships. A group can support several functions. The quantity after × is
its aircraft strength in that mode.

- Midway combines AI and PvP only when both use the same full roster and
  the scenario allows both. The demo has its own ships, groups, strengths
  and duration. The transfer list checks the starting positions. Orders
  in play still depend on the current positions, facilities and flight state.
  [Experimental organization](t06h-midway-organization.md) lists candidates
  for an explicitly enabled local room. The room decides whether a human
  seat may issue any particular order.
- In the local air pilot each deployed type must support committing to a
  sector. The summary includes both sides, even though only one can act at
  a time. The same layout uses the full width for the single local mode.

Editing and resetting leave the summary unchanged. Download the proposal
and use [E15](create-design-copy.md) to create a verified copy. Generate a
new page from it. [E16](e16-prepare-playtest.md) also prepares a verified
`Library/` under a fresh destination and records the digest in `receipt.json`.

```sh
node scripts/create-design-copy.cjs ../Library ../design/midway-1942-proposal.json ../design/revised
node scripts/scenario-editor.cjs ../design/revised midway-1942 ../design/revised.html
```

## Reusing the reader

Pass `readCapabilities` a resolved catalog context, or the same scenario
and simulation returned by the selected adapter. Use the existing pilot
options for the caller. The reader neither selects pilots nor opens files.

```js
const { readCapabilities } = require("./server/scenario-capabilities.cjs");
const report = readCapabilities(catalog.main.current);
```

The private report has `ruleset`, `rulesVersion` and `variants`. Each variant
has a `kind`, the enabled `modes`, and two maps of feature names to nonempty
lists of instance IDs, `features` and `experimental`. The editor joins those
IDs with its existing groups and bases at generation time. The report stays
outside the panel JSON, proposals, player views, saves and definition hash.

The reader supports the two E11 rulesets. Midway uses the engine's full
and demo initial states, resolved type coefficients, order predicates
and the organization adapter's entry filter. Sector play uses the roster
already validated by its adapter. A missing required capability or invalid
mode fails simulation creation before rendering. Display layers, counter
colors, unrelated type flags and unused catalog entries grant no actions.
This inventory cannot predict contacts, readiness, seat access or future
orders. Never expose it as a player permissions API.

## Verification

Run from Core against Library `6ab9810c555171619bfdcbc914edb0526456d0c6`.
Set `LIBRARY_DIR` to that directory. If set, `M04_LIBRARY_DIR` and
`E11_LIBRARY_DIR` should point there too. Expose Playwright and axe-core
via `NODE_PATH` and set `CHROME_BIN` to Chrome. Use a private temporary
directory outside Core and Library. Optionally set `C01_OUTPUT` to an
existing empty private directory for HTML, screenshots, downloads and receipts.

```sh
node --test --test-concurrency=1 tests/c01-scenario-capabilities.test.cjs tests/c01-editor-browser.cjs
```

The browser test uses the real composition and objectives panels, checks
keyboard, pointer, emulated touch, mobile zoom and axe at 320, 390 and
1440 CSS pixels, and downloads three v2 files for each family. E15 and
E16 each process the exact files. Reducing one fighter group to a single
aircraft in the demo removes just its demo organization candidacy. Adding
a trial group brings it into the air summary. Both changes appear only
after generating a new editor from the verified copy.
