# Release matrix and verification

## M07-27 private candidate

[Board retirement and rollback](BOARD-RETIREMENT.md) supersedes the client inventory below for development. The active definition stays at Edition 1, 4/3. The following deployment record is historical. Reproduce its tests with the cited Core revision.

## Historical lab record

M42-E01 · Master 5.6.7 (working copy) · 25 December 2026

**Laboratory last verified on 25 December 2026 at 12:48 UTC.** [Core #163](https://github.com/Eskivoski/Core/pull/163) shipped in `M42-E01-8ae41e0b4-e1cbfe687.zip`. [Deployment evidence](#last-deployed-checks)

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c) | [`8ae41e0b4`](https://github.com/Eskivoski/Core/commit/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | [`c0cb02653`](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/e1cbfe687b015c8551eced4cfb84e36603c8b890) | [`e1cbfe687`](https://github.com/Eskivoski/Website/commit/e1cbfe687b015c8551eced4cfb84e36603c8b890) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.7",
  "documentationTag": null,
  "edition": "M42-E01",
  "runtimeTag": null,
  "verifiedAt": "2026-12-25T12:48:34Z",
  "repositories": {
    "Core": "8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c",
    "Website": "e1cbfe687b015c8551eced4cfb84e36603c8b890",
    "Library": "c0cb026538b1a98df7b2f97f14c5c42c451cce0c"
  },
  "scenario": {
    "id": "midway-1942",
    "version": 4,
    "ruleset": "aeronaval.midway",
    "rulesVersion": 3
  },
  "definitionSha256": "e28651f0ee7b79edb6b5827b0afff6dd902e2ac1da13a11d4edc7e3932f8d279",
  "runtimeManifestSha256": "8b4e3321e0e9f2b76841912cecf60a693ca432bca14b317f015be4433ea84848",
  "runtimeFiles": 122,
  "bundleSha256": "c3a95b7fcdf14be9b21a5fb32b1de9da64a037cfda4700f27f1dd14cdc6c2a6b",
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
  "automatedSoloRuns": 0,
  "matchingPvpReplayFrames": 422,
  "mergedNotDeployed": null
}
```

## Deployed contact changes

The contact changes first shipped with Core [54f277301](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) and Library [c0cb02653](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c). They remain active with the same scenario definition.

- **[Core #153](https://github.com/Eskivoski/Core/pull/153).** Zoom in sits on the left. Ship counters stay at chart positions. Enemy contact detail follows the information available to the viewer.
- **[Library #36](https://github.com/Eskivoski/Library/pull/36).** The [balance file](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/balance.json) sets both lifetimes to 30 simulated minutes.
- **Checks.** 53 of 54 regression checks passed. The IC 004 final-state comparison failed in the US demo on the previous main as well. Six seeded Edition 1 runs and six historical runs matched their respective baselines across both sides and all three modes after excluding the new observation metadata. Investigate historical equivalence separately.
- **Browser acceptance.** Local HTTPS with two automated seats reached minute 420 after a disconnect, restart and re-entry. Both replays matched across 422 frames. [Contact tests](../../tests/midway-contact-memory.test.cjs) covered both sides, category disclosure, selection, zoom, expiry and alternate lifetimes. The five human runs remain open.

## Last deployed checks

**Package.** All 122 files from the merged Core revision matched the tested candidate. Compared with [the previous deployment](https://github.com/Eskivoski/Core/commit/a247091225a0a91a981eae2221b6936add09048a), only four files changed under `interface/web/` — `game.js`, `index.html`, `interface.js` and `text.js`. Simulation, scenario data and save formats stayed the same.

**Recovery.** An isolated restart using copies of the saved games succeeded. The operator verified a private backup before activation at 12:48 UTC. All three saves matched field by field after activation. All four profiles were preserved.

**Public verification.** The lab served 34 resources with matching SHA-256 digests over HTTPS. Checks covered the deployed code for [stack centers and previews](GAME.md#group-centers-and-mouse-previews), nine zoom levels, five localized titles, scenario identity and protected access to My Games.

**Local verification.** All 86 regression tests passed without skips. The [route tests](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/tests/midway-waypoint-chart.test.cjs) cover ship and deck flight origins as stacks separate. The [intelligence tests](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/tests/midway-hover-intel.test.cjs) check both sides, expiry and clicks. A separate automated two-seat HTTPS run with an assisted clock reached minute 420 after recovery. Both replays matched across 422 frames.

**Open evidence.** The [five human runs](PLAYTEST.md) remain open. Seven archived V13 checks still expect the earlier My Games response and also failed before #155.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the deployed set above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the corresponding verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/tests/midway-task-force-waypoints.test.cjs), [air and naval routes](https://github.com/Eskivoski/Core/blob/8ae41e0b40ccbb09b154c8b6744eeef0c64ddc6c/tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
