# Release matrix and verification

M42-E01 · Master 5.7 · 23 December 2026

**Verified on 23 December 2026 at 21:04 UTC.** The [lab](https://eskivoski.infotec.cc/) runs [Core #145](https://github.com/Eskivoski/Core/pull/145) and [Library #31](https://github.com/Eskivoski/Library/pull/31). All 26 Website assets are unchanged.

The game tag `m42-e01-r20261223.1` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.7` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261223.1) | [`20757347a`](https://github.com/Eskivoski/Core/commit/20757347a33fc07edfdb6b2e6637d1f5e48f5555) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261223.1) | [`60582e339`](https://github.com/Eskivoski/Library/commit/60582e339e9ecbf6f53db4800cca9c0439932b39) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261223.1) | [`74021d668`](https://github.com/Eskivoski/Website/commit/74021d668b6d40dc02218e2cc97bd1459addc668) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.7",
  "documentationTag": "master-v5.7",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261223.1",
  "verifiedAt": "2026-12-23T21:04:40Z",
  "repositories": {
    "Core": "20757347a33fc07edfdb6b2e6637d1f5e48f5555",
    "Website": "74021d668b6d40dc02218e2cc97bd1459addc668",
    "Library": "60582e339e9ecbf6f53db4800cca9c0439932b39"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "dcc0ab9359a7ffa9b8e2112e4fa076719b18205332d34ad2ba93fdcb4031b3ec",
  "runtimeFiles": 122,
  "bundleSha256": "8a8c32ebd1223ae70e0e4ffd58316eea2fda836a9d0cb2cb40911d7cdf8e21a1",
  "humanAcceptance": "open",
  "humanRuns": {
    "demo": [
      "us pending",
      "jp pending"
    ],
    "ai": [
      "us pending",
      "jp pending"
    ],
    "pvp": [
      "two humans pending"
    ]
  },
  "automatedSoloRuns": 4,
  "matchingPvpReplayFrames": 422,
  "mapPresentation": {
    "zoomLevels": 9,
    "air": "icon",
    "naval": "icon",
    "selectionPanel": "counter",
    "groupRadiusPercent": 45
  }
}
```

## What was verified

- All 122 files matched the reviewed candidate byte for byte. Only Core’s `game.js` and Library’s `map-representation.json` changed since `m42-e01-r20261222.4`. Simulation and save formats are unchanged.
- The [icon test](../../tests/midway-map-icons.test.cjs) covered both sides, nine levels, desktop and touch emulation, member selection, TF identity, panel cards, recovery and replay. The separate counter tests explicitly enable that optional mode.
- After an automatic rollback, a comparison found only a revision increment in one save. The isolated restart and final activation preserved both saves and the profiles. Public checks matched 34 URLs, nine zoom levels and five title translations. Anonymous My Games requests returned 401.
- Local HTTPS play with simulated email and accelerated scheduling reached minute 420 with 422 matching PvP replay frames. [All four solo cases](MODES.md) passed. Two timeouts and a Windows temporary file lock cleared on separate reruns. Ten packaging checks passed.
- Human acceptance remains open. These checks do not establish real inbox delivery, physical phone behavior or load capacity.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
