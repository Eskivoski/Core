# Release matrix and verification

M42-E01 · Master 5.4.1 · 22 December 2026

> This page records the 5.4.1 snapshot. See the [subsequent lab check](AIR-OPERATIONS.md#which-version-am-i-testing) for the PARITY build and its manifest.

The game tag `m42-e01-r20261222.1` points to the exact deployed commits in all three repositories. Check out the tag separately in each repository to reproduce the source set. The Core documentation tag `master-v5.4.1` identifies this handover. Never substitute a later README commit when comparing package hashes.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/m42-e01-r20261222.1) | [`9ef7ee516`](https://github.com/Eskivoski/Core/commit/9ef7ee5163dd6803fdc55dce5abe1917026f448f) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/m42-e01-r20261222.1) | [`0ffdcaded`](https://github.com/Eskivoski/Library/commit/0ffdcaded4b71e32447ab8bcdea7918c50e4a133) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/m42-e01-r20261222.1) | [`4cfbe017f`](https://github.com/Eskivoski/Website/commit/4cfbe017f08c4a97a27bbda3e0eb0e13ff2a62ef) | Play, account shell, lobby and saved games |

## Machine-readable record

The original runtime contains 120 files. Its scenario identity is independent of the edition, documentation version and deployment tag. Repacking identical files can change the archive hash.

```json
{
  "master": "5.4.1",
  "documentationTag": "master-v5.4.1",
  "edition": "M42-E01",
  "runtimeTag": "m42-e01-r20261222.1",
  "verifiedAt": "2026-12-22T08:58:30Z",
  "repositories": {
    "Core": "9ef7ee5163dd6803fdc55dce5abe1917026f448f",
    "Website": "4cfbe017f08c4a97a27bbda3e0eb0e13ff2a62ef",
    "Library": "0ffdcaded4b71e32447ab8bcdea7918c50e4a133"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "1d270dadf522fcce5e150cca381d777d9f8b30faa492799fe3f5029bb9961575",
  "runtimeFiles": 120,
  "bundleSha256": "0899b91e4a2496a6c12ddf99280c7c8da726bd5deadcaa386478f9b4c8176f6b",
  "humanAcceptance": "open",
  "soloShortChecks": 4,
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
  }
}
```

## Verification boundary

- 22 December 2026, 08:55 UTC. The lab activated the single package after a separate startup check. The game and login services were active after activation. The deployment retained the existing data.
- 08:58 UTC. Public verification matched 34 URL contents, nine lobby resources and the Edition 1 title in English, Spanish, German, Simplified Chinese and Brazilian Portuguese. Play reached sign-in. The saved-game endpoint required authentication.
- Eight served scripts were compared byte for byte and exercised in Chromium against an isolated service. Both sides drew textured naval counters. The US created, edited and withdrew a Task Force while Japan assigned a separate air route. Each seat kept its orders private.
- The package rehearsal used two test profiles, simulated email and an accelerated clock. Recovery and both replays matched at 422 frames. Real inbox delivery, separate human players, assistive technology on real hardware and commercial concurrency require separate evidence.
- The follow-up source audit passed 118 tests plus 17 additional checks, zero failures or skips. These are local results for the pinned source. There were no open PRs across the three repositories at that audit.

## Solo checks

Four additional [AI and demo runs](MODES.md) passed after the 135-test audit. Each used a separate local test service. The mode matrix distinguishes shared code, verified actions and unfinished acceptance.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the three commits above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
