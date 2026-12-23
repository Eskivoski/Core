# Release matrix and verification

M42-E01 · Master 5.6.1 · 23 December 2026

**Deployed 23 December 2026 at 22:04 UTC.** [Core #148](https://github.com/Eskivoski/Core/pull/148) is live in the [lab](https://eskivoski.infotec.cc/). External checks passed again at 22:10 UTC. Only the game HTML, client code and translations changed.

The game tag `m42-e01-r20261223.2` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.6.1` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261223.2) | [`300cc9db6`](https://github.com/Eskivoski/Core/commit/300cc9db6421ce1d08715561c34848b26e1bb93a) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261223.2) | [`136dcbf3d`](https://github.com/Eskivoski/Library/commit/136dcbf3d908dd7d5b12d86eb32b8acaf4bbf491) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261223.2) | [`7a82cc09e`](https://github.com/Eskivoski/Website/commit/7a82cc09e18cba73fab9352165d0ce1539d4e0fe) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.1",
  "documentationTag": "master-v5.6.1",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261223.2",
  "verifiedAt": "2026-12-23T22:10:15Z",
  "repositories": {
    "Core": "300cc9db6421ce1d08715561c34848b26e1bb93a",
    "Website": "7a82cc09e18cba73fab9352165d0ce1539d4e0fe",
    "Library": "136dcbf3d908dd7d5b12d86eb32b8acaf4bbf491"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "a0d33f6ecab0ad7e29e87169557fde507fb13c68669cfeb3d714b3768aab5ce4",
  "runtimeFiles": 122,
  "bundleSha256": "d96a8bae1595e7031f0a0c05c6d63582e89f60ba34136b16eb5fe6c1f733065c",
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

- **Package.** The 122 runtime files matched the tested candidate byte for byte. Only `game.js`, `index.html` and `text.js` changed from the restored 5.6 runtime. All 26 Website files, scenario data and rules stayed the same. The four master screenshots stay outside the runtime.
- **Recovery.** An isolated launch recovered both saved games before activation. A private backup preceded the switch. Every saved field, profile and invitation matched afterwards. Both lab and authentication services passed their checks.
- **Public site.** Checks covered 34 resource hashes, the served HTML, all five language labels, hidden controls, map settings and the signed-out restriction on My Games. Right-drag measurement was exercised locally.
- **PR audit.** All 51 checks passed. These comprised 30 interface and gameplay checks, six accessibility checks using the historical M04 fixture, 14 export and packaging tests and one accelerated two-seat HTTPS run with simulated sign-in, restart and reconnection. Both clients reached minute 420 with 422 matching replay frames.
- **Human acceptance remains open.** Four additional [solo runs](MODES.md) passed on the final package. Physical touch, screen readers and real players on separate networks require independent checks.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
