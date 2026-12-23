# Release matrix and verification

M42-E01 · Master 5.6 · 22 December 2026

**Verified on 22 December 2026 at 18:59 UTC.** Core through #143 and Library through #29 are live in the [lab](https://eskivoski.infotec.cc/). Website uses the same public assets as the previous deployment.

The game tag `m42-e01-r20261222.4` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.6` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261222.4) | [`e55304254`](https://github.com/Eskivoski/Core/commit/e553042542acdc9df6f2cb43fc5e864edbf0ec1c) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261222.4) | [`20b0a5cb6`](https://github.com/Eskivoski/Library/commit/20b0a5cb60086ef914325de7d1a7f9afac8eac6e) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261222.4) | [`5d12d028f`](https://github.com/Eskivoski/Website/commit/5d12d028f051e9ff9293cba3544aef7e7c805e73) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6",
  "documentationTag": "master-v5.6",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261222.4",
  "verifiedAt": "2026-12-22T18:59:43Z",
  "repositories": {
    "Core": "e553042542acdc9df6f2cb43fc5e864edbf0ec1c",
    "Website": "5d12d028f051e9ff9293cba3544aef7e7c805e73",
    "Library": "20b0a5cb60086ef914325de7d1a7f9afac8eac6e"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "ce2cccec52bf8e3b97c1dd42c105dd152d4eff8ea72af8cca7c3fd55458597d0",
  "runtimeFiles": 122,
  "bundleSha256": "98d02e5fd87f7b634acf493a85472777cc4fb471c79998705c6517d925e6899c",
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

- The final 122 runtime files matched the reviewed build byte for byte. Twelve Core files changed and Library added two inset files. The 26 Website files were unchanged.
- The service switched at 18:58 UTC after a private backup and an isolated launch. Profiles were preserved. Both services were active. The lab had no rooms to migrate. Recovery tests used four local saves from Core 49fdc2c before the numbering fix.
- Public verification matched 34 URLs, nine lobby assets, all five title translations and the nine map levels. Anonymous requests to My Games required sign-in.
- Local HTTPS tests used simulated email and accelerated play after restart. Both PvP clients reached minute 420 with 422 matching replay frames. [All four solo cases](MODES.md) exercised the packaged game. Real inbox delivery, human play, physical mobile devices and load capacity require separate evidence.
- Core #143 passed 39 focused checks, seven historical checks and ten packaging checks. M06 verifies version-specific map hashes. P02 now sets up valid flight profiles and checks fuel loss and deck alerts at the correct simulated times. Neither test changes combat rules. V13 remains a historical comparison of waves 11 and 12.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
