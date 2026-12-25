# Release matrix and verification

M42-E01 · Master 5.6.4 (working copy) · 25 December 2026

**Laboratory last verified on 25 December 2026 at 00:58 UTC.** [Core #155](https://github.com/Eskivoski/Core/pull/155) includes the [panel update](GAME.md#off-map-counters). [Core #156](#merged-header-changes) awaits deployment.

| Repository | Deployed commit | Ownership |
| --- | --- | --- |
| [Core](https://github.com/Eskivoski/Core/tree/224cf78be67e9c16687396ff1d5d6e8722c262ed) | [`224cf78be`](https://github.com/Eskivoski/Core/commit/224cf78be67e9c16687396ff1d5d6e8722c262ed) | Simulation, room service, shared game UI |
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
  "verifiedAt": "2026-12-25T00:58:13Z",
  "repositories": {
    "Core": "224cf78be67e9c16687396ff1d5d6e8722c262ed",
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
  "runtimeManifestSha256": "f76a42df2e4bd3fc0353e494574194d60360a7ac32f89459cc1c03b2e3ffd6a3",
  "runtimeFiles": 122,
  "bundleSha256": "18018590a9c71c3fda86d0ebe73bf6ba70c3fa1017130999f77ca357abe2ea2e",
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
  "mergedNotDeployed": {
    "Core": "ca3de6767ccc04e66c341895e881cb724f3cbb92"
  }
}
```

## Deployed contact changes

The contact changes first shipped with Core [54f277301](https://github.com/Eskivoski/Core/commit/54f277301af37e04f11b0ecc07d39d587365e8d6) and Library [c0cb02653](https://github.com/Eskivoski/Library/commit/c0cb026538b1a98df7b2f97f14c5c42c451cce0c). They remain active in #155 with the same scenario definition.

- **[Core #153](https://github.com/Eskivoski/Core/pull/153).** Zoom in sits on the left. Ship counters stay at chart positions. Enemy contact detail follows the information available to the viewer.
- **[Library #36](https://github.com/Eskivoski/Library/pull/36).** The [balance file](https://github.com/Eskivoski/Library/blob/c0cb026538b1a98df7b2f97f14c5c42c451cce0c/scenarios/midway-1942/deployment/balance.json) sets both lifetimes to 30 simulated minutes.
- **Checks.** 53 of 54 regression checks passed. The IC 004 final-state comparison failed in the US demo on the previous main as well. Six seeded Edition 1 runs and six historical runs matched their respective baselines across both sides and all three modes after excluding the new observation metadata. Investigate historical equivalence separately.
- **Browser acceptance.** Local HTTPS with two automated seats reached minute 420 after a disconnect, restart and re-entry. Both replays matched across 422 frames. [Contact tests](../../tests/midway-contact-memory.test.cjs) covered both sides, category disclosure, selection, zoom, expiry and alternate lifetimes. The five human runs remain open.

## Last deployed checks

The #155 deployment matched all 122 tested runtime files and 34 public resources. Only the Midway HTML and game script changed from #153. After an isolated restart rehearsal and a verified backup, all three saves matched field by field and all four profiles remained present. The lab serves Midway only. Seven archived V13 checks still expect the earlier My Games response and fail on the pre-change baseline too.

## Merged header changes

[Core #156](https://github.com/Eskivoski/Core/pull/156) merged as [ca3de6767](https://github.com/Eskivoski/Core/commit/ca3de6767ccc04e66c341895e881cb724f3cbb92). Its tree matches the tested head `92eff9afa` on #155. The [compact headers](GAME.md#compact-headers) passed 34 local checks, including keyboard and emulated touch input, five languages, accessibility and setup in all three modes. The assisted two-seat HTTPS run exercised My Games, invitations, pause voting, disconnection, restart and recovery. Both replays matched across 422 frames at minute 420. Human acceptance and deployment remain separate.

## Reproduce the checks

Use Node 24, Git, Chrome, Playwright and OpenSSL 3. Start in Core with clean sibling checkouts. Use [source export](../v05-pilot-release.md), [runtime verification](../l03-midway-release.md) and [browser acceptance](../l05-web-pvp.md). Use the deployed set above in place of historical examples. Keep scratch data outside the repositories.

For the isolated Edition 1 rehearsal set `MIDWAY_REMOTE_ORGANIZATION=1`, `MIDWAY_REMOTE_GROUPING=1`, `L05_V17=1`, `L05_FAST=1` and `L05_DEFINITION_SHA256` to the definition digest above. Point `MIDWAY_RUNTIME_DIR` at the corresponding verified package and `MIDWAY_RUNTIME_SHA256` at its verified manifest digest. Test flags belong in the isolated process. Never accelerate a human game.

Representative checks in Core include [hidden controls and right-drag measurement](../../tests/midway-disabled-controls.test.cjs), [formation scheduling](../../tests/formation-route.test.cjs), [TF commands](../../tests/midway-task-force-waypoints.test.cjs), [air and naval routes](../../tests/midway-waypoint-chart.test.cjs), [control and renewal](../../tests/midway-session-renewal.test.cjs) and [two-seat acceptance](../../tests/l05-web-pvp.cjs).
