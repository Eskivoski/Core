# Release matrix and verification

M42-E01 · Master 5.5 · 22 December 2026

**Lab verified on 22 December 2026 at 13:51 UTC.** Core #136 supersedes the earlier PARITY package. Use the full hashes below to reproduce the installed game.

The game tag `m42-e01-r20261222.3` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.5` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261222.3) | [`20d72450c`](https://github.com/Eskivoski/Core/commit/20d72450ce4d47c73991ba5feab50bd4bec10bba) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261222.3) | [`099726daf`](https://github.com/Eskivoski/Library/commit/099726daf432ab2711349ad88e0a7505c13dc81d) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261222.3) | [`735d05606`](https://github.com/Eskivoski/Website/commit/735d0560640770e65344f2485d6ce1457d789a31) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 120 files. Its scenario identity is independent of the edition, documentation version and deployment tag. Repacking identical files can change the archive hash.

```json
{
  "master": "5.5",
  "documentationTag": "master-v5.5",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261222.3",
  "verifiedAt": "2026-12-22T13:51:05Z",
  "repositories": {
    "Core": "20d72450ce4d47c73991ba5feab50bd4bec10bba",
    "Website": "735d0560640770e65344f2485d6ce1457d789a31",
    "Library": "099726daf432ab2711349ad88e0a7505c13dc81d"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "7b01736c70a7bd522e24e1fd01b64c2f5310acd9f2e325d0ae7733faa491c4dc",
  "runtimeFiles": 120,
  "bundleSha256": "2319e55b9ae7d8a8efd6771c380f90b432200f1849cfbfefa365b03a6f70f9f8",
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
  "matchingPvpReplayFrames": 422
}
```

## What was verified

- The combined review passed 83 tests without skips. The packaged game matched all 120 files and the scenario record of the reviewed integration. Six runtime files changed from PARITY. The scenario definition stayed the same.
- The lab switched at 13:50 UTC after a private backup and an isolated startup. The running process and manifest matched the new release. Game and sign-in services were active. The deployment retained the existing profiles. No room was present to test live recovery.
- Public verification matched 34 URLs, nine lobby assets, all five title translations and the nine map levels. Anonymous requests to My Games required sign-in.
- Local HTTPS tests used simulated email and accelerated play after restart. Both PvP clients reached minute 420 with 422 matching replay frames. [All four solo cases](MODES.md) exercised the packaged game. Real inbox delivery, human play, physical mobile devices and load capacity require separate evidence.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
