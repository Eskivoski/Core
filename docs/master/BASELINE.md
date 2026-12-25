# Release matrix and verification

M42-E01 · Master 5.6.4 (working copy) · 25 December 2026

**Laboratory last verified on 24 December 2026 at 22:42 UTC.** [Core #153](https://github.com/Eskivoski/Core/pull/153) and [Library #36](https://github.com/Eskivoski/Library/pull/36) are installed in the [lab](https://eskivoski.infotec.cc/). The [panel update](GAME.md#off-map-counters) remains a local change for review.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/54f277301af37e04f11b0ecc07d39d587365e8d6) | [`54f277301`](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) | Simulation, room service, shared game UI |
| [Library](https://github.com/Eskivoski/Library/tree/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | [`c0cb02653`](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) | Unit types, scenario instances, rules data, art |
| [Website](https://github.com/Eskivoski/Website/tree/e1cbfe687b015c8551eced4cfb84e36603c8b890) | [`e1cbfe687`](https://github.com/Eskivoski/Website/commit/e1cbfe687b015c8551eced4cfb84e36603c8b890) | Play, account shell, lobby and saved games |

## Machine-readable record

The installed runtime contains 122 files. The scenario and rules remain at versions 4 and 3. Use the manifest digest to check an extracted package and the bundle digest to check the original archive.

```json
{
  "master": "5.6.4",
  "documentationTag": null,
  "edition": "M42-E01",
  "runtimeTag": null,
  "verifiedAt": "2026-12-24T22:42:24Z",
  "repositories": {
    "Core": "54f277301af37e04f11b0ecc07d39d587365e8d6",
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
  "runtimeManifestSha256": "b7d6e6d36819ebbe348cb82cc55d4bf001fe19b9ec217f23e80675f759445d60",
  "runtimeFiles": 122,
  "bundleSha256": "b331a77042e6e8fac55952ab6e48368e594090c0828b686a8712d5632b51da1e",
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

Use Core [54f277301](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) and Library [c0cb02653](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c) with the same Website revision. The two code PRs were tested together. Their merge trees match the audited candidates. The 122 runtime files matched across the Library index update. The scenario definition digest is unchanged.

- **[Core #153](https://github.com/Eskivoski/Core/pull/153).** Zoom in sits on the left. Ship counters stay at chart positions. Enemy contact detail follows the information available to the viewer.
- **[Library #36](https://github.com/Eskivoski/Library/pull/36).** The [balance file](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/balance.json) sets both lifetimes to 30 simulated minutes.
- **Checks.** 53 of 54 regression checks passed. The IC 004 final-state comparison failed in the US demo on the previous main as well. Six seeded Edition 1 runs and six historical runs matched their respective baselines across both sides and all three modes after excluding the new observation metadata. Investigate historical equivalence separately.
- **Browser acceptance.** Local HTTPS with two automated seats reached minute 420 after a disconnect, restart and re-entry. Both replays matched across 422 frames. [Contact tests](../../tests/midway-contact-memory.test.cjs) covered both sides, category disclosure, selection, zoom, expiry and alternate lifetimes. The five human runs remain open.

## Last deployed checks

The #153 deployment verified 122 package files and 34 public resources. On the first attempt the service wrote newer revision counters for two rooms at shutdown. The operator repeated the isolated restart with the latest files. All fields in the three saves and all four profiles matched the final backup after activation. The two-seat replay evidence comes from local HTTPS testing.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the deployed set above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the corresponding verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
