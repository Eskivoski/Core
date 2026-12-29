# Midway board retirement

M07-27 · [Coordination issue 29](https://github.com/Eskivoski/Coordination/issues/29) · Private technical rehearsal

## Inventory

| Former consumer | Current owner and check |
| --- | --- |
| Root HTML, inline CSS, toolbar, canvas painters, previews, stack picker, dialogs and event bindings in `interface/web/{index.html,game.js,interface.js}` | Removed. [Board assembly](../../server/midway-board.cjs) composes one HTML document with one live module, [session.js](../../interface/web/v07/session.js). The detached [review](../../interface/web/v07/review.js) uses the same board without a session or engine. |
| Local board toggle and generated unit art script, including room aliases | Removed. Only the exact [web inventory](../../scripts/midway-runtime-files.json) ships. Both templates are internal. [Retirement checks](../../tests/midway-v07-retirement.cjs) compare files, imports, generated configuration, DOM and requests, and inspect registered event handlers. |
| Old chart, counter, deployment and interaction tests including B08, G02/G03, T06F, P03, R02 and the former L04 browser | [Board](../../tests/midway-v07-board.cjs), [chart](../../tests/midway-v07-chart.cjs), [stacks](../../tests/midway-v07-stacks.cjs), [cards](../../tests/midway-v07-cards.cjs), [orders](../../tests/midway-v07-orders.cjs), [reports](../../tests/midway-v07-reports.cjs), [quality](../../tests/midway-v07-quality.cjs), [sessions](../../tests/midway-v07-sessions.cjs) and [L05](../../tests/l05-web-pvp.cjs) exercise their replacements. T06G retains its independent formation lab. P01/P02 retain seat, restart, targeting and time-scoped replay checks. |
| Shared session and data consumers | Keep the favicon, localized session strings, engine preview and room transport. Keep validated chart metadata, profiles, silhouettes and inset inputs in Library for the content inventory and readers. No inset image is injected into the client. Historical evidence and pinned source exports remain at their original revisions. |

The approved v.08 colors and the v.07 media manifest stay in Library. The web service requires explicit reference media opt-in and a loopback listener and origin. With media off it exposes no playable fallback. Never publish this package or place it behind an external proxy. The Midway room definition remains E01 4/3. Archived readers bind to the saved definition. The 6/5 candidate remains offline and Edition 2 drafts remain references. No account, room, history or save migration is needed.

## Rehearse privately

Use Node 24, Playwright, Chrome and OpenSSL 3 with local test accounts. Set `NODE_PATH`, `CHROME_BIN` and `OPENSSL_BIN` as in [L05](../l05-web-pvp.md). Set `LIBRARY_DIR` to an independent raw export of the reviewed Library units and scenarios, `WEBSITE_DIR` and `COORDINATION_DIR` to their checkouts. Use the pinned [reader fixtures](../midway-room-versions.md). Keep all scratch paths outside Git.

```powershell
$env:L05_DEFINITION_SHA256 = "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279"
node --test --test-concurrency=1 tests/midway-archive-readers.cjs
node --test --test-concurrency=1 tests/midway-session-renewal.test.cjs tests/scenario-website.cjs tests/p02-browser.cjs
node --test --test-concurrency=1 tests/h03-rooms.cjs tests/t05h-circuit-pilot.test.cjs tests/b09-map-projection.cjs
```

Export with [V05](../v05-pilot-release.md), build and verify with [L03](../l03-midway-release.md). Set the paths and digest below to that verified package. The accelerated clock applies only to the disposable L05 process after restart.

```powershell
$env:MIDWAY_RUNTIME_DIR = $env:M07_ASSET_RUNTIME = $runtime
$env:MIDWAY_RUNTIME_SHA256 = $runtimeHash
$env:M07_CHECK_ASSETS = $env:L05_FAST = $env:L05_V17 = "1"
$env:MIDWAY_REMOTE_ORGANIZATION = $env:MIDWAY_REMOTE_GROUPING = "1"
node --test --test-concurrency=1 tests/midway-v07-assets.test.cjs tests/midway-v07-retirement.cjs tests/l05-web-pvp.cjs
```

## Rollback

Keep the previous verified package, its external tool revision and digests, its matching Website and Library, and a consistent private store backup together. Test recovery on an isolated copy. If the inventory, controller, seat projection, clock, saves or replay differ, stop the rehearsal and preserve the failed copy. Verify the prior package with its own tools, restore its corresponding store to a separate path and check both seats, saved identity, consent and replay before any authorized switch. Preserve later writes separately for reconciliation. Never overwrite live saves, combine package trees or toggle a second client. Release rehearsal and deployment require separate review.
